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
 ASSERT identity.operations('audit',s,NULL,'',0) IS NULL;
 ASSERT identity.operations('suspend',s,0,'',0) IS NULL;
 ASSERT identity.operations('list',NULL,NULL,'',0) IS NULL;
 PERFORM set_config('billkart.user_id',a::text,true),set_config('billkart.aal','aal1',true);
 ASSERT identity.operations('list',NULL,NULL,'',0) IS NULL;
 ASSERT identity.operations('audit',s,NULL,'',0) IS NULL;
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
 -- Review events and CRM events are scoped to one shop even on page two.
 INSERT INTO identity.events(actor,shop_id,action)
 SELECT m,s,'crm.review:'||k::text FROM generate_series(1,20);
 INSERT INTO identity.events(actor,shop_id,action) VALUES(m,gen_random_uuid(),'crm.export');
 SET LOCAL ROLE bk_identity;
 r:=identity.operations('audit',s,NULL,'',0);
 ASSERT jsonb_array_length(r->'entries')=20 AND (r->>'more')::boolean;
 ASSERT strpos(r::text,k::text)=0 AND strpos(r::text,'crm.export')=0;
 r:=identity.operations('audit',s,NULL,'',20);
 ASSERT jsonb_array_length(r->'entries')=5 AND NOT (r->>'more')::boolean;
 ASSERT strpos(r::text,k::text)=0 AND strpos(r::text,'crm.export')=0;
 PERFORM set_config('billkart.directory_filter','support',true);
 ASSERT identity.pilot_operations('list',NULL,NULL,upper(s::text),0)#>>'{rows,0,id}'=s::text;
 PERFORM set_config('billkart.directory_filter','finance',true);
 ASSERT identity.pilot_operations('list',NULL,NULL,s::text,0)#>>'{rows,0,finance}'='true';
 PERFORM set_config('billkart.directory_filter','unreviewed',true);
 r:=identity.pilot_operations('list',NULL,NULL,s::text,0);
 ASSERT r->'rows'='[]'::jsonb;
 ASSERT (r#>>'{summary,shops}')::int=(r#>>'{summary,approved}')::int+(r#>>'{summary,suspended}')::int+(r#>>'{summary,unreviewed}')::int;
 PERFORM set_config('billkart.directory_filter','subscriptions',true);
 ASSERT identity.pilot_operations('list',NULL,NULL,s::text,0)->'rows'='[]'::jsonb;
 PERFORM set_config('billkart.directory_filter','all',true);
 RESET ROLE;
 ASSERT (SELECT count(*) FROM identity.plan_audit WHERE actor=a AND action='operations.audit:'||s::text)=2;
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
 r:=identity.pilot_operations('export',NULL,NULL,'',0);
 ASSERT r->'rows'='[]'::jsonb AND NOT r ? 'entries' AND strpos(r::text,s::text)=0;
 ASSERT identity.operations('approve',s,4,s::text,0)#>>'{rows,0,state}'='approved';
 RESET ROLE;
 ASSERT (r#>>'{summary,trials}')::int=(SELECT count(*) FROM identity.subscriptions WHERE trial AND NOT closed AND NOT cancelling AND until_at>statement_timestamp());
 DELETE FROM identity.report_access WHERE actor=a;
 ASSERT identity.operations('export',NULL,NULL,'',0) IS NULL;
 DELETE FROM identity.administrators WHERE user_id=a;
 ASSERT identity.operations('audit',s,NULL,'',0) IS NULL;
 INSERT INTO identity.bills(shop_id,number,request,digest,issued,payment,total,tax,sealed)
 VALUES(s,'A1',gen_random_uuid(),'test',now(),'cash',100,0,'test');
 ASSERT EXISTS(SELECT FROM identity.plan_audit WHERE actor=a AND action='operations.suspend:'||s::text);
 ASSERT EXISTS(SELECT FROM identity.plan_audit WHERE actor=a AND action='operations.export:platform');
END $$;
ROLLBACK;
