-- Local PostgreSQL only. Roll back all fixture and cleanup writes.
BEGIN;
DO $$
DECLARE s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
BEGIN
 INSERT INTO identity.shops VALUES(s,'Disposable privacy fixture');
 INSERT INTO identity.customers(id,shop_id,subject,until_at) VALUES(c,s,u,now()-interval '1 minute');
 INSERT INTO identity.privacy_log(shop_id,subject,kind,stamp,profile)
 VALUES(s,u,'grievance',now()-interval '91 days',c),(s,u,'visit_saved',now()-interval '91 days',NULL),
 (s,u,'opt_out',now(),NULL);
 PERFORM set_config('billkart.user_id',u::text,true);
 IF jsonb_array_length(identity.my_privacy()->'profiles')<>0 THEN RAISE EXCEPTION 'Expired profile visible'; END IF;
 PERFORM identity.purge_crm();
 IF EXISTS(SELECT FROM identity.customers WHERE shop_id=s)
 OR EXISTS(SELECT FROM identity.privacy_log WHERE shop_id=s AND (kind='visit_saved' OR profile IS NOT NULL))
 OR (SELECT count(*) FROM identity.privacy_log WHERE shop_id=s)<>2
 THEN RAISE EXCEPTION 'Unexpected retention outcome'; END IF;
END $$;
-- Distinct shops with identical display names and the same customer.
DO $$
DECLARE s uuid:=gen_random_uuid(); other_shop uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
 c uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); report jsonb; first_page jsonb; last_page jsonb;
BEGIN
 INSERT INTO identity.shops VALUES(s,'Same name'),(other_shop,'Same name');
 INSERT INTO identity.memberships(shop_id,user_id,role) VALUES(s,owner_id,'owner');
 INSERT INTO identity.memberships(shop_id,user_id,role) VALUES(s,u,'cashier');
 INSERT INTO identity.customers(id,shop_id,subject,until_at) VALUES(c,s,u,now()+interval '1 day');
 INSERT INTO identity.privacy_log(shop_id,subject,kind) VALUES(other_shop,u,'phone'),(s,gen_random_uuid(),'phone');
 PERFORM set_config('billkart.user_id',u::text,true);
 ASSERT identity.crm_v2(s,'list',NULL,0,0,'all') IS NULL;
 ASSERT identity.crm_v2(s,'export',NULL,0,0,'all') IS NULL;
 ASSERT identity.masked_report(c,2) IS NULL;
 report:=identity.masked_report(c,1);
 ASSERT jsonb_array_length(report->'history')=1 AND report#>>'{history,0,kind}'='access';
 ASSERT NOT (report->'profile' ?| ARRAY['id','phone','subject','shop_id']);
 INSERT INTO identity.privacy_log(shop_id,subject,kind,stamp)
 SELECT s,u,'opt_out',now() FROM generate_series(1,200);
 first_page:=identity.my_privacy_page(0);
 last_page:=identity.my_privacy_page(200);
 ASSERT (first_page->>'moreHistory')::boolean AND jsonb_array_length(first_page->'history')=200;
 ASSERT NOT (last_page->>'moreHistory')::boolean AND jsonb_array_length(last_page->'history')=2;
 ASSERT NOT EXISTS (SELECT FROM jsonb_array_elements(first_page->'history') a
 JOIN jsonb_array_elements(last_page->'history') b ON a->>'id'=b->>'id');
 INSERT INTO identity.privacy_log(shop_id,subject,kind,stamp)
 SELECT s,gen_random_uuid(),'grievance',now() FROM generate_series(1,101);
 PERFORM set_config('billkart.user_id',owner_id::text,true);
 ASSERT identity.masked_report(c,1) IS NULL;
 ASSERT identity.crm_v2(other_shop,'list',NULL,0,0,'all') IS NULL;
 ASSERT identity.crm_v2(s,'list',NULL,0,0,'invalid') IS NULL;
 first_page:=identity.crm_v2(s,'list',NULL,0,0,'all');
 last_page:=identity.crm_v2(s,'list',NULL,0,80,'all');
 ASSERT jsonb_array_length(first_page->'cases')=40 AND (first_page->>'caseCount')::int=101;
 ASSERT jsonb_array_length(last_page->'cases')=21 AND (last_page->>'matching')::int=0;
 ASSERT NOT EXISTS (SELECT FROM jsonb_array_elements(first_page->'cases') a
 JOIN jsonb_array_elements(last_page->'cases') b ON a->>'id'=b->>'id');
END $$;
ROLLBACK;
