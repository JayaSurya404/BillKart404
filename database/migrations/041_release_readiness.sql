BEGIN;
SELECT pg_advisory_xact_lock(428101);

-- Closing intake must not leave public registration armed for a later reopening.
CREATE OR REPLACE FUNCTION identity.close_registration() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.mode<>'pilot' THEN NEW.public_registration:=false; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.close_registration() FROM PUBLIC;
CREATE OR REPLACE TRIGGER close_registration BEFORE INSERT OR UPDATE ON identity.pilot_policy
 FOR EACH ROW EXECUTE FUNCTION identity.close_registration();
UPDATE identity.pilot_policy SET public_registration=false WHERE mode<>'pilot' AND public_registration;

-- Require the current schema even if an older launch_ready() still returns true.
CREATE OR REPLACE FUNCTION identity.release_ready(managed boolean) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT managed IS NOT NULL AND identity.launch_ready(managed)
 AND NOT EXISTS(SELECT FROM identity.pilot_policy WHERE mode<>'pilot' AND public_registration)
 AND NOT EXISTS(
  SELECT FROM (VALUES
   ('shops','registration_guard','registration_guard',5,false),
   ('cash_orders','admission','pilot_intake',7,false),
   ('gateway_orders','admission','pilot_intake',7,false),
   ('campaigns','admission','pilot_intake',7,false),
   ('bills','admission','pilot_intake',7,true),
   ('bills','check_credit','check_bill_credit',7,true),
   ('shop_review','pause_pilot','pause_suspended',17,true),
   ('pilot_policy','close_registration','close_registration',23,false)
  ) AS needed(tbl,trigger_name,handler,flags,conditional)
  WHERE NOT EXISTS(
   SELECT FROM pg_trigger t WHERE t.tgrelid=to_regclass('identity.'||needed.tbl)
    AND t.tgname=needed.trigger_name AND t.tgenabled IN ('O','A')
    AND t.tgfoid=to_regprocedure('identity.'||needed.handler||'()')
    AND t.tgtype=needed.flags AND (t.tgqual IS NOT NULL)=needed.conditional
  )
 )
 AND NOT EXISTS(
  SELECT FROM (VALUES
   ('bk_identity','placement(uuid,uuid,text,uuid)'),
   ('bk_identity','my_privacy_page(integer)'),
   ('bk_identity','crm_v2(uuid,text,uuid,integer,integer,text)'),
   ('bk_identity','campaign_totals(uuid)'),
   ('bk_identity','operations(text,uuid,integer,text,integer)'),
   ('bk_identity','pilot_operations(text,uuid,integer,text,integer)'),
   ('bk_identity','sponsor_scope(uuid)'),
   ('bk_identity','pilot_monitor(integer,integer)'),
   ('bk_gateway','payout_sync(uuid,jsonb,text)'),
   ('bk_gateway','claim_upi_v2(uuid)'),
   ('bk_gateway','finish_upi_v2(uuid,uuid,text,text,bigint,text,uuid)'),
   ('bk_messaging','offer_confirm(uuid,text,bytea,bytea,timestamptz)')
  ) AS needed(app_role,signature)
  LEFT JOIN pg_roles r ON r.rolname=needed.app_role
  WHERE r.oid IS NULL OR r.rolsuper OR r.rolbypassrls
   OR has_function_privilege(r.oid,to_regprocedure('identity.'||needed.signature),'EXECUTE') IS NOT TRUE
   OR EXISTS(SELECT FROM (VALUES ('identity.pilot_policy'),('identity.pilot_shops'),
      ('identity.launch_invites')) AS protected(tbl)
     WHERE has_table_privilege(r.oid,protected.tbl,'DELETE,TRUNCATE')
       OR has_any_column_privilege(r.oid,protected.tbl,'INSERT,UPDATE'))
 )
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid='identity.subscriptions'::regclass
   AND attname='recheck' AND NOT attisdropped AND attnotnull)
$$;
REVOKE ALL ON FUNCTION identity.release_ready(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.release_ready(boolean) TO bk_identity;
COMMIT;
