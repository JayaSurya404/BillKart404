BEGIN;
DO $$
DECLARE s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 ref text; qr uuid:=gen_random_uuid(); ticket uuid:=gen_random_uuid(); result jsonb;
 first_read record; retry record;
BEGIN
 INSERT INTO identity.shops VALUES(s,'Payment coverage');
 INSERT INTO identity.settings(shop_id,sealed,token_reset) VALUES(s,''::bytea,'00:00');
 INSERT INTO identity.memberships VALUES(s,u,'owner'),(s,c,'cashier');
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,source,recovery)
 VALUES(s,qr,ticket,'[]','[]',1234,'qr','proof') RETURNING reference INTO ref;
 PERFORM set_config('billkart.user_id',gen_random_uuid()::text,true);
 ASSERT identity.external_counter(s,ref,'external_card',1234) IS NULL;
 PERFORM set_config('billkart.user_id',c::text,true);
 ASSERT identity.external_counter(gen_random_uuid(),ref,'external_card',1234) IS NULL;
 ASSERT identity.external_counter(s,ref,'card',1234) IS NULL;
 ASSERT identity.external_counter(s,ref,'external_card',1233)->>'conflict'='true';
 result:=identity.external_counter(s,ref,'external_card',1234);
 ASSERT result->>'method'='external_card' AND result->>'token'='1' AND result->>'status'='paid';
 ASSERT identity.external_counter(s,ref,'external_card',1234)=result;
 ASSERT identity.external_counter(s,ref,'external_upi',1234)->>'conflict'='true';
 ASSERT identity.cash_counter(s,ref,1234) IS NULL;
 ASSERT identity.begin_upi(s,ref,qr,ticket,'proof') IS NULL;
 ASSERT identity.kitchen(s,NULL,NULL)->'orders'->0->>'payment'='external_card';
 PERFORM set_config('billkart.user_id',u::text,true);
 ASSERT identity.external_counter(s,ref,'external_card',1234)->>'conflict'='true';
 ASSERT identity.reserve_refund(s,ref,gen_random_uuid(),1,1234,'return','external_card') IS NULL;
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,source,created_by)
 VALUES(s,qr,gen_random_uuid(),'[]','[]',500,'staff',u) RETURNING reference INTO ref;
 ASSERT identity.external_counter(s,ref,'external_upi',500)->>'token'='2';
 ASSERT identity.finance_report(s,0) @> '{"external_card":1234,"external_upi":500,"cash":0,"upi":0,"card":0}';
 ASSERT identity.order_closing(s,identity.token_day(clock_timestamp(),'00:00'))='{"external_card":1234,"external_upi":500}'::jsonb;
 ASSERT (SELECT count(*)=2 FROM identity.journal WHERE shop_id=s AND debit IN ('external_card','external_upi'));
 ASSERT NOT EXISTS(SELECT FROM identity.books WHERE shop_id=s);
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,source,created_by)
 VALUES(s,qr,gen_random_uuid(),'[]','[]',500,'staff',u) RETURNING reference INTO ref;
 ASSERT identity.begin_upi(s,ref,NULL,NULL,NULL) IS NOT NULL;
 ASSERT identity.external_counter(s,ref,'external_upi',500)->>'conflict'='true';
 ASSERT identity.cash_counter(s,ref,500) IS NULL;
 -- A worker crash must not strand a switched order at the ordinary retry cap.
 -- Exercise scheduling only. No provider payment or receipt is manufactured.
 UPDATE identity.gateway_orders SET switched_at=clock_timestamp()-interval '24 hours',
  checks=95,due=clock_timestamp() WHERE shop_id=s AND reference=ref;
 SELECT * INTO STRICT first_read FROM identity.claim_upi_v2(s);
 ASSERT first_read.lease_id IS NOT NULL;
 ASSERT (SELECT due>clock_timestamp() AND due<=clock_timestamp()+interval '15 minutes'
  FROM identity.gateway_orders WHERE receipt=first_read.receipt);
 ASSERT NOT EXISTS(SELECT FROM identity.claim_upi_v2(s));
 UPDATE identity.gateway_orders SET due=clock_timestamp() WHERE receipt=first_read.receipt;
 SELECT * INTO STRICT retry FROM identity.claim_upi_v2(s);
 ASSERT retry.lease_id<>first_read.lease_id;
 ASSERT NOT identity.finish_upi_v2(s,retry.receipt,NULL,NULL,500,'review',NULL);
 ASSERT NOT identity.finish_upi_v2(s,retry.receipt,NULL,NULL,500,'review',first_read.lease_id);
 ASSERT NOT identity.finish_upi_v2(gen_random_uuid(),retry.receipt,NULL,NULL,500,'review',retry.lease_id);
 ASSERT (SELECT lease_id=retry.lease_id AND NOT review FROM identity.gateway_orders WHERE receipt=retry.receipt);
 UPDATE identity.gateway_orders SET checks=0,due=clock_timestamp() WHERE receipt=retry.receipt;
 ASSERT NOT identity.finish_upi_v2(s,retry.receipt,NULL,NULL,500,'review',retry.lease_id);
 UPDATE identity.gateway_orders SET checks=95,due=clock_timestamp(),switched_at=clock_timestamp()-interval '73 hours'
  WHERE receipt=retry.receipt;
 PERFORM identity.claim_upi_v2(s);
 ASSERT (SELECT due IS NULL FROM identity.gateway_orders WHERE receipt=retry.receipt);
 -- Only a completed report may publish settlement data. Exercise internal
 -- database rejection paths without manufacturing a provider settlement.
 PERFORM identity.payout_sync(s,NULL,'settlement_unavailable');
 ASSERT (SELECT issue='settlement_unavailable' FROM identity.recon_runs WHERE shop_id=s);
 BEGIN
  PERFORM identity.payout_sync(s,'[{},{}]',NULL);
  RAISE EXCEPTION 'Duplicate accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'Duplicate payout line' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM identity.payout_sync(s,'[{}]',NULL);
  RAISE EXCEPTION 'Missing fields accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'Invalid payout line' THEN RAISE; END IF;
 END;
 ASSERT (SELECT issue='settlement_unavailable' FROM identity.recon_runs WHERE shop_id=s);
 ASSERT NOT EXISTS(SELECT FROM identity.payout_lines WHERE shop_id=s);
 ASSERT NOT EXISTS(SELECT FROM identity.journal WHERE shop_id=s AND kind='settlement');
 PERFORM identity.payout_sync(s,'[]',NULL);
 ASSERT (SELECT issue IS NULL FROM identity.recon_runs WHERE shop_id=s);
END $$;
ROLLBACK;
