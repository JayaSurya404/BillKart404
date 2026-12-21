BEGIN;
SELECT pg_advisory_xact_lock(428101);
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='bk_messaging') THEN
  CREATE ROLE bk_messaging LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
 END IF;
END $$;
ALTER ROLE bk_messaging PASSWORD :'messaging_password';
GRANT USAGE ON SCHEMA identity TO bk_messaging;

-- A short-lived receipt capability is exchanged for consent from the WhatsApp sender.
CREATE TABLE IF NOT EXISTS identity.wa_orders(
 shop uuid NOT NULL, ref text NOT NULL, sender text NOT NULL, challenge bytea UNIQUE,
 issued timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL,
 recipient bytea, destination bytea, consented timestamptz, revoked timestamptz,
 notice text NOT NULL DEFAULT 'order-updates-v1',
 PRIMARY KEY(shop,ref), FOREIGN KEY(shop,ref) REFERENCES identity.cash_orders(shop_id,reference) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS wa_recipient ON identity.wa_orders(sender,recipient);
CREATE INDEX IF NOT EXISTS wa_expiry ON identity.wa_orders(expires);
CREATE TABLE IF NOT EXISTS identity.wa_stops(
 sender text NOT NULL, recipient bytea NOT NULL, stopped timestamptz NOT NULL,
 PRIMARY KEY(sender,recipient)
);
CREATE TABLE IF NOT EXISTS identity.wa_jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop uuid NOT NULL,ref text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('receipt','ready')),provider text UNIQUE,
 status text NOT NULL DEFAULT 'waiting' CHECK(status IN
 ('waiting','sending','unknown','accepted','sent','delivered','read','failed','suppressed')),
 attempts int NOT NULL DEFAULT 0,due timestamptz NOT NULL DEFAULT now(),changed timestamptz NOT NULL DEFAULT now(),
 UNIQUE(shop,ref,kind),FOREIGN KEY(shop,ref) REFERENCES identity.wa_orders ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS wa_due ON identity.wa_jobs(due) WHERE status='waiting';
CREATE INDEX IF NOT EXISTS wa_log ON identity.wa_jobs(shop,changed DESC);
ALTER TABLE identity.wa_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.wa_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.wa_stops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.wa_orders,identity.wa_jobs,identity.wa_stops FROM PUBLIC,bk_identity,bk_messaging,bk_gateway;

CREATE OR REPLACE FUNCTION identity.wa_request(s uuid,phone text,qr uuid,ticket uuid,proof bytea,nonce bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.wa_orders(shop,ref,sender,challenge,expires)
 SELECT shop_id,reference,phone,nonce,received_at+interval '24 hours' FROM identity.cash_orders o
 WHERE shop_id=s AND link=qr AND attempt=ticket AND recovery=proof AND source='qr'
 AND received_at>now()-interval '24 hours' AND cancelled_at IS NULL AND token IS NOT NULL
 AND (method IN ('cash','external_upi','external_card') OR (method IN ('upi','card') AND gateway_state='captured'))
 AND NOT EXISTS(SELECT FROM identity.refunds WHERE shop_id=s AND reference=o.reference AND status<>'failed')
 ON CONFLICT(shop,ref) DO UPDATE SET challenge=excluded.challenge,issued=now(),sender=excluded.sender,revoked=NULL
 WHERE identity.wa_orders.consented IS NULL;
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION identity.wa_status(s uuid,phone text,qr uuid,ticket uuid,proof bytea,withdraw boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target text; a identity.wa_orders;
BEGIN
 SELECT reference INTO target FROM identity.cash_orders WHERE shop_id=s AND link=qr AND attempt=ticket
 AND recovery=proof AND source='qr' AND received_at>now()-interval '24 hours' AND cancelled_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM identity.wa_orders WHERE shop=s AND ref=target AND sender=phone FOR UPDATE;
 IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
 IF withdraw THEN
  UPDATE identity.wa_orders SET challenge=NULL,revoked=now(),destination=NULL WHERE shop=s AND ref=target;
  UPDATE identity.wa_jobs SET status='suppressed',changed=now() WHERE shop=s AND ref=target AND status IN ('waiting','sending');
 END IF;
 RETURN jsonb_build_object('confirmed',a.consented IS NOT NULL,'stopped',withdraw OR a.revoked IS NOT NULL,
 'pending',a.challenge IS NOT NULL AND a.issued>now()-interval '10 minutes' AND NOT withdraw,
 'updates',(SELECT jsonb_object_agg(kind,status) FROM identity.wa_jobs WHERE shop=s AND ref=target));
END $$;
REVOKE ALL ON FUNCTION identity.wa_status(uuid,text,uuid,uuid,bytea,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.wa_status(uuid,text,uuid,uuid,bytea,boolean) TO bk_messaging;

CREATE OR REPLACE FUNCTION identity.wa_consent(s uuid,phone text,who bytea,cipher bytea,nonce bytea,stamp timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(encode(who,'hex'),712));
 IF nonce IS NULL THEN
  INSERT INTO identity.wa_stops VALUES(phone,who,stamp) ON CONFLICT(sender,recipient)
   DO UPDATE SET stopped=greatest(identity.wa_stops.stopped,excluded.stopped);
  UPDATE identity.wa_orders SET revoked=now(),destination=NULL WHERE sender=phone AND recipient=who
   AND revoked IS NULL AND consented<=stamp;
  UPDATE identity.wa_jobs j SET status='suppressed',changed=now() FROM identity.wa_orders a
   WHERE (a.shop,a.ref)=(j.shop,j.ref) AND a.sender=phone AND a.recipient=who AND a.revoked IS NOT NULL
   AND j.status IN ('waiting','sending');
  RETURN true;
 END IF;
 IF cipher IS NULL OR stamp IS NULL OR stamp>now()+interval '1 minute' OR stamp<now()-interval '10 minutes'
 OR EXISTS(SELECT FROM identity.wa_stops WHERE sender=phone AND recipient=who AND stopped>=stamp) THEN RETURN false; END IF;
 UPDATE identity.wa_orders SET challenge=NULL,recipient=who,destination=cipher,consented=stamp
 WHERE shop=s AND sender=phone AND challenge=nonce AND consented IS NULL AND expires>now()
 AND issued>now()-interval '10 minutes' AND stamp>=issued-interval '5 seconds'
 -- Inbound timestamps only resolve seconds. STOP wins an ambiguous tie.
 AND NOT EXISTS(SELECT FROM identity.wa_stops WHERE sender=phone AND recipient=who
                AND stopped>=date_trunc('second',issued))
 RETURNING ref INTO target;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO identity.wa_jobs(shop,ref,kind) VALUES(s,target,'receipt'),(s,target,'ready');
 RETURN true;
END $$;

-- Poll durable order state. No provider work or new trigger in the payment transaction.
CREATE OR REPLACE FUNCTION identity.wa_claim(s uuid,phone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target uuid;
BEGIN
 SELECT j.id INTO target FROM identity.wa_jobs j JOIN identity.wa_orders a USING(shop,ref)
 JOIN identity.cash_orders o ON (o.shop_id,o.reference)=(j.shop,j.ref)
 WHERE j.shop=s AND a.sender=phone AND j.status='waiting' AND j.due<=now() AND a.expires>now()
 AND a.revoked IS NULL AND a.destination IS NOT NULL AND (j.kind='receipt' OR o.fulfilment='ready')
 ORDER BY j.due,j.kind DESC LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
 UPDATE identity.wa_jobs SET status='sending',changed=now(),attempts=attempts+1 WHERE id=target;
 RETURN target;
END $$;

CREATE OR REPLACE FUNCTION identity.wa_dispatch(s uuid,phone text,target uuid)
RETURNS TABLE(destination bytea,recipient bytea,kind text,shop_name text,ref text,token text,total bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE who bytea;
BEGIN
 SELECT a.recipient INTO who FROM identity.wa_orders a JOIN identity.wa_jobs j ON (a.shop,a.ref)=(j.shop,j.ref)
 WHERE j.id=target AND j.shop=s AND a.sender=phone;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(encode(who,'hex'),712));
 RETURN QUERY SELECT a.destination,a.recipient,j.kind,b.name,j.ref,o.token::text,o.total::bigint
 FROM identity.wa_jobs j JOIN identity.wa_orders a ON (a.shop,a.ref)=(j.shop,j.ref)
 JOIN identity.cash_orders o ON (o.shop_id,o.reference)=(j.shop,j.ref) JOIN identity.shops b ON b.id=j.shop
 WHERE j.id=target AND j.shop=s AND a.sender=phone AND j.status='sending' AND a.expires>clock_timestamp()
 AND a.revoked IS NULL AND a.destination IS NOT NULL AND o.received_at IS NOT NULL AND o.cancelled_at IS NULL
 AND (o.method IN ('cash','external_upi','external_card') OR (o.method IN ('upi','card') AND o.gateway_state='captured'))
 AND (j.kind='receipt' OR o.fulfilment='ready')
 AND NOT EXISTS(SELECT FROM identity.refunds r WHERE r.shop_id=s AND r.reference=j.ref AND r.status<>'failed')
 AND NOT EXISTS(SELECT FROM identity.wa_stops x WHERE x.sender=phone AND x.recipient=who AND x.stopped>=a.consented)
 FOR UPDATE OF j;
END $$;

CREATE OR REPLACE FUNCTION identity.wa_result(s uuid,phone text,target uuid,mid text,outcome text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE identity.wa_jobs j SET provider=coalesce(j.provider,mid),changed=now(),
 status=CASE WHEN outcome='waiting' AND attempts>=4 THEN 'failed' ELSE outcome END,
 due=now()+interval '30 seconds'*(1<<least(attempts,4))
 FROM identity.wa_orders a WHERE (a.shop,a.ref)=(j.shop,j.ref) AND a.sender=phone AND a.shop=s
 AND (j.id=target OR (target IS NULL AND j.provider=mid)) AND (j.provider IS NULL OR j.provider=mid)
 AND ((j.status='sending' AND outcome IN ('waiting','unknown','accepted','suppressed','failed'))
 OR (mid IS NOT NULL AND j.status IN ('sending','unknown','accepted','sent','delivered','failed') AND
 ((outcome='read') OR (outcome='delivered' AND j.status<>'delivered')
 OR (outcome IN ('sent','failed') AND j.status IN ('sending','unknown','accepted'))
 OR (outcome='failed' AND j.status='sent'))));
END $$;

CREATE OR REPLACE FUNCTION identity.wa_cleanup() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE identity.wa_jobs SET status='unknown',changed=now() WHERE status='sending' AND changed<now()-interval '2 minutes';
 UPDATE identity.wa_jobs j SET status='suppressed',changed=now() FROM identity.wa_orders a
 WHERE (a.shop,a.ref)=(j.shop,j.ref) AND j.status='waiting' AND a.expires<=now();
 UPDATE identity.wa_orders SET destination=NULL,challenge=NULL WHERE expires<=now() AND (destination IS NOT NULL OR challenge IS NOT NULL);
 DELETE FROM identity.wa_orders WHERE expires<now()-interval '30 days';
END $$;

CREATE OR REPLACE FUNCTION identity.wa_activity(s uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM identity.memberships WHERE user_id=u AND shop_id=s AND role='owner') THEN RETURN NULL; END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'whatsapp.activity');
 RETURN coalesce((SELECT jsonb_agg(q) FROM (SELECT ref,kind,status,changed FROM identity.wa_jobs WHERE shop=s ORDER BY changed DESC LIMIT 30)q),'[]');
END $$;
REVOKE ALL ON FUNCTION identity.wa_request(uuid,text,uuid,uuid,bytea,bytea),identity.wa_consent(uuid,text,bytea,bytea,bytea,timestamptz),
 identity.wa_claim(uuid,text),identity.wa_dispatch(uuid,text,uuid),identity.wa_result(uuid,text,uuid,text,text),
 identity.wa_cleanup(),identity.wa_activity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.wa_request(uuid,text,uuid,uuid,bytea,bytea),identity.wa_consent(uuid,text,bytea,bytea,bytea,timestamptz),
 identity.wa_claim(uuid,text),identity.wa_dispatch(uuid,text,uuid),identity.wa_result(uuid,text,uuid,text,text),identity.wa_cleanup() TO bk_messaging;
GRANT EXECUTE ON FUNCTION identity.wa_activity(uuid) TO bk_identity;
COMMIT;
