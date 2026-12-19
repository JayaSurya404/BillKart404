\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE s uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
 r jsonb; k uuid:=gen_random_uuid(); before_count bigint;
BEGIN
 SELECT count(*) INTO before_count FROM identity.shops;
 INSERT INTO identity.shops VALUES(s,'Madurai Malli Tiffin House');
 INSERT INTO identity.memberships VALUES(s,m,'owner');
 INSERT INTO identity.administrators VALUES(a);
 INSERT INTO identity.events(actor,shop_id,action) VALUES(m,s,'crm.list');
 INSERT INTO identity.campaigns(id,shop,creator,template,scheduled,cap) VALUES(k,s,m,'coffee',now()+interval '1 day',10);
 SET LOCAL ROLE bk_identity;
 PERFORM set_config('billkart.user_id',m::text,true),set_config('billkart.aal','aal2',true);
 ASSERT identity.operations('suspend',s,0,'',0) IS NULL;
 ASSERT identity.operations('list',NULL,NULL,'',0) IS NULL;
 PERFORM set_config('billkart.user_id',a::text,true),set_config('billkart.aal','aal1',true);
 ASSERT identity.operations('list',NULL,NULL,'',0) IS NULL;
 PERFORM set_config('billkart.aal','aal2',true);
 ASSERT identity.operations('export',NULL,NULL,'',0) IS NULL;
 r:=identity.operations('approve',s,0,s::text,0);
 ASSERT (r#>>'{summary,shops}')::bigint=before_count+1;
 ASSERT r#>>'{rows,0,state}'='approved';
 ASSERT r#>>'{rows,0,activity,0,action}'='crm.list';
 ASSERT identity.operations('suspend',s,0,'',0)->>'conflict'='true';
 ASSERT identity.operations('open',s,1,s::text,0)#>>'{rows,0,support}'='true';
 ASSERT identity.operations('investigate',s,2,s::text,0)#>>'{rows,0,finance}'='true';
 ASSERT identity.operations('suspend',s,3,s::text,0)#>>'{rows,0,state}'='suspended';
 RESET ROLE;
 ASSERT EXISTS(SELECT FROM identity.campaigns WHERE id=k AND status='stopped');
 BEGIN
  INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
  VALUES(s,gen_random_uuid(),gen_random_uuid(),'{}','[]',12000);
  RAISE EXCEPTION 'accepted order';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='Shop suspended'; END;
 BEGIN
  INSERT INTO identity.bills(shop_id,number,request,digest,issued,payment,total,tax,sealed)
  VALUES(s,'A1',gen_random_uuid(),'test',now(),'cash',100,0,'test');
  RAISE EXCEPTION 'accepted bill';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='Shop suspended'; END;
 BEGIN
  INSERT INTO identity.campaigns(id,shop,creator,template,scheduled,cap)
  VALUES(gen_random_uuid(),s,m,'coffee',now()+interval '1 day',10);
  RAISE EXCEPTION 'accepted promotion';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='Shop suspended'; END;
 INSERT INTO identity.report_access VALUES(a);
 SET LOCAL ROLE bk_identity;
 ASSERT identity.operations('export',NULL,NULL,'',0)->'rows'='[]'::jsonb;
 ASSERT identity.operations('approve',s,4,s::text,0)#>>'{rows,0,state}'='approved';
 RESET ROLE;
 INSERT INTO identity.bills(shop_id,number,request,digest,issued,payment,total,tax,sealed)
 VALUES(s,'A1',gen_random_uuid(),'test',now(),'cash',100,0,'test');
 ASSERT EXISTS(SELECT FROM identity.plan_audit WHERE actor=a AND action='operations.suspend:'||s::text);
 ASSERT EXISTS(SELECT FROM identity.plan_audit WHERE actor=a AND action='operations.export:platform');
END $$;
ROLLBACK;
