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
ROLLBACK;
