BEGIN;
SELECT pg_advisory_xact_lock(428101);
ALTER TABLE identity.gateway_orders ADD COLUMN IF NOT EXISTS lease_id uuid;
-- Resume monitors stranded by the old 91st claim without extending their window.
UPDATE identity.gateway_orders SET due=clock_timestamp()
 WHERE switched_at>clock_timestamp()-interval '72 hours' AND due IS NULL;

-- Serialize accepted notifications with the final cash switch check. A duplicate
-- must not extend the retry budget or invalidate an in-flight provider read.
CREATE OR REPLACE FUNCTION identity.wake_upi(s uuid,p text,e bytea,b bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r uuid;
BEGIN
 SELECT receipt INTO r FROM identity.gateway_orders WHERE shop_id=s AND provider_order=p FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO identity.gateway_events(receipt,event_hash,body_hash) VALUES(r,e,b) ON CONFLICT DO NOTHING;
 IF FOUND THEN
  UPDATE identity.gateway_orders SET due=clock_timestamp(),lease_id=NULL,checks=0 WHERE receipt=r;
 END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.claim_upi_v2(s uuid)
RETURNS TABLE(receipt uuid,provider_order text,amount bigint,lease_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH jobs AS (
  SELECT g.receipt FROM identity.gateway_orders g WHERE g.shop_id=s AND g.due<=clock_timestamp()
  ORDER BY g.due LIMIT 4 FOR UPDATE SKIP LOCKED
 ), leased AS (
  UPDATE identity.gateway_orders g SET checks=checks+1,lease_id=gen_random_uuid(),
   due=CASE
    WHEN g.switched_at IS NOT NULL AND g.switched_at+interval '72 hours'>clock_timestamp()
     THEN least(g.switched_at+interval '72 hours',clock_timestamp()+
       CASE WHEN g.checks<12 THEN interval '30 seconds' ELSE interval '15 minutes' END)
    WHEN g.checks<90 THEN clock_timestamp()+interval '20 seconds'
   END
  FROM jobs j WHERE g.receipt=j.receipt RETURNING g.*
 )
 SELECT l.receipt,l.provider_order,o.total,l.lease_id FROM leased l
 JOIN identity.cash_orders o USING(shop_id,reference)
$$;

CREATE OR REPLACE FUNCTION identity.finish_upi_v2(s uuid,r uuid,p text,payment text,amount bigint,result text,lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 -- switch_cash resets checks to zero. Ignore a pre-switch result until the
 -- new cash monitor has claimed its own read. Never consume a newer wake-up.
 UPDATE identity.gateway_orders SET lease_id=NULL
 WHERE shop_id=s AND receipt=r AND provider_order IS NOT DISTINCT FROM p AND lease_id=lease AND checks>0;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM identity.finish_upi(s,r,p,payment,amount,result);
 RETURN true;
END $$;

REVOKE EXECUTE ON FUNCTION identity.claim_upi(uuid),identity.finish_upi(uuid,uuid,text,text,bigint,text) FROM bk_gateway;
REVOKE ALL ON FUNCTION identity.claim_upi_v2(uuid),identity.finish_upi_v2(uuid,uuid,text,text,bigint,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.claim_upi_v2(uuid),identity.finish_upi_v2(uuid,uuid,text,text,bigint,text,uuid) TO bk_gateway;
COMMIT;
