BEGIN;
SELECT pg_advisory_xact_lock(428101);

CREATE INDEX IF NOT EXISTS pilot_receipts ON identity.cash_orders(shop_id,received_at)
 WHERE received_at IS NOT NULL;

-- A bounded report of enrolled shops. Only the receipt cohort is historical.
CREATE OR REPLACE FUNCTION identity.pilot_monitor(days_back int, off_rows int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor_id uuid:=nullif(current_setting('billkart.user_id',true),'')::uuid;
 observed timestamptz:=clock_timestamp(); report_day date; from_time timestamptz; result jsonb;
BEGIN
 IF actor_id IS NULL OR current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2'
   OR days_back IS NULL OR days_back NOT BETWEEN 0 AND 30
   OR off_rows IS NULL OR off_rows NOT BETWEEN 0 AND 1000000 THEN RETURN NULL; END IF;
 PERFORM FROM identity.administrators WHERE user_id=actor_id FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 report_day:=(observed AT TIME ZONE 'Asia/Kolkata')::date-days_back;
 from_time:=report_day::timestamp AT TIME ZONE 'Asia/Kolkata';
 INSERT INTO identity.plan_audit(actor,action) VALUES(actor_id,'operations.pilot_monitor:'||report_day::text);
 WITH batch AS (
  SELECT p.shop,p.active,p.started,b.name,r.support,r.finance
  FROM identity.pilot_shops p JOIN identity.shops b ON b.id=p.shop
  JOIN identity.shop_review r ON r.shop=p.shop
  ORDER BY b.name,p.shop LIMIT 21 OFFSET off_rows
 ), page AS (
  SELECT * FROM batch ORDER BY name,shop LIMIT 20
 ), details AS (
  SELECT p.shop AS id,p.name,p.active,p.support,p.finance,
   receipts.paid,receipts.gross,receipts.refunded,receipts.unresolved,
   tickets.waiting,tickets.oldest
  FROM page p CROSS JOIN LATERAL (
   SELECT count(*) AS paid,coalesce(sum(o.total),0) AS gross,
    coalesce(sum(f.processed),0) AS refunded,coalesce(sum(f.pending),0) AS unresolved
   FROM identity.cash_orders o CROSS JOIN LATERAL (
    SELECT sum(amount) FILTER(WHERE status='processed') AS processed,
     count(*) FILTER(WHERE status IN ('queued','pending','review')) AS pending
    FROM identity.refunds WHERE shop_id=o.shop_id AND reference=o.reference
   ) f WHERE o.shop_id=p.shop AND o.created_at>=p.started
    AND o.received_at>=from_time AND o.received_at<from_time+interval '24 hours'
  ) receipts CROSS JOIN LATERAL (
   SELECT count(*) AS waiting,min(received_at) AS oldest FROM identity.cash_orders
   WHERE shop_id=p.shop AND created_at>=p.started AND received_at IS NOT NULL
    AND token IS NOT NULL AND fulfilment NOT IN ('collected','cancelled')
  ) tickets
 )
 SELECT jsonb_build_object('day',report_day,'observed',observed,'more',(SELECT count(*)>20 FROM batch),
   'rows',coalesce(jsonb_agg(d ORDER BY name,id),'[]'::jsonb)) INTO result FROM details d;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION identity.pilot_monitor(int,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.pilot_monitor(int,int) TO bk_identity;
COMMIT;
