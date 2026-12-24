BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE INDEX IF NOT EXISTS kitchen_by_stage ON identity.cash_orders(shop_id,fulfilment,received_at,reference)
 WHERE token IS NOT NULL AND received_at IS NOT NULL AND fulfilment IN ('paid','preparing','ready');
CREATE INDEX IF NOT EXISTS open_turns ON identity.turns(shop_id,day,token,number)
 WHERE stage NOT IN ('done','cancelled');
CREATE INDEX IF NOT EXISTS bills_day_number ON identity.bills(shop_id,issued DESC,number DESC);

CREATE OR REPLACE FUNCTION identity.kitchen_page(s uuid, ref text, target text, paid_page integer, prep_page integer, ready_page integer)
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
 -- Count and read the same snapshot. Only fetch line items for visible tickets.
 RETURN (WITH lanes AS (
  SELECT stage, count(o.reference) AS total, least(greatest(requested,0),greatest(count(o.reference)-1,0)/20) AS page
  FROM (VALUES ('paid',paid_page),('preparing',prep_page),('ready',ready_page)) AS v(stage,requested)
  LEFT JOIN identity.cash_orders o ON o.shop_id=s AND o.fulfilment=v.stage
    AND o.token IS NOT NULL AND o.received_at IS NOT NULL AND o.fulfilment IN ('paid','preparing','ready')
    AND (o.method IN ('cash','external_upi','external_card') OR (o.method IN ('upi','card') AND o.gateway_state='captured'))
  GROUP BY stage,requested
 ), visible AS (
  SELECT ticket.* FROM lanes l CROSS JOIN LATERAL (
   SELECT o.* FROM identity.cash_orders o WHERE o.shop_id=s AND o.fulfilment=l.stage
    AND o.token IS NOT NULL AND o.received_at IS NOT NULL AND o.fulfilment IN ('paid','preparing','ready')
    AND (o.method IN ('cash','external_upi','external_card') OR (o.method IN ('upi','card') AND o.gateway_state='captured'))
   ORDER BY o.received_at,o.reference LIMIT 20 OFFSET l.page*20
  ) ticket
 )
 SELECT jsonb_build_object('size',20,
  'lanes',(SELECT jsonb_object_agg(stage,jsonb_build_object('total',total,'page',page)) FROM lanes),
  'shop',(SELECT name FROM identity.shops WHERE id=s),'role',job,
  'cursor',coalesce((SELECT revision FROM identity.queue_clock WHERE shop_id=s),0),
  'paid_count',coalesce((SELECT paid FROM identity.queue_clock WHERE shop_id=s),0),
  'orders',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'payment',CASE WHEN method IN ('upi','card') THEN 'test_'||method ELSE method END,
    'parcel',parcel,'counter',counter_label,'reference',reference,'token',token,'day',business_day,'stage',fulfilment,'received',received_at,
    'items',(SELECT jsonb_agg(jsonb_build_object('name',i->>'name','quantity',i->'quantity','category',i->>'category')) FROM jsonb_array_elements(items) i))
    ORDER BY received_at,reference) FROM visible),'[]'::jsonb)));
END $$;
REVOKE ALL ON FUNCTION identity.kitchen_page(uuid,text,text,integer,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.kitchen_page(uuid,text,text,integer,integer,integer) TO bk_identity;

COMMIT;
