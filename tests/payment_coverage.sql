BEGIN;
DO $$
DECLARE s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 ref text; qr uuid:=gen_random_uuid(); ticket uuid:=gen_random_uuid(); result jsonb;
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
END $$;
ROLLBACK;
