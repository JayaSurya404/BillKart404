BEGIN;
SELECT pg_advisory_xact_lock(428101);
-- Only the deployment owner controls admission mode. Missing configuration closes intake.
CREATE TABLE IF NOT EXISTS identity.pilot_policy(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 mode text NOT NULL CHECK(mode IN ('closed','pilot','local'))
);
CREATE TABLE IF NOT EXISTS identity.pilot_shops(
 shop uuid PRIMARY KEY REFERENCES identity.shops ON DELETE CASCADE,
 started timestamptz NOT NULL, active boolean NOT NULL
);
ALTER TABLE identity.pilot_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.pilot_shops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.pilot_policy,identity.pilot_shops FROM PUBLIC,bk_identity,bk_gateway;
CREATE INDEX IF NOT EXISTS pilot_activity ON identity.cash_orders(shop_id,created_at);

CREATE OR REPLACE FUNCTION identity.pilot_intake() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE policy text;
BEGIN
 SELECT mode INTO policy FROM identity.pilot_policy WHERE singleton FOR SHARE;
 IF policy='local' THEN RETURN NEW; END IF;
 IF policy='pilot' AND TG_TABLE_NAME<>'campaigns' THEN
  PERFORM FROM identity.shops WHERE id=NEW.shop_id FOR SHARE;
  IF EXISTS(SELECT FROM identity.pilot_shops p JOIN identity.shop_review r USING(shop)
    WHERE p.shop=NEW.shop_id AND p.active AND r.state='approved') THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'New sales unavailable' USING ERRCODE='23514', CONSTRAINT='pilot_closed';
END $$;
REVOKE ALL ON FUNCTION identity.pilot_intake() FROM PUBLIC;
CREATE OR REPLACE TRIGGER admission BEFORE INSERT ON identity.cash_orders
 FOR EACH ROW EXECUTE FUNCTION identity.pilot_intake();
CREATE OR REPLACE TRIGGER admission BEFORE INSERT ON identity.gateway_orders
 FOR EACH ROW EXECUTE FUNCTION identity.pilot_intake();
CREATE OR REPLACE TRIGGER admission BEFORE INSERT ON identity.bills
 FOR EACH ROW WHEN (NEW.original IS NULL) EXECUTE FUNCTION identity.pilot_intake();
CREATE OR REPLACE TRIGGER admission BEFORE INSERT ON identity.campaigns
 FOR EACH ROW EXECUTE FUNCTION identity.pilot_intake();

CREATE OR REPLACE FUNCTION identity.pause_suspended() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE identity.pilot_shops SET active=false WHERE shop=NEW.shop AND active;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.pause_suspended() FROM PUBLIC;
CREATE OR REPLACE TRIGGER pause_pilot AFTER UPDATE ON identity.shop_review
 FOR EACH ROW WHEN (NEW.state='suspended') EXECUTE FUNCTION identity.pause_suspended();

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
      (SELECT count(*) FROM identity.pilot_shops WHERE active)>=5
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
  'pilot_mode',coalesce(policy,'closed'),'pilot_count',(SELECT count(*) FROM identity.pilot_shops WHERE active));
END $$;
REVOKE ALL ON FUNCTION identity.pilot_operations(text,uuid,int,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.pilot_operations(text,uuid,int,text,int) TO bk_identity;
COMMIT;
