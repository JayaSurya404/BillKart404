\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
BEGIN
 ASSERT identity.release_ready(false) AND NOT identity.release_ready(true);
 ASSERT NOT identity.release_ready(NULL);
 ALTER TABLE identity.bills DISABLE TRIGGER check_credit;
 ASSERT NOT identity.release_ready(false);
 ALTER TABLE identity.bills ENABLE TRIGGER check_credit;
 ALTER TABLE identity.shop_review DISABLE TRIGGER pause_pilot;
 ASSERT NOT identity.release_ready(false);
 ALTER TABLE identity.shop_review ENABLE TRIGGER pause_pilot;
 REVOKE EXECUTE ON FUNCTION identity.pilot_monitor(int,int) FROM bk_identity;
 ASSERT NOT identity.release_ready(false);
 GRANT EXECUTE ON FUNCTION identity.pilot_monitor(int,int) TO bk_identity;
 GRANT UPDATE(public_registration) ON identity.pilot_policy TO bk_gateway;
 ASSERT NOT identity.release_ready(false);
 REVOKE UPDATE(public_registration) ON identity.pilot_policy FROM bk_gateway;
 ASSERT identity.release_ready(false);
 UPDATE identity.pilot_policy SET mode='closed';
 ASSERT identity.release_ready(true);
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
 UPDATE identity.pilot_policy SET mode='closed';
 ASSERT NOT (SELECT public_registration FROM identity.pilot_policy);
 UPDATE identity.pilot_policy SET mode='pilot';
 SET LOCAL ROLE bk_identity;
 ASSERT identity.release_ready(true);
 BEGIN
  PERFORM identity.save_shop(gen_random_uuid(),'Reopened','test',0);
  RAISE EXCEPTION 'Emergency closure retained public registration';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='Registration closed'; END;
 RESET ROLE;
 DELETE FROM identity.pilot_policy;
 ASSERT NOT identity.release_ready(true);
 ASSERT NOT identity.launch_ready(true);
END $$;
ROLLBACK;
