\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $$
DECLARE s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); a jsonb; b jsonb; t timestamptz; elapsed float[];
BEGIN
 INSERT INTO identity.shops VALUES(s,'Paged kitchen');
 INSERT INTO identity.memberships VALUES(s,u,'kitchen');
 PERFORM set_config('billkart.user_id',u::text,true);
 INSERT INTO identity.cash_orders(shop_id,link,attempt,reference,request,items,total,received_at,received_by,tender,token,business_day,fulfilment)
 SELECT s,gen_random_uuid(),gen_random_uuid(),lpad(i::text,10,'0'),'[]',
 '[{"name":"Tea","category":"Drinks","quantity":1}]',1500,transaction_timestamp(),u,1500,i,current_date,
 CASE WHEN i<=1000 THEN 'paid' WHEN i<=1021 THEN 'preparing' ELSE 'ready' END FROM generate_series(1,1042) i;
 SET LOCAL ROLE bk_identity;
 a:=identity.kitchen_page(s,NULL,NULL,0,0,0);
 b:=identity.kitchen_page(s,NULL,NULL,1,1,1);
 ASSERT jsonb_array_length(a->'orders')=60 AND jsonb_array_length(b->'orders')=22;
 ASSERT a->'lanes' @> '{"paid":{"total":1000},"preparing":{"total":21},"ready":{"total":21}}';
 ASSERT b->'orders'->0->>'token'='21';
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(a->'orders') x JOIN jsonb_array_elements(b->'orders') y
 ON x->>'reference'=y->>'reference');
 ASSERT identity.kitchen_page(s,NULL,NULL,999999,0,0)->'lanes'->'paid'->>'page'='49';
 ASSERT identity.kitchen_page(s,'0000001042','collected',0,0,0) IS NULL;
 ASSERT identity.kitchen_page(s,'0000000001','preparing',0,0,0)->'lanes'->'paid'->>'total'='999';
 b:=identity.kitchen_page(s,NULL,NULL,1,1,1);
 ASSERT (b->>'cursor')::bigint > (a->>'cursor')::bigint;
 ASSERT b->>'paid_count'=a->>'paid_count';
 ASSERT identity.kitchen_page(s,'0000000001','preparing',0,0,0) ? 'conflict';
 ASSERT identity.kitchen_page(gen_random_uuid(),NULL,NULL,0,0,0) IS NULL;
 FOR i IN 1..50 LOOP
  t:=clock_timestamp();
  b:=identity.kitchen_page(s,NULL,NULL,i%50,0,0);
  elapsed:=array_append(elapsed,extract(epoch FROM clock_timestamp()-t)*1000);
 END LOOP;
 RAISE NOTICE '50 sequential SQL reads, 1042 tickets, median and p95 ms %',
 (SELECT percentile_cont(ARRAY[0.5,0.95]) WITHIN GROUP (ORDER BY v) FROM unnest(elapsed) v);
 PERFORM set_config('billkart.user_id',gen_random_uuid()::text,true);
 ASSERT identity.kitchen_page(s,NULL,NULL,1,0,0) IS NULL;
END $$;
ROLLBACK;
