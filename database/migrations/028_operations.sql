BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.shop_review(
 shop uuid PRIMARY KEY REFERENCES identity.shops ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'unreviewed' CHECK(state IN ('unreviewed','approved','suspended')),
 support boolean NOT NULL DEFAULT false, finance boolean NOT NULL DEFAULT false,
 revision int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS identity.report_access(
 actor uuid PRIMARY KEY REFERENCES identity.administrators(user_id) ON DELETE CASCADE
);
ALTER TABLE identity.shop_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.report_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.shop_review,identity.report_access FROM PUBLIC,bk_identity,bk_gateway;
CREATE INDEX IF NOT EXISTS crm_activity ON identity.events(shop_id,recorded DESC) WHERE action LIKE 'crm.%';

CREATE OR REPLACE FUNCTION identity.guard_sale() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE s uuid;
BEGIN
 IF TG_TABLE_NAME='campaigns' THEN s:=NEW.shop; ELSE s:=NEW.shop_id; END IF;
 PERFORM FROM identity.shops WHERE id=s FOR SHARE;
 IF EXISTS(SELECT FROM identity.shop_review WHERE shop=s AND state='suspended') THEN
  RAISE EXCEPTION 'Shop suspended' USING ERRCODE='23514', CONSTRAINT='shop_suspended';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.guard_sale() FROM PUBLIC;
CREATE OR REPLACE TRIGGER block_order BEFORE INSERT ON identity.cash_orders
 FOR EACH ROW EXECUTE FUNCTION identity.guard_sale();
CREATE OR REPLACE TRIGGER block_bill BEFORE INSERT ON identity.bills
 FOR EACH ROW WHEN (NEW.original IS NULL) EXECUTE FUNCTION identity.guard_sale();
CREATE OR REPLACE TRIGGER block_campaign BEFORE INSERT ON identity.campaigns
 FOR EACH ROW EXECUTE FUNCTION identity.guard_sale();

CREATE OR REPLACE FUNCTION identity.operations(op text,s uuid,expected int,q text,off_rows int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb; can_export boolean;
BEGIN
 PERFORM FROM identity.administrators WHERE user_id=u FOR SHARE;
 IF NOT FOUND OR current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2' THEN RETURN NULL; END IF;
 IF q IS NULL OR length(q)>80 OR off_rows IS NULL OR off_rows NOT BETWEEN 0 AND 1000000 OR op IS NULL THEN RETURN NULL; END IF;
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
  WHERE strpos(lower(b.name),lower(q))>0 OR b.id::text=q
  ORDER BY b.name,b.id LIMIT 21 OFFSET off_rows
 ), details AS (
  SELECT a.*,p.name AS plan,identity.access_phase(t,p,statement_timestamp()) AS access,t.until_at,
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
  'active',(SELECT count(*) FROM identity.subscriptions t JOIN identity.plans p ON p.id=t.plan
    WHERE NOT t.closed AND identity.access_phase(t,p,statement_timestamp())='active')),
  'more',(SELECT count(*)>20 FROM page),'can_export',can_export,
  'rows',CASE WHEN op='export' THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(d ORDER BY name,id) FROM details d),'[]') END)
 INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION identity.operations(text,uuid,int,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.operations(text,uuid,int,text,int) TO bk_identity;
COMMIT;
