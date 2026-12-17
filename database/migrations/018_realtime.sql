BEGIN;
SELECT pg_advisory_xact_lock(428101);

-- Serialize the cursor with the shop's committed transitions, not global sequence allocation.
CREATE TABLE IF NOT EXISTS identity.queue_clock(
 shop_id uuid PRIMARY KEY REFERENCES identity.shops ON DELETE CASCADE,
 revision bigint NOT NULL, paid bigint NOT NULL
);
ALTER TABLE identity.queue_clock ENABLE ROW LEVEL SECURITY;
LOCK TABLE identity.queue_events IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO identity.queue_clock
 SELECT e.shop_id,count(*),count(*) FILTER(WHERE stage='paid')
 FROM identity.queue_events e JOIN identity.shops s ON s.id=e.shop_id GROUP BY e.shop_id
 ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION identity.queue_tick() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.queue_clock AS c VALUES(NEW.shop_id,1,(NEW.stage='paid')::integer)
 ON CONFLICT(shop_id) DO UPDATE SET revision=c.revision+1,paid=c.paid+excluded.paid;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER tick AFTER INSERT ON identity.queue_events
 FOR EACH ROW EXECUTE FUNCTION identity.queue_tick();

-- Pending cash cancellations have no token, but the guest still needs the change.
CREATE OR REPLACE FUNCTION identity.signal_void() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.queue_events(shop_id,reference,stage) VALUES(NEW.shop_id,NEW.reference,'cancelled');
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER signal_void AFTER UPDATE OF cancelled_at ON identity.cash_orders
 FOR EACH ROW WHEN (NEW.token IS NULL AND OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL)
 EXECUTE FUNCTION identity.signal_void();

CREATE OR REPLACE FUNCTION identity.guest_room(qr uuid,ticket uuid,proof bytea)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT encode(sha256(uuid_send(link)||uuid_send(attempt)),'hex') FROM identity.cash_orders
 WHERE link=qr AND attempt=ticket AND recovery=proof AND source='qr'
 AND cancelled_at IS NULL AND fulfilment<>'collected'
 AND (received_at IS NOT NULL OR expires_at>statement_timestamp())
$$;

CREATE OR REPLACE FUNCTION identity.live_batch() RETURNS TABLE(id bigint,shop_id uuid,room text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT e.id,e.shop_id,CASE WHEN o.source='qr' THEN encode(sha256(uuid_send(o.link)||uuid_send(o.attempt)),'hex') END
 FROM identity.queue_events e LEFT JOIN identity.cash_orders o USING(shop_id,reference)
 WHERE e.sent_at IS NULL ORDER BY e.id LIMIT 64 FOR UPDATE OF e SKIP LOCKED
$$;
REVOKE ALL ON FUNCTION identity.queue_tick(),identity.signal_void(),identity.guest_room(uuid,uuid,bytea),identity.live_batch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.guest_room(uuid,uuid,bytea),identity.live_batch() TO bk_identity;

CREATE OR REPLACE FUNCTION identity.kitchen(s uuid, ref text, target text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; job text;
BEGIN
 SELECT role INTO job FROM identity.memberships WHERE shop_id=s AND user_id=u
 AND role IN ('owner','manager','cashier','kitchen') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF ref IS NOT NULL THEN
  IF job='kitchen' AND target='collected' THEN RETURN NULL; END IF;
  UPDATE identity.cash_orders SET fulfilment=target WHERE shop_id=s AND reference=ref AND token IS NOT NULL
   AND received_at IS NOT NULL AND ((fulfilment='paid' AND target='preparing')
   OR (fulfilment='preparing' AND target='ready') OR (fulfilment='ready' AND target='collected'));
  IF NOT FOUND THEN RETURN '{"conflict":true}'::jsonb; END IF;
  INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'queue.'||target||':'||ref);
 END IF;
 RETURN jsonb_build_object('shop',(SELECT name FROM identity.shops WHERE id=s),'role',job,
  'cursor',coalesce((SELECT revision FROM identity.queue_clock WHERE shop_id=s),0),
  'paid_count',coalesce((SELECT paid FROM identity.queue_clock WHERE shop_id=s),0),
  'orders',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'payment',CASE WHEN method='cash' THEN 'cash' ELSE 'test_upi' END,
    'parcel',parcel,'counter',counter_label,'reference',reference,'token',token,'day',business_day,'stage',fulfilment,'received',received_at,
    'items',(SELECT jsonb_agg(jsonb_build_object('name',i->>'name','quantity',i->'quantity','category',i->>'category')) FROM jsonb_array_elements(items) i))
    ORDER BY received_at,reference) FROM identity.cash_orders
    WHERE shop_id=s AND token IS NOT NULL AND received_at IS NOT NULL
    AND (method='cash' OR (method='upi' AND gateway_state='captured')) AND fulfilment NOT IN ('collected','cancelled')),'[]'::jsonb));
END $$;
COMMIT;
