-- Local Compose only. All test identities and plan changes roll back.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
 actor_id uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); plan_id uuid;
 body jsonb:='{"name":"Regression trial","paise":0,"trial":1,"grace":0,"credits":4,"profiles":false,"exports":true}';
 result jsonb; r identity.subscriptions; p identity.plans;
BEGIN
 INSERT INTO identity.administrators VALUES(actor_id);
 INSERT INTO identity.shops(id,name) VALUES(s,'Subscription regression');
 INSERT INTO identity.memberships(user_id,shop_id,role) VALUES(actor_id,s,'owner');
 PERFORM set_config('billkart.user_id',actor_id::text,true);
 SET LOCAL ROLE bk_identity;
 ASSERT identity.plan_admin('publish',body) IS NULL;
 PERFORM set_config('billkart.aal','aal2',true);
 result:=identity.plan_admin('publish',body);
 SELECT (q->>'id')::uuid INTO plan_id FROM jsonb_array_elements(result->'plans') q WHERE q->>'name'='Regression trial';
 ASSERT plan_id IS NOT NULL;
 result:=identity.subscription(s,'trial',plan_id);
 ASSERT result->>'access'='trial' AND result->>'credits'='4';
 ASSERT NOT (identity.crm(s,'list',NULL,0)->>'canProfiles')::boolean;
 ASSERT identity.crm(s,'export',NULL,0) IS NOT NULL;
 ASSERT identity.plan_admin('retire',jsonb_build_object('id',plan_id)) IS NOT NULL;
 ASSERT identity.subscription(s,'list',NULL)->>'access'='trial';
 RESET ROLE;
 SELECT * INTO r FROM identity.subscriptions WHERE shop=s;
 SELECT * INTO p FROM identity.plans WHERE id=plan_id;
 INSERT INTO identity.credit_entries SELECT * FROM identity.credit_entries WHERE shop=s ON CONFLICT(source) DO NOTHING;
 ASSERT (SELECT count(*) FROM identity.credit_entries WHERE shop=s)=1;
 -- A grant for the following period must not inflate today's available balance.
 INSERT INTO identity.credit_entries(shop,subscription,source,period_start,period_end,units)
 VALUES(s,r.id,'next:'||r.id,r.until_at,r.until_at+interval '1 day',4);
 ASSERT identity.subscription(s,'list',NULL)->>'credits'='4';
 BEGIN
  INSERT INTO identity.credit_entries(shop,subscription,source,period_start,period_end,units)
   SELECT shop,subscription,'duplicate:'||source,period_start,period_end,units FROM identity.credit_entries WHERE shop=s;
  RAISE EXCEPTION 'Duplicate period accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 ASSERT identity.access_phase(r,p,r.until_at)='starter';
 -- Exercise the time policy in memory without writing payment state or provider events.
 r.phase:='pending';
 p.grace:=2;
 ASSERT identity.access_phase(r,p,r.until_at)='grace';
 ASSERT identity.access_phase(r,p,r.until_at+interval '48 hours')='starter';
 UPDATE identity.subscriptions SET until_at=now()-interval '1 second' WHERE shop=s;
 SET LOCAL ROLE bk_identity;
 ASSERT identity.crm(s,'export',NULL,0) IS NULL;
 ASSERT identity.subscription(s,'list',NULL)->>'credits'='0';
 ASSERT identity.subscription(s,'trial',plan_id)->>'conflict'='true';
 ASSERT NOT has_function_privilege(current_user,'identity.subscription_result(uuid,text,text,jsonb)','EXECUTE');
 ASSERT NOT has_table_privilege(current_user,'identity.credit_entries','SELECT');
END $$;
ROLLBACK;
