BEGIN;
SELECT pg_advisory_xact_lock(428101);
ALTER TABLE identity.settings ADD COLUMN IF NOT EXISTS token_reset time;
GRANT UPDATE(token_reset) ON identity.settings TO bk_identity;
DROP POLICY IF EXISTS reset_owner ON identity.settings;
CREATE POLICY reset_owner ON identity.settings FOR UPDATE TO bk_identity USING
 (EXISTS (SELECT FROM identity.memberships m WHERE m.shop_id=settings.shop_id AND m.role='owner'));

ALTER TABLE identity.cash_orders ADD COLUMN IF NOT EXISTS token integer,
 ADD COLUMN IF NOT EXISTS business_day date;
CREATE UNIQUE INDEX IF NOT EXISTS daily_token ON identity.cash_orders(shop_id,business_day,token);
CREATE INDEX IF NOT EXISTS active_tickets ON identity.cash_orders(shop_id,received_at)
 WHERE token IS NOT NULL AND fulfilment<>'collected';
CREATE TABLE IF NOT EXISTS identity.token_sequences(
 shop_id uuid NOT NULL REFERENCES identity.shops, business_day date NOT NULL,
 last_token integer NOT NULL, PRIMARY KEY(shop_id,business_day)
);
CREATE TABLE IF NOT EXISTS identity.queue_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 shop_id uuid NOT NULL, reference text NOT NULL, stage text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), sent_at timestamptz,
 UNIQUE(shop_id,reference,stage)
);
CREATE INDEX IF NOT EXISTS queue_pending ON identity.queue_events(id) WHERE sent_at IS NULL;
ALTER TABLE identity.token_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.queue_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION identity.token_day(at_time timestamptz,reset_at time)
RETURNS date LANGUAGE sql STABLE AS $$
 SELECT ((at_time AT TIME ZONE 'Asia/Kolkata')-(reset_at-time '00:00'))::date
$$;
CREATE OR REPLACE FUNCTION identity.assign_token() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE cutoff time;
BEGIN
 IF OLD.received_at IS NULL AND NEW.received_at IS NOT NULL THEN
  SELECT token_reset INTO STRICT cutoff FROM identity.settings WHERE shop_id=NEW.shop_id;
  IF cutoff IS NULL THEN RAISE EXCEPTION 'Token reset not initialized'; END IF;
  NEW.business_day:=identity.token_day(NEW.received_at,cutoff);
  INSERT INTO identity.token_sequences AS seq VALUES(NEW.shop_id,NEW.business_day,1)
   ON CONFLICT(shop_id,business_day) DO UPDATE SET last_token=seq.last_token+1
   RETURNING last_token INTO NEW.token;
  NEW.fulfilment:='paid';
 END IF;
 IF NEW.token IS NOT NULL AND NEW.fulfilment<>OLD.fulfilment THEN
  INSERT INTO identity.queue_events(shop_id,reference,stage) VALUES(NEW.shop_id,NEW.reference,NEW.fulfilment);
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER queue_transition BEFORE UPDATE ON identity.cash_orders
 FOR EACH ROW EXECUTE FUNCTION identity.assign_token();

CREATE OR REPLACE FUNCTION identity.cash_view(o identity.cash_orders)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('reference',o.reference,'total',o.total,'items',o.items,
 'expires',o.expires_at,'received',o.received_at,'tender',o.tender,'change',o.change_due,
 'token',o.token,'day',o.business_day,'stage',o.fulfilment,
 'status',CASE WHEN o.received_at IS NOT NULL THEN 'paid'
 WHEN o.expires_at<=clock_timestamp() THEN 'expired' ELSE 'unpaid' END)
$$;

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
  'orders',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'reference',reference,'token',token,'day',business_day,'stage',fulfilment,'received',received_at,
    'items',(SELECT jsonb_agg(jsonb_build_object('name',i->>'name','quantity',i->'quantity','category',i->>'category')) FROM jsonb_array_elements(items) i))
    ORDER BY received_at,reference) FROM identity.cash_orders
    WHERE shop_id=s AND token IS NOT NULL AND fulfilment<>'collected'),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION identity.pending_signals() RETURNS TABLE(id bigint,shop_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT id,shop_id FROM identity.queue_events WHERE sent_at IS NULL ORDER BY id LIMIT 64 FOR UPDATE SKIP LOCKED
$$;
CREATE OR REPLACE FUNCTION identity.mark_signals(batch bigint[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 UPDATE identity.queue_events SET sent_at=clock_timestamp() WHERE id=ANY(batch) AND sent_at IS NULL
$$;
REVOKE ALL ON FUNCTION identity.assign_token(),identity.kitchen(uuid,text,text),identity.pending_signals(),identity.mark_signals(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.kitchen(uuid,text,text),identity.pending_signals(),identity.mark_signals(bigint[]) TO bk_identity;
COMMIT;
