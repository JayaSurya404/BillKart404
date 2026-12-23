BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.offer_challenges(
 customer uuid PRIMARY KEY REFERENCES identity.customers ON DELETE CASCADE,
 revision integer NOT NULL, sender text NOT NULL, recipient bytea NOT NULL CHECK(length(recipient)=32),
 challenge bytea UNIQUE NOT NULL CHECK(length(challenge)=32), issued timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE identity.offer_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.offer_challenges FROM PUBLIC,bk_identity,bk_messaging;
ALTER TABLE identity.marketing_consent ADD COLUMN IF NOT EXISTS sender text,
 ADD COLUMN IF NOT EXISTS recipient bytea, ADD COLUMN IF NOT EXISTS confirmed timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS unique_offer_number ON identity.marketing_consent(shop,sender,recipient);
CREATE INDEX IF NOT EXISTS offer_stop ON identity.marketing_consent(sender,recipient);

CREATE OR REPLACE FUNCTION identity.offer_phone(s uuid,p uuid,rev integer)
RETURNS bytea LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT phone FROM identity.customers WHERE id=p AND shop_id=s AND subject=current_setting('billkart.user_id')::uuid
 AND revision=rev AND offers AND until_at>clock_timestamp() FOR UPDATE
$$;
CREATE OR REPLACE FUNCTION identity.offer_request(s uuid,p uuid,rev integer,phone_id text,who bytea,nonce bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF identity.offer_phone(s,p,rev) IS NULL THEN RETURN false; END IF;
 INSERT INTO identity.offer_challenges(customer,revision,sender,recipient,challenge)
 VALUES(p,rev,phone_id,who,nonce) ON CONFLICT(customer) DO UPDATE SET revision=rev,sender=phone_id,
 recipient=who,challenge=nonce,issued=clock_timestamp();
 INSERT INTO identity.privacy_log(shop_id,subject,profile,kind,notice)
 VALUES(s,current_setting('billkart.user_id')::uuid,p,'offer_requested','wa-offers-v1');
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.offer_confirm(s uuid,phone_id text,who bytea,nonce bytea,stamp timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c identity.customers;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(encode(who,'hex'),712));
 IF stamp IS NULL OR stamp>now()+interval '1 minute' OR stamp<now()-interval '10 minutes' THEN RETURN false; END IF;
 SELECT a.* INTO c FROM identity.customers a JOIN identity.offer_challenges h ON h.customer=a.id
 WHERE a.shop_id=s AND a.revision=h.revision AND a.offers AND a.phone IS NOT NULL AND a.until_at>clock_timestamp()
 AND h.sender=phone_id AND h.recipient=who AND h.challenge=nonce AND h.issued>clock_timestamp()-interval '10 minutes'
 AND stamp>=date_trunc('second',h.issued) AND NOT EXISTS(SELECT FROM identity.wa_stops w
 WHERE w.sender=phone_id AND w.recipient=who AND w.stopped>=date_trunc('second',h.issued))
 FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM identity.offer_challenges WHERE customer=c.id AND challenge=nonce;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM identity.marketing_consent WHERE shop=s AND sender=phone_id AND recipient=who
 AND customer<>c.id AND verified_until>now()) THEN RETURN false; END IF;
 DELETE FROM identity.marketing_consent WHERE shop=s AND sender=phone_id AND recipient=who AND customer<>c.id;
 INSERT INTO identity.marketing_consent(shop,customer,revision,verified_until,sender,recipient,confirmed)
 VALUES(s,c.id,c.revision,least(c.until_at,stamp+interval '30 days'),phone_id,who,stamp)
 ON CONFLICT(shop,customer) DO UPDATE SET revision=c.revision,verified_until=excluded.verified_until,
 sender=phone_id,recipient=who,confirmed=stamp;
 INSERT INTO identity.privacy_log(shop_id,subject,profile,kind,notice) VALUES(s,c.subject,c.id,'offer_verified','wa-offers-v1');
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.offer_stop() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 WITH revoked AS (DELETE FROM identity.marketing_consent WHERE sender=NEW.sender AND recipient=NEW.recipient
 AND confirmed<=NEW.stopped RETURNING shop,customer),
 released AS (DELETE FROM identity.campaign_audience a USING revoked r WHERE (a.shop,a.customer)=(r.shop,r.customer))
 INSERT INTO identity.privacy_log(shop_id,subject,profile,kind,notice)
 SELECT r.shop,c.subject,c.id,'offer_stopped','wa-offers-v1' FROM revoked r JOIN identity.customers c ON c.id=r.customer;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER offer_stop AFTER INSERT OR UPDATE ON identity.wa_stops
 FOR EACH ROW EXECUTE FUNCTION identity.offer_stop();
REVOKE ALL ON FUNCTION identity.offer_phone(uuid,uuid,integer),identity.offer_request(uuid,uuid,integer,text,bytea,bytea),
 identity.offer_confirm(uuid,text,bytea,bytea,timestamptz),identity.offer_stop() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.offer_phone(uuid,uuid,integer),identity.offer_request(uuid,uuid,integer,text,bytea,bytea) TO bk_identity;
GRANT EXECUTE ON FUNCTION identity.offer_confirm(uuid,text,bytea,bytea,timestamptz) TO bk_messaging;
CREATE OR REPLACE FUNCTION identity.release_marketing() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 DELETE FROM identity.offer_challenges WHERE customer=OLD.id;
 DELETE FROM identity.campaign_audience WHERE shop=OLD.shop_id AND customer=OLD.id;
 DELETE FROM identity.marketing_consent WHERE shop=OLD.shop_id AND customer=OLD.id;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION identity.my_privacy_page(skip_events integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH me AS (SELECT current_setting('billkart.user_id')::uuid AS uid), activity AS (SELECT l.id,s.name AS shop,l.kind,l.notice,l.stamp,l.reviewed,l.resolved
 FROM identity.privacy_log l JOIN identity.shops s ON s.id=l.shop_id,me WHERE l.subject=me.uid
 AND (coalesce(l.resolved,l.stamp)>statement_timestamp()-interval '90 days' OR (kind='grievance' AND resolved IS NULL))
 ORDER BY l.stamp DESC,l.id DESC LIMIT 201 OFFSET skip_events)
 SELECT jsonb_build_object('profiles',coalesce((
 SELECT jsonb_agg(jsonb_build_object('id',c.id,'shop',s.name,'revision',c.revision,'until',c.until_at,
  'verifiedUntil',(SELECT v.verified_until FROM identity.marketing_consent v WHERE v.shop=c.shop_id AND v.customer=c.id
    AND v.revision=c.revision AND v.confirmed IS NOT NULL AND v.verified_until>statement_timestamp()),
  'suffix',c.suffix,'offers',c.offers,'visits',coalesce((SELECT jsonb_agg(v.visited ORDER BY v.visited DESC)
  FROM identity.visits v WHERE v.customer=c.id AND v.visited>statement_timestamp()-interval '90 days'),'[]')) ORDER BY s.name)
 FROM identity.customers c JOIN identity.shops s ON s.id=c.shop_id,me
 WHERE c.subject=me.uid AND c.until_at>statement_timestamp()),'[]'),
 'moreHistory',(SELECT count(*)>200 FROM activity),
 'history',coalesce((SELECT jsonb_agg(e ORDER BY e.stamp DESC,e.id DESC) FROM
 (SELECT * FROM activity ORDER BY stamp DESC,id DESC LIMIT 200)e),'[]'))
$$;
CREATE OR REPLACE FUNCTION identity.purge_offers() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 DELETE FROM identity.offer_challenges WHERE issued<=now()-interval '10 minutes';
 DELETE FROM identity.marketing_consent WHERE verified_until<=now();
END $$;
REVOKE ALL ON FUNCTION identity.purge_offers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.purge_offers() TO bk_identity;
CREATE OR REPLACE FUNCTION identity.marketable(s uuid,at_time timestamptz)
RETURNS TABLE(customer uuid,revision integer) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT c.id,c.revision FROM identity.customers c JOIN identity.marketing_consent v
 ON v.shop=c.shop_id AND v.customer=c.id AND v.revision=c.revision
 WHERE c.shop_id=s AND c.offers AND c.phone IS NOT NULL AND c.until_at>at_time AND v.confirmed IS NOT NULL AND v.sender IS NOT NULL AND v.recipient IS NOT NULL AND v.verified_until>at_time
 AND (v.last_sent IS NULL OR v.last_sent<=at_time-interval '7 days')
$$;

-- Internal outcomes across pages. No delivery or spend is inferred.
CREATE OR REPLACE FUNCTION identity.campaign_totals(s uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid;
BEGIN
 IF s IS NULL THEN
  IF current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2'
   OR NOT EXISTS(SELECT FROM identity.administrators WHERE user_id=u) THEN RETURN NULL; END IF;
 ELSIF NOT EXISTS(SELECT FROM identity.memberships WHERE user_id=u AND shop_id=s AND role='owner') THEN RETURN NULL;
 END IF;
 RETURN (SELECT jsonb_build_object('total',count(*),
  'awaiting',count(*) FILTER(WHERE status='requested' AND scheduled>statement_timestamp()),
  'approved',count(*) FILTER(WHERE status='approved' AND scheduled>statement_timestamp()),
  'reserved',count(*) FILTER(WHERE status='reserved' AND scheduled>statement_timestamp()),
  'expired',count(*) FILTER(WHERE status='expired' OR (status IN ('requested','approved','reserved') AND scheduled<=statement_timestamp())),
  'stopped',count(*) FILTER(WHERE status='stopped'),'rejected',count(*) FILTER(WHERE status='rejected'))
 FROM identity.campaigns WHERE s IS NULL OR shop=s);
END $$;
REVOKE ALL ON FUNCTION identity.campaign_totals(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.campaign_totals(uuid) TO bk_identity;
COMMIT;
