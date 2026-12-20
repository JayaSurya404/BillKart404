\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $$
DECLARE s uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
 m uuid:=gen_random_uuid(); r jsonb; ref text; extra uuid;
BEGIN
 INSERT INTO identity.shops VALUES(s,'Madurai Pilot Tiffin'),(other,'Salem Meals');
 INSERT INTO identity.settings(shop_id,sealed,token_reset) VALUES(s,'test','00:00');
 INSERT INTO identity.memberships VALUES(s,m,'owner'),(other,m,'owner');
 INSERT INTO identity.administrators VALUES(a);
 DELETE FROM identity.pilot_policy;
 BEGIN
  INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
   VALUES(s,gen_random_uuid(),gen_random_uuid(),'[]','[]',8500);
  RAISE EXCEPTION 'No policy admitted sales';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='New sales unavailable'; END;
 INSERT INTO identity.pilot_policy(mode) VALUES('pilot');
 SET LOCAL ROLE bk_identity;
 PERFORM set_config('billkart.user_id',m::text,true),set_config('billkart.aal','aal2',true);
 ASSERT identity.pilot_operations('pilot_activate',s,0,'',0) IS NULL;
 BEGIN
  UPDATE identity.pilot_policy SET mode='local';
  RAISE EXCEPTION 'Runtime changed policy';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('billkart.user_id',a::text,true),set_config('billkart.aal','aal1',true);
 ASSERT identity.pilot_operations('pilot_activate',s,0,'',0) IS NULL;
 PERFORM set_config('billkart.aal','aal2',true);
 ASSERT identity.pilot_operations('pilot_activate',s,0,'',0) ? 'conflict';
 ASSERT identity.pilot_operations('approve',s,0,s::text,0)#>>'{rows,0,state}'='approved';
 ASSERT identity.pilot_operations('approve',other,0,other::text,0)#>>'{rows,0,state}'='approved';
 r:=identity.pilot_operations('pilot_activate',s,1,s::text,0);
 ASSERT r#>>'{rows,0,pilot,active}'='true' AND r->>'pilot_mode'='pilot';
 ASSERT identity.pilot_operations('pilot_pause',s,1,'',0) ? 'conflict';
 RESET ROLE;
 BEGIN
  INSERT INTO identity.campaigns(id,shop,creator,template,scheduled,cap)
   VALUES(gen_random_uuid(),s,m,'coffee',now()+interval '1 day',10);
  RAISE EXCEPTION 'Pilot marketing accepted';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='New sales unavailable'; END;
 UPDATE identity.pilot_policy SET mode='closed';
 BEGIN
  INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
   VALUES(s,gen_random_uuid(),gen_random_uuid(),'[]','[]',8500);
  RAISE EXCEPTION 'Closed intake admitted sale';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='New sales unavailable'; END;
 UPDATE identity.pilot_policy SET mode='pilot';
 BEGIN
  INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
   VALUES(other,gen_random_uuid(),gen_random_uuid(),'[]','[]',8500);
  RAISE EXCEPTION 'Approved nonparticipant sold';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='New sales unavailable'; END;
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,source,created_by)
  VALUES(s,gen_random_uuid(),gen_random_uuid(),'[]','[]',8500,'staff',m) RETURNING reference INTO ref;
 PERFORM set_config('billkart.user_id',m::text,true);
 ASSERT identity.cash_counter(s,ref,10000)->>'status'='paid';
 PERFORM set_config('billkart.user_id',a::text,true);
 r:=identity.pilot_operations('pilot_pause',s,2,s::text,0);
 ASSERT r#>>'{rows,0,pilot,active}'='false' AND r#>>'{rows,0,pilot,gross}'='8500'
  AND r#>>'{rows,0,pilot,paid}'='1' AND r#>>'{rows,0,pilot,gateway}'='0';
 BEGIN
  INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
   VALUES(s,gen_random_uuid(),gen_random_uuid(),'[]','[]',8500);
  RAISE EXCEPTION 'Paused shop sold';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='New sales unavailable'; END;
 PERFORM set_config('billkart.user_id',m::text,true);
 ASSERT identity.reserve_refund(s,ref,gen_random_uuid(),1500,8500,'return','cash')='processed';
 PERFORM set_config('billkart.user_id',a::text,true);
 ASSERT identity.pilot_operations('list',NULL,NULL,s::text,0)#>>'{rows,0,pilot,refunded}'='1500';
 BEGIN
  INSERT INTO identity.gateway_orders(shop_id,reference) VALUES(s,ref);
  RAISE EXCEPTION 'Paused gateway accepted';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='New sales unavailable'; END;
 BEGIN
  INSERT INTO identity.bills(shop_id,number,request,digest,issued,payment,total,tax,sealed)
   VALUES(s,'P1',gen_random_uuid(),'test',now(),'cash',100,0,'test');
  RAISE EXCEPTION 'Paused bill accepted';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='New sales unavailable'; END;
 ASSERT identity.pilot_operations('pilot_activate',s,3,s::text,0)#>>'{rows,0,pilot,gross}'='8500';
 PERFORM identity.pilot_operations('suspend',s,4,'',0);
 ASSERT identity.pilot_operations('approve',s,5,s::text,0)#>>'{rows,0,pilot,active}'='false';
 ASSERT EXISTS(SELECT FROM identity.plan_audit WHERE actor=a AND action='operations.pilot_activate:'||s::text);
 UPDATE identity.pilot_policy SET public_registration=true;
 FOR i IN 1..5 LOOP
  extra:=gen_random_uuid();
  INSERT INTO identity.shops VALUES(extra,'Pilot capacity test');
  INSERT INTO identity.memberships VALUES(extra,m,'owner');
  PERFORM identity.pilot_operations('approve',extra,0,'',0);
  ASSERT identity.pilot_operations('pilot_activate',extra,1,'',0)->>'pilot_count'=i::text;
 END LOOP;
 ASSERT identity.pilot_operations('pilot_activate',s,6,'',0) ? 'conflict';
 UPDATE identity.pilot_policy SET capacity=25;
 ASSERT identity.pilot_operations('pilot_activate',s,6,'',0)->>'pilot_count'='6';
 ASSERT identity.launch_ready(true);
 UPDATE identity.pilot_policy SET capacity=5;
 ASSERT NOT identity.launch_ready(true);
END $$;
ROLLBACK;
