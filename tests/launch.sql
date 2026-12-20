\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
BEGIN
 ASSERT identity.launch_ready(false) AND NOT identity.launch_ready(true);
 UPDATE identity.pilot_policy SET mode='closed';
 ASSERT identity.launch_ready(true);
 INSERT INTO identity.launch_invites VALUES(a,now()+interval '1 hour'),(b,now()-interval '1 hour');
 SET LOCAL ROLE bk_identity;
 PERFORM set_config('billkart.user_id',a::text,true);
 BEGIN
  PERFORM identity.save_shop(s,'Madurai Meals','test',0);
  RAISE EXCEPTION 'Closed registration allowed';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='Registration closed'; END;
 BEGIN
  UPDATE identity.launch_invites SET expires=now();
  RAISE EXCEPTION 'Runtime modified invitations';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 UPDATE identity.pilot_policy SET mode='pilot';
 SET LOCAL ROLE bk_identity;
 PERFORM set_config('billkart.user_id',b::text,true);
 BEGIN
  PERFORM identity.save_shop(s,'Madurai Meals','test',0);
  RAISE EXCEPTION 'Expired or foreign invitation accepted';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='Registration closed'; END;
 PERFORM set_config('billkart.user_id',a::text,true);
 ASSERT identity.save_shop(s,'Madurai Meals','test',0);
 ASSERT identity.save_shop(s,'Madurai Meals South','test',1);
 BEGIN
  PERFORM identity.save_shop(gen_random_uuid(),'Extra','test',0);
  RAISE EXCEPTION 'Reused invitation';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='Registration closed'; END;
 RESET ROLE;
 UPDATE identity.pilot_policy SET public_registration=true;
 ASSERT identity.save_shop(gen_random_uuid(),'Salem Coffee','test',0);
 DELETE FROM identity.pilot_policy;
 ASSERT NOT identity.launch_ready(true);
END $$;
ROLLBACK;
