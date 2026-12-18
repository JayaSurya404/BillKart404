BEGIN;
SELECT pg_advisory_xact_lock(428101);
DO $$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='bk_gateway') THEN
  CREATE ROLE bk_gateway LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
 END IF;
END $$;
ALTER ROLE bk_gateway PASSWORD :'gateway_password';
GRANT USAGE ON SCHEMA identity TO bk_gateway;

ALTER TABLE identity.cash_orders ADD COLUMN IF NOT EXISTS gateway_state text,
 ADD COLUMN IF NOT EXISTS gateway_payment text;
-- Local bootstrap replays historical migrations. Preserve the stronger 024 constraint.
DO $guard$
BEGIN
IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='identity.cash_orders'::regclass
 AND conname='payment_coverage_check') THEN
ALTER TABLE identity.cash_orders DROP CONSTRAINT IF EXISTS cash_orders_check;
ALTER TABLE identity.cash_orders ADD CONSTRAINT cash_orders_check CHECK (
 (received_at IS NULL AND received_by IS NULL AND tender IS NULL AND gateway_payment IS NULL)
 OR (received_at IS NOT NULL AND received_at<expires_at AND (
  (method='cash' AND received_by IS NOT NULL AND tender IS NOT NULL AND tender>=total AND gateway_payment IS NULL)
  OR (method='upi' AND received_by IS NULL AND tender IS NULL AND gateway_payment IS NOT NULL AND gateway_state IS NOT DISTINCT FROM 'captured')
  ))
);
END IF;
END $guard$;
CREATE UNIQUE INDEX IF NOT EXISTS payment_once ON identity.cash_orders(gateway_payment) WHERE gateway_payment IS NOT NULL;
CREATE TABLE IF NOT EXISTS identity.gateway_orders(
 shop_id uuid NOT NULL, reference text NOT NULL, receipt uuid DEFAULT gen_random_uuid() PRIMARY KEY,
 provider_order text UNIQUE, due timestamptz DEFAULT clock_timestamp()+interval '30 seconds',
 checks integer NOT NULL DEFAULT 0, review boolean NOT NULL DEFAULT false,
 UNIQUE(shop_id,reference), FOREIGN KEY(shop_id,reference) REFERENCES identity.cash_orders ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS gateway_due ON identity.gateway_orders(shop_id,due) WHERE due IS NOT NULL;
CREATE TABLE IF NOT EXISTS identity.gateway_events(
 receipt uuid NOT NULL REFERENCES identity.gateway_orders ON DELETE CASCADE,
 event_hash bytea PRIMARY KEY, body_hash bytea UNIQUE NOT NULL, seen_at timestamptz DEFAULT clock_timestamp()
);
ALTER TABLE identity.gateway_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.gateway_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION identity.cash_view(o identity.cash_orders)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('source',o.source,'method',o.method,'gateway',o.gateway_state,'cancelled',o.cancelled_at,'parcel',o.parcel,'fee',o.fee,'saving',o.saving,
 'has_pickup',o.pickup IS NOT NULL,'counter',o.counter_label,'reference',o.reference,'total',o.total,'items',o.items,
 'expires',o.expires_at,'received',o.received_at,'tender',o.tender,'change',o.change_due,
 'token',o.token,'day',o.business_day,'stage',o.fulfilment,
 'status',CASE WHEN o.received_at IS NOT NULL THEN 'paid'
 WHEN o.cancelled_at IS NOT NULL THEN 'cancelled' WHEN o.expires_at<=clock_timestamp() THEN 'expired' ELSE 'unpaid' END)
$$;

CREATE OR REPLACE FUNCTION identity.cash_counter(s uuid, ref text, cash bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor_id uuid:=current_setting('billkart.user_id')::uuid;
 o identity.cash_orders;
 stamp timestamptz;
 event_name text:='cash.lookup';
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=actor_id
 AND role IN ('owner','manager','cashier') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF cash IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51)); END IF;
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref AND (cash IS NULL OR method='cash') FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 stamp:=clock_timestamp();
 IF cash IS NOT NULL THEN
  IF o.cancelled_at IS NOT NULL THEN RETURN '{"conflict":true}'::jsonb; END IF;
  IF o.received_at IS NOT NULL THEN
   IF cash<>o.tender OR actor_id<>o.received_by THEN RETURN '{"conflict":true}'::jsonb; END IF;
  ELSE
   IF cash<o.total OR stamp>=o.expires_at THEN RETURN '{"conflict":true}'::jsonb; END IF;
   UPDATE identity.cash_orders SET tender=cash,received_at=stamp,received_by=actor_id
   WHERE shop_id=s AND reference=ref RETURNING * INTO o;
   event_name:='cash.receive';
  END IF;
 END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(actor_id,s,event_name||':'||ref);
 RETURN identity.cash_view(o) || CASE WHEN o.pickup IS NOT NULL AND o.fulfilment<>'collected' AND o.created_at>stamp-interval '24 hours'
    AND (o.received_at IS NOT NULL OR o.expires_at>stamp)
   THEN jsonb_build_object('private_pickup',encode(o.pickup,'hex'),'aad',o.attempt)
   ELSE '{}'::jsonb END;
END $$;



-- Lock the unpaid order before any external request. Only the first caller receives permission to POST.
CREATE OR REPLACE FUNCTION identity.begin_upi(s uuid,ref text,qr uuid,ticket uuid,proof bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE o identity.cash_orders; g identity.gateway_orders; u uuid; fresh boolean:=false;
BEGIN
 IF qr IS NULL THEN
  u:=current_setting('billkart.user_id')::uuid;
  PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role IN ('owner','manager','cashier') FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref FOR UPDATE;
 IF NOT FOUND OR o.cancelled_at IS NOT NULL OR o.received_at IS NOT NULL OR o.expires_at<=clock_timestamp()
   OR o.total<100 OR o.fulfilment<>'pending' THEN RETURN NULL; END IF;
 IF qr IS NULL THEN
  IF o.source<>'staff' OR o.created_by IS DISTINCT FROM u THEN RETURN NULL; END IF;
 ELSIF o.source<>'qr' OR o.link<>qr OR o.attempt IS DISTINCT FROM ticket OR o.recovery IS NULL
       OR o.recovery IS DISTINCT FROM proof THEN RETURN NULL;
 END IF;
 IF o.method='cash' THEN
  UPDATE identity.cash_orders SET method='upi',gateway_state='creating' WHERE shop_id=s AND reference=ref;
  INSERT INTO identity.gateway_orders(shop_id,reference) VALUES(s,ref) RETURNING * INTO g;
  fresh:=true;
  IF u IS NOT NULL THEN INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'upi.start:'||ref); END IF;
 ELSE
  SELECT * INTO g FROM identity.gateway_orders WHERE shop_id=s AND reference=ref;
  IF NOT FOUND OR g.review THEN RETURN NULL; END IF;
 END IF;
 RETURN jsonb_build_object('amount',o.total,'receipt',g.receipt,'order',g.provider_order,'create',fresh);
END $$;
REVOKE ALL ON FUNCTION identity.begin_upi(uuid,text,uuid,uuid,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.begin_upi(uuid,text,uuid,uuid,bytea) TO bk_identity;

CREATE OR REPLACE FUNCTION identity.bind_upi(s uuid,r uuid,p text,amount bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ref text;
BEGIN
 UPDATE identity.gateway_orders SET provider_order=p,due=clock_timestamp()+interval '15 seconds'
 WHERE receipt=r AND shop_id=s AND provider_order IS NULL AND p ~ '^order_[a-zA-Z0-9]+$' RETURNING reference INTO ref;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE identity.cash_orders SET gateway_state='pending' WHERE shop_id=s AND reference=ref AND method='upi'
  AND total=amount AND received_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid order binding'; END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.wake_upi(s uuid,p text,e bytea,b bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r uuid;
BEGIN
 SELECT receipt INTO r FROM identity.gateway_orders WHERE shop_id=s AND provider_order=p;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO identity.gateway_events(receipt,event_hash,body_hash) VALUES(r,e,b) ON CONFLICT DO NOTHING;
 IF FOUND THEN UPDATE identity.gateway_orders SET due=clock_timestamp() WHERE receipt=r; END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.claim_upi(s uuid)
RETURNS TABLE(receipt uuid,provider_order text,amount bigint) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH jobs AS (
  SELECT g.receipt FROM identity.gateway_orders g WHERE g.shop_id=s AND g.due<=clock_timestamp()
  ORDER BY g.due LIMIT 4 FOR UPDATE SKIP LOCKED
 ), leased AS (
  UPDATE identity.gateway_orders g SET checks=checks+1,
   due=CASE WHEN g.checks<90 THEN clock_timestamp()+interval '20 seconds' END
  FROM jobs j WHERE g.receipt=j.receipt RETURNING g.*
 )
 SELECT l.receipt,l.provider_order,o.total FROM leased l JOIN identity.cash_orders o USING(shop_id,reference)
$$;

CREATE OR REPLACE FUNCTION identity.finish_upi(s uuid,r uuid,p text,payment text,amount bigint,result text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE g identity.gateway_orders; o identity.cash_orders; stamp timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 SELECT * INTO g FROM identity.gateway_orders WHERE shop_id=s AND receipt=r FOR UPDATE;
 IF NOT FOUND OR g.provider_order IS DISTINCT FROM p THEN RETURN; END IF;
 SELECT * INTO STRICT o FROM identity.cash_orders WHERE shop_id=s AND reference=g.reference FOR UPDATE;
 stamp:=clock_timestamp();
 IF o.method<>'upi' OR o.total IS DISTINCT FROM amount THEN RETURN; END IF;
 IF o.received_at IS NOT NULL THEN
  UPDATE identity.gateway_orders SET due=NULL,review=review OR result='review'
   OR (result='captured' AND payment IS DISTINCT FROM o.gateway_payment) WHERE receipt=r;
  RETURN;
 END IF;
 IF result='captured' AND p IS NOT NULL AND payment ~ '^pay_[A-Za-z0-9]+$' AND NOT g.review
    AND stamp<o.expires_at AND o.cancelled_at IS NULL AND o.fulfilment='pending' THEN
  UPDATE identity.cash_orders SET received_at=stamp,gateway_payment=payment,gateway_state='captured'
   WHERE shop_id=s AND reference=g.reference;
  UPDATE identity.gateway_orders SET due=NULL WHERE receipt=r;
 ELSIF result IN ('captured','review') OR g.review OR p IS NULL THEN
  UPDATE identity.gateway_orders SET due=NULL,review=true WHERE receipt=r;
  UPDATE identity.cash_orders SET gateway_state='review' WHERE shop_id=s AND reference=g.reference;
 ELSE
  IF stamp>=o.expires_at THEN UPDATE identity.gateway_orders SET due=NULL WHERE receipt=r; END IF;
  UPDATE identity.cash_orders SET gateway_state=CASE WHEN result='failed' THEN 'failed' ELSE 'pending' END
   WHERE shop_id=s AND reference=g.reference;
 END IF;
END $$;

REVOKE ALL ON FUNCTION identity.bind_upi(uuid,uuid,text,bigint),identity.wake_upi(uuid,text,bytea,bytea),
 identity.claim_upi(uuid),identity.finish_upi(uuid,uuid,text,text,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.bind_upi(uuid,uuid,text,bigint),identity.wake_upi(uuid,text,bytea,bytea),
 identity.claim_upi(uuid),identity.finish_upi(uuid,uuid,text,text,bigint,text) TO bk_gateway;
CREATE OR REPLACE FUNCTION identity.bound_upi(s uuid,p text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT provider_order FROM identity.gateway_orders WHERE shop_id=s AND provider_order=p
$$;
REVOKE ALL ON FUNCTION identity.bound_upi(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.bound_upi(uuid,text) TO bk_gateway;
COMMIT;
