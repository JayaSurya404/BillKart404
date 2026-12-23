BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE INDEX IF NOT EXISTS operations_by_shop ON identity.plan_audit(split_part(action,':',2),stamp DESC)
 WHERE action LIKE 'operations.%';
-- The API sets the directory filter transaction-locally. Permissions never depend on it.
CREATE OR REPLACE FUNCTION identity.operations(op text,s uuid,expected int,q text,off_rows int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb; can_export boolean;
 queue text:=coalesce(nullif(current_setting('billkart.directory_filter',true),''),'all');
BEGIN
 PERFORM FROM identity.administrators WHERE user_id=u FOR SHARE;
 IF NOT FOUND OR current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2' THEN RETURN NULL; END IF;
 IF q IS NULL OR length(q)>80 OR off_rows IS NULL OR off_rows NOT BETWEEN 0 AND 1000000 OR op IS NULL THEN RETURN NULL; END IF;
 IF op='audit' THEN
  IF NOT EXISTS(SELECT FROM identity.shops WHERE id=s) THEN RETURN NULL; END IF;
  INSERT INTO identity.plan_audit(actor,action) VALUES(u,'operations.audit:'||s::text);
  WITH history AS (
   SELECT recorded,actor,split_part(action,':',1) AS kind
   FROM identity.events WHERE shop_id=s AND action LIKE 'crm.%'
   UNION ALL
   SELECT stamp,actor,split_part(action,':',1)
   FROM identity.plan_audit WHERE action LIKE 'operations.%' AND split_part(action,':',2)=s::text
    AND split_part(action,':',1) IN ('operations.approve','operations.suspend','operations.open','operations.close',
     'operations.investigate','operations.clear','operations.pilot_activate','operations.pilot_pause')
  ), batch AS (
   SELECT * FROM history ORDER BY recorded DESC,actor,kind LIMIT 21 OFFSET off_rows
  )
  SELECT jsonb_build_object('more',(SELECT count(*)>20 FROM batch),'entries',coalesce(
   (SELECT jsonb_agg(e ORDER BY recorded DESC,actor,kind) FROM
    (SELECT * FROM batch ORDER BY recorded DESC,actor,kind LIMIT 20)e),'[]'::jsonb)) INTO result;
  RETURN result;
 END IF;
 PERFORM FROM identity.report_access WHERE actor=u FOR SHARE;
 can_export:=FOUND;
 IF op='export' AND NOT can_export THEN RETURN NULL; END IF;
 IF op NOT IN ('list','export') THEN
  IF op NOT IN ('approve','suspend','open','close','investigate','clear') THEN RETURN NULL; END IF;
  PERFORM FROM identity.shops WHERE id=s FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO identity.shop_review(shop) VALUES(s) ON CONFLICT DO NOTHING;
  UPDATE identity.shop_review SET revision=revision+1,
   state=CASE op WHEN 'approve' THEN 'approved' WHEN 'suspend' THEN 'suspended' ELSE state END,
   support=CASE op WHEN 'open' THEN true WHEN 'close' THEN false ELSE support END,
   finance=CASE op WHEN 'investigate' THEN true WHEN 'clear' THEN false ELSE finance END
   WHERE shop=s AND revision=expected;
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
  IF op='suspend' THEN
   UPDATE identity.campaigns SET status='stopped',held=0 WHERE shop=s AND status IN ('approved','reserved','requested');
   DELETE FROM identity.campaign_audience WHERE shop=s;
  END IF;
 END IF;
 INSERT INTO identity.plan_audit(actor,action) VALUES(u,'operations.'||op||':'||coalesce(s::text,'platform'));
 WITH page AS (
  SELECT b.id,b.name,coalesce(r.state,'unreviewed') state,coalesce(r.revision,0) revision,
   coalesce(r.support,false) support,coalesce(r.finance,false) finance
  FROM identity.shops b LEFT JOIN identity.shop_review r ON r.shop=b.id
  WHERE (strpos(lower(b.name),lower(q))>0 OR b.id::text=lower(q))
  AND CASE queue WHEN 'all' THEN true WHEN 'support' THEN r.support WHEN 'finance' THEN r.finance
   WHEN 'subscriptions' THEN EXISTS(SELECT FROM identity.subscriptions sub WHERE sub.shop=b.id AND NOT sub.closed
    AND (sub.delayed OR sub.cancelling OR sub.phase IN ('pending','halted','review')))
   ELSE coalesce(r.state,'unreviewed')=queue END
  ORDER BY b.name,b.id LIMIT 21 OFFSET off_rows
 ), details AS (
  SELECT a.*,p.name AS plan,identity.access_phase(t,p,statement_timestamp()) AS access,t.until_at,
   t.phase,t.delayed,t.cancelling,
   CASE WHEN identity.access_phase(t,p,statement_timestamp())='grace'
    THEN t.until_at+p.grace*interval '24 hours' END AS grace_until,
   (SELECT count(*) FROM identity.memberships WHERE shop_id=a.id) AS members,
   (SELECT jsonb_agg(e) FROM (SELECT recorded,split_part(action,':',1) AS action,actor
    FROM identity.events WHERE shop_id=a.id AND action LIKE 'crm.%' ORDER BY recorded DESC LIMIT 5)e) AS activity,
   (SELECT count(*) FROM identity.campaigns WHERE shop=a.id AND status='requested' AND scheduled>statement_timestamp()) requests,
   (SELECT count(*) FROM identity.books WHERE shop_id=a.id AND issue IS NOT NULL) book_flags,
   (SELECT count(*) FROM identity.gateway_orders WHERE shop_id=a.id AND review) gateway_flags,
   (SELECT count(*) FROM identity.payout_lines WHERE shop_id=a.id AND issue IS NOT NULL) payout_flags,
   (SELECT count(*) FROM identity.refunds WHERE shop_id=a.id AND status IN ('failed','review')) refund_flags
  FROM page a LEFT JOIN identity.subscriptions t ON t.shop=a.id AND NOT t.closed
  LEFT JOIN identity.plans p ON p.id=t.plan ORDER BY a.name,a.id LIMIT 20
 )
 SELECT jsonb_build_object('summary',jsonb_build_object(
  'shops',(SELECT count(*) FROM identity.shops),
  'approved',(SELECT count(*) FROM identity.shop_review WHERE state='approved'),
  'suspended',(SELECT count(*) FROM identity.shop_review WHERE state='suspended'),
  'support',(SELECT count(*) FROM identity.shop_review WHERE support),
  'investigations',(SELECT count(*) FROM identity.shop_review WHERE finance),
  'unreviewed',(SELECT count(*) FROM identity.shops b WHERE NOT EXISTS(
    SELECT FROM identity.shop_review r WHERE r.shop=b.id AND r.state<>'unreviewed')))
  || (SELECT jsonb_build_object('active',count(*) FILTER(WHERE access='active'),
    'trials',count(*) FILTER(WHERE access='trial'),'grace',count(*) FILTER(WHERE access='grace'),
    'subscriptions',count(*) FILTER(WHERE delayed OR cancelling OR phase IN ('pending','halted','review')))
    FROM (SELECT identity.access_phase(t,p,statement_timestamp()) AS access,t.delayed,t.cancelling,t.phase
     FROM identity.subscriptions t JOIN identity.plans p ON p.id=t.plan WHERE NOT t.closed) live),
  'more',(SELECT count(*)>20 FROM page),'can_export',can_export,
  'rows',CASE WHEN op='export' THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(d ORDER BY name,id) FROM details d),'[]') END)
 INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION identity.operations(text,uuid,int,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.operations(text,uuid,int,text,int) TO bk_identity;
COMMIT;
