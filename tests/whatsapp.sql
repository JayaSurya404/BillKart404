-- Local database invariants only. No provider interaction.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
 mode text;
 s uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid();
 qr uuid:=gen_random_uuid(); attempt_id uuid:=gen_random_uuid(); target uuid;
 proof bytea:=uuid_send(gen_random_uuid()); challenge bytea:=uuid_send(gen_random_uuid());
 who bytea:=uuid_send(gen_random_uuid()); dest bytea:=uuid_send(gen_random_uuid()); row_data record;
BEGIN
 INSERT INTO identity.shops(id,name) VALUES(s,'Test cafe');
 INSERT INTO identity.settings(shop_id,sealed,token_reset) VALUES(s,proof,'04:00');
 INSERT INTO identity.memberships(user_id,shop_id,role) VALUES(owner_id,s,'owner');
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,recovery)
 VALUES(s,qr,attempt_id,'[]','[]',12500,proof);
 SET LOCAL ROLE bk_messaging;
 ASSERT NOT identity.wa_request(s,'sender',qr,attempt_id,proof,challenge);
 RESET ROLE;
 UPDATE identity.cash_orders SET received_at=clock_timestamp(),received_by=owner_id,tender=12500,
  token=1,fulfilment='paid',business_day=current_date WHERE shop_id=s;
 FOREACH mode IN ARRAY ARRAY['external_card','external_upi','card','upi'] LOOP
  BEGIN
   UPDATE identity.cash_orders SET method=mode,tender=NULL,
    received_by=CASE WHEN mode LIKE 'external%' THEN owner_id END,
    gateway_state=CASE WHEN mode IN ('card','upi') THEN 'captured' END,
    gateway_payment=CASE WHEN mode IN ('card','upi') THEN gen_random_uuid()::text END WHERE shop_id=s;
   SET LOCAL ROLE bk_messaging;
   ASSERT identity.wa_request(s,'sender',qr,attempt_id,proof,challenge);
   ASSERT identity.wa_consent(s,'sender',who,dest,challenge,now());
   target:=identity.wa_claim(s,'sender');
   ASSERT EXISTS(SELECT FROM identity.wa_dispatch(s,'sender',target) WHERE kind='receipt');
   RAISE EXCEPTION SQLSTATE 'BK003';
  EXCEPTION WHEN SQLSTATE 'BK003' THEN NULL;
  END;
 END LOOP;
 SET LOCAL ROLE bk_messaging;
 ASSERT NOT identity.wa_request(outsider,'sender',qr,attempt_id,proof,challenge);
 ASSERT NOT identity.wa_request(s,'sender',qr,attempt_id,who,challenge);
 ASSERT identity.wa_request(s,'sender',qr,attempt_id,proof,who);
 ASSERT (identity.wa_status(s,'sender',qr,attempt_id,proof,true)->>'stopped')::boolean;
 ASSERT NOT identity.wa_consent(s,'sender',who,dest,who,now());
 ASSERT identity.wa_request(s,'sender',qr,attempt_id,proof,challenge);
 ASSERT identity.wa_claim(s,'sender') IS NULL;
 ASSERT NOT identity.wa_consent(s,'other',who,dest,challenge,now());
 ASSERT NOT identity.wa_consent(outsider,'sender',who,dest,challenge,now());
 ASSERT NOT identity.wa_consent(s,'sender',who,dest,challenge,now()-interval '11 minutes');
 -- Even if the reply arrives later, a code issued in the STOP second is stale.
 RESET ROLE;
 UPDATE identity.wa_orders SET issued=date_trunc('second',now())-interval '2 seconds'
   +interval '100 milliseconds' WHERE shop=s;
 SET LOCAL ROLE bk_messaging;
 ASSERT identity.wa_consent(s,'sender',who,NULL,NULL,date_trunc('second',now())-interval '2 seconds');
 ASSERT NOT identity.wa_consent(s,'sender',who,dest,challenge,now());
 challenge:=uuid_send(gen_random_uuid());
 ASSERT identity.wa_request(s,'sender',qr,attempt_id,proof,challenge);
 ASSERT identity.wa_consent(s,'sender',who,dest,challenge,now());
 ASSERT NOT identity.wa_consent(s,'sender',who,dest,challenge,now());
 ASSERT NOT identity.wa_request(s,'sender',qr,attempt_id,proof,challenge);
 ASSERT identity.wa_claim(outsider,'sender') IS NULL;
 target:=identity.wa_claim(s,'sender');
 ASSERT target IS NOT NULL;
 ASSERT NOT EXISTS(SELECT FROM identity.wa_dispatch(outsider,'sender',target));
 SELECT * INTO row_data FROM identity.wa_dispatch(s,'sender',target);
 ASSERT row_data.kind='receipt' AND row_data.total=12500 AND row_data.destination=dest;
 PERFORM identity.wa_result(s,'sender',target,NULL,'waiting');
 ASSERT identity.wa_claim(s,'sender') IS NULL;
 RESET ROLE;
 UPDATE identity.wa_jobs SET due=now() WHERE id=target;
 SET LOCAL ROLE bk_messaging;
 ASSERT identity.wa_claim(s,'sender')=target;
 PERFORM identity.wa_result(s,'sender',target,NULL,'unknown');
 ASSERT identity.wa_claim(s,'sender') IS NULL;
 -- Exercise durable transitions only. The identifier is local to this rollback.
 PERFORM identity.wa_result(outsider,'sender',target,target::text,'delivered');
 PERFORM identity.wa_result(s,'other',target,target::text,'delivered');
 RESET ROLE;
 ASSERT (SELECT status='unknown' AND provider IS NULL FROM identity.wa_jobs WHERE id=target);
 SET LOCAL ROLE bk_messaging;
 PERFORM identity.wa_result(s,'sender',target,target::text,'sent');
 PERFORM identity.wa_result(s,'sender',NULL,target::text,'delivered');
 PERFORM identity.wa_result(s,'sender',NULL,target::text,'delivered');
 PERFORM identity.wa_result(s,'sender',target,target::text,'failed');
 PERFORM identity.wa_result(s,'sender',target,outsider::text,'read');
 RESET ROLE;
 ASSERT (SELECT status='delivered' AND provider=target::text FROM identity.wa_jobs WHERE id=target);
 SET LOCAL ROLE bk_messaging;
 PERFORM identity.wa_result(s,'sender',NULL,target::text,'read');
 PERFORM identity.wa_result(s,'sender',NULL,target::text,'sent');
 ASSERT identity.wa_claim(s,'sender') IS NULL;
 RESET ROLE;
 ASSERT (SELECT status='read' AND attempts=2 FROM identity.wa_jobs WHERE id=target);
 UPDATE identity.cash_orders SET fulfilment='ready' WHERE shop_id=s;
 SET LOCAL ROLE bk_messaging;
 target:=identity.wa_claim(s,'sender');
 ASSERT (SELECT kind FROM identity.wa_dispatch(s,'sender',target))='ready';
 -- Branch the disposable fixture to check retry exhaustion and abandoned claims.
 BEGIN
  FOR n IN 1..4 LOOP
   PERFORM identity.wa_result(s,'sender',target,NULL,'waiting');
   ASSERT identity.wa_claim(s,'sender') IS NULL;
   RESET ROLE;
   UPDATE identity.wa_jobs SET due=now() WHERE id=target;
   SET LOCAL ROLE bk_messaging;
   IF n<4 THEN ASSERT identity.wa_claim(s,'sender')=target; END IF;
  END LOOP;
  ASSERT identity.wa_claim(s,'sender') IS NULL;
  RESET ROLE;
  ASSERT (SELECT status='failed' AND attempts=4 FROM identity.wa_jobs WHERE id=target);
  RAISE EXCEPTION SQLSTATE 'BK001';
 EXCEPTION WHEN SQLSTATE 'BK001' THEN NULL;
 END;
 BEGIN
  RESET ROLE;
  UPDATE identity.wa_jobs SET changed=now()-interval '3 minutes' WHERE id=target;
  SET LOCAL ROLE bk_messaging;
  PERFORM identity.wa_cleanup();
  ASSERT identity.wa_claim(s,'sender') IS NULL;
  RESET ROLE;
  ASSERT (SELECT status='unknown' FROM identity.wa_jobs WHERE id=target);
  RAISE EXCEPTION SQLSTATE 'BK002';
 EXCEPTION WHEN SQLSTATE 'BK002' THEN NULL;
 END;
 ASSERT current_user='bk_messaging';
 ASSERT identity.wa_consent(s,'sender',who,NULL,NULL,now());
 ASSERT NOT EXISTS(SELECT FROM identity.wa_dispatch(s,'sender',target));
 ASSERT (identity.wa_status(s,'sender',qr,attempt_id,proof,false)->>'stopped')::boolean;
 ASSERT identity.wa_status(outsider,'sender',qr,attempt_id,proof,false) IS NULL;
 ASSERT NOT has_table_privilege(current_user,'identity.wa_orders','SELECT');
 RESET ROLE;
 ASSERT NOT EXISTS(SELECT FROM identity.wa_orders WHERE shop=s AND destination IS NOT NULL);
 SET LOCAL ROLE bk_identity;
 PERFORM set_config('billkart.user_id',owner_id::text,true);
 ASSERT jsonb_array_length(identity.wa_activity(s))=2;
 ASSERT identity.wa_activity(outsider) IS NULL;
 ASSERT NOT has_function_privilege(current_user,'identity.wa_claim(uuid,text)','EXECUTE');
END $$;
ROLLBACK;
