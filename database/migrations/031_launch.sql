BEGIN;
SELECT pg_advisory_xact_lock(428101);
ALTER TABLE identity.pilot_policy ADD COLUMN IF NOT EXISTS public_registration boolean NOT NULL DEFAULT false;
ALTER TABLE identity.pilot_policy ADD COLUMN IF NOT EXISTS capacity integer NOT NULL DEFAULT 5
 CHECK(capacity IN (5,25,100,500,1000));
CREATE TABLE IF NOT EXISTS identity.launch_invites(
 actor uuid PRIMARY KEY, expires timestamptz NOT NULL
);
ALTER TABLE identity.launch_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.launch_invites FROM PUBLIC,bk_identity,bk_gateway;

CREATE OR REPLACE FUNCTION identity.registration_guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE policy identity.pilot_policy;
BEGIN
 SELECT * INTO policy FROM identity.pilot_policy WHERE singleton FOR SHARE;
 IF policy.mode='local' THEN RETURN NEW; END IF;
 IF policy.mode='pilot' THEN
  IF policy.public_registration THEN RETURN NEW; END IF;
  DELETE FROM identity.launch_invites WHERE actor=nullif(current_setting('billkart.user_id',true),'')::uuid
    AND expires>clock_timestamp();
  IF FOUND THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'Registration closed' USING ERRCODE='23514', CONSTRAINT='registration_closed';
END $$;
REVOKE ALL ON FUNCTION identity.registration_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER registration_guard AFTER INSERT ON identity.shops
 FOR EACH ROW EXECUTE FUNCTION identity.registration_guard();

CREATE OR REPLACE FUNCTION identity.launch_ready(managed boolean) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM identity.pilot_policy WHERE singleton
   AND (NOT managed OR mode<>'local')
   AND capacity>=(SELECT count(*) FROM identity.pilot_shops WHERE active))
 AND (SELECT count(*)=5 FROM pg_trigger WHERE tgenabled IN ('O','A') AND
   ((tgname='registration_guard' AND tgrelid='identity.shops'::regclass)
   OR (tgname='admission' AND tgrelid IN ('identity.cash_orders'::regclass,
    'identity.bills'::regclass,'identity.gateway_orders'::regclass,'identity.campaigns'::regclass))))
$$;
REVOKE ALL ON FUNCTION identity.launch_ready(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.launch_ready(boolean) TO bk_identity;

-- Keep the v1 operations contract, replacing the fixed pilot limit with the approved wave.
CREATE OR REPLACE FUNCTION identity.pilot_operations(op text,s uuid,expected int,q text,off_rows int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb; policy text; shops jsonb;
BEGIN
 IF op IN ('pilot_activate','pilot_pause') THEN
  PERFORM FROM identity.administrators WHERE user_id=u FOR SHARE;
  IF NOT FOUND OR current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2'
    OR s IS NULL OR expected IS NULL OR q IS NULL OR length(q)>80
    OR off_rows IS NULL OR off_rows NOT BETWEEN 0 AND 1000000 THEN RETURN NULL; END IF;
  -- Serialize admissions across shops, then take the same shop lock as suspension.
  PERFORM pg_advisory_xact_lock(428130);
  SELECT mode INTO policy FROM identity.pilot_policy WHERE singleton FOR SHARE;
  PERFORM FROM identity.shops WHERE id=s FOR UPDATE;
  IF NOT FOUND OR policy IS DISTINCT FROM 'pilot'
   OR NOT EXISTS(SELECT FROM identity.shop_review WHERE shop=s AND revision=expected AND state='approved')
   OR (op='pilot_activate' AND (
      (SELECT count(*) FROM identity.pilot_shops WHERE active)>=(SELECT capacity FROM identity.pilot_policy WHERE singleton)
      OR EXISTS(SELECT FROM identity.pilot_shops WHERE shop=s AND active)
      OR EXISTS(SELECT FROM identity.shop_review WHERE shop=s AND finance)
      OR NOT EXISTS(SELECT FROM identity.memberships WHERE shop_id=s AND role='owner')))
   OR (op='pilot_pause' AND NOT EXISTS(SELECT FROM identity.pilot_shops WHERE shop=s AND active))
  THEN RETURN '{"conflict":true}'; END IF;
  INSERT INTO identity.pilot_shops VALUES(s,clock_timestamp(),true)
   ON CONFLICT(shop) DO UPDATE SET active=(op='pilot_activate');
  UPDATE identity.shop_review SET revision=revision+1 WHERE shop=s;
  INSERT INTO identity.plan_audit(actor,action) VALUES(u,'operations.'||op||':'||s::text);
  result:=identity.operations('list',NULL,NULL,q,off_rows);
 ELSE
  result:=identity.operations(op,s,expected,q,off_rows);
 END IF;
 IF result IS NULL OR result ? 'conflict' OR op='export' THEN RETURN result; END IF;
 SELECT mode INTO policy FROM identity.pilot_policy WHERE singleton;
 SELECT jsonb_agg(item || jsonb_build_object('pilot',(
    SELECT jsonb_build_object('active',p.active,'started',p.started,
      'orders',count(o.reference),'paid',count(o.received_at),
      'gateway',count(o.gateway_payment),'gross',coalesce(sum(o.total) FILTER(WHERE o.received_at IS NOT NULL),0),
      'refunded',coalesce(sum((SELECT sum(f.amount) FROM identity.refunds f
        WHERE f.shop_id=o.shop_id AND f.reference=o.reference AND f.status='processed')),0))
    FROM identity.pilot_shops p LEFT JOIN identity.cash_orders o ON o.shop_id=p.shop AND o.created_at>=p.started
    WHERE p.shop=(item->>'id')::uuid GROUP BY p.shop
  )) ORDER BY pos) INTO shops FROM jsonb_array_elements(result->'rows') WITH ORDINALITY AS page(item,pos);
 RETURN result || jsonb_build_object('rows',coalesce(shops,'[]'::jsonb),
  'pilot_mode',coalesce(policy,'closed'),
  'capacity',(SELECT capacity FROM identity.pilot_policy WHERE singleton),
  'registration_open',coalesce((SELECT mode='pilot' AND public_registration FROM identity.pilot_policy WHERE singleton),false),'pilot_count',(SELECT count(*) FROM identity.pilot_shops WHERE active));
END $$;
REVOKE ALL ON FUNCTION identity.pilot_operations(text,uuid,int,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.pilot_operations(text,uuid,int,text,int) TO bk_identity;
COMMIT;
