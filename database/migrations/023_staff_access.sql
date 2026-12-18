BEGIN;
SELECT pg_advisory_xact_lock(428101);

-- The public handle identifies one grant, never the login or invitation secret.
ALTER TABLE identity.memberships
 ADD COLUMN IF NOT EXISTS access_id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS staff_hint text;
ALTER TABLE identity.invitations
 ADD COLUMN IF NOT EXISTS access_id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS staff_hint text,
 ADD COLUMN IF NOT EXISTS issued timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE UNIQUE INDEX IF NOT EXISTS member_access_id ON identity.memberships(access_id);
CREATE UNIQUE INDEX IF NOT EXISTS invite_access_id ON identity.invitations(access_id);
CREATE INDEX IF NOT EXISTS staff_by_shop ON identity.memberships(shop_id,access_id);
CREATE INDEX IF NOT EXISTS invites_by_shop ON identity.invitations(shop_id,expires);

-- Retain a shop-specific cutoff even when the same person joins again.
CREATE TABLE IF NOT EXISTS identity.staff_cutoffs(
 shop_id uuid NOT NULL REFERENCES identity.shops(id), user_id uuid NOT NULL,
 revoked timestamptz NOT NULL, PRIMARY KEY(shop_id,user_id)
);
ALTER TABLE identity.staff_cutoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.staff_cutoffs FROM PUBLIC,bk_identity;

CREATE OR REPLACE FUNCTION identity.staff_invite(s uuid,job text,hash bytea,hint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT identity.invite(s,job,hash) THEN RETURN false; END IF;
 UPDATE identity.invitations SET staff_hint=left(hint,12) WHERE digest=hash;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.join_shop(hash bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; ticket identity.invitations;
BEGIN
 SELECT * INTO ticket FROM identity.invitations WHERE digest=hash FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ticket.shop_id::text||u::text,23));
 IF ticket.expires<=clock_timestamp() OR EXISTS(
   SELECT FROM identity.staff_cutoffs WHERE shop_id=ticket.shop_id AND user_id=u AND revoked>=ticket.issued
 ) THEN RETURN false; END IF;
 INSERT INTO identity.memberships(shop_id,user_id,role,staff_hint)
 VALUES(ticket.shop_id,u,ticket.role,ticket.staff_hint) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM identity.invitations WHERE digest=hash;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,ticket.shop_id,'join:'||ticket.role);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.staff_list(s uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor_id uuid:=current_setting('billkart.user_id')::uuid;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=actor_id AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(actor_id,s,'staff.list');
 RETURN (SELECT coalesce(jsonb_agg(r ORDER BY pending,role,id),'[]') FROM (
   SELECT access_id id,staff_hint hint,role,false pending,NULL::timestamptz expires
   FROM identity.memberships WHERE shop_id=s AND role<>'owner'
   UNION ALL
   SELECT access_id,staff_hint,role,true,expires FROM identity.invitations
   WHERE shop_id=s AND expires>clock_timestamp()
 ) r);
END $$;

CREATE OR REPLACE FUNCTION identity.staff_remove(s uuid,grant_id uuid,pending boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor_id uuid:=current_setting('billkart.user_id')::uuid; subject uuid; job text;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=actor_id AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF pending THEN
  DELETE FROM identity.invitations WHERE shop_id=s AND access_id=grant_id
   AND expires>clock_timestamp() RETURNING role INTO job;
 ELSE
  SELECT user_id INTO subject FROM identity.memberships
   WHERE shop_id=s AND access_id=grant_id AND role<>'owner' AND user_id<>actor_id;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(s::text||subject::text,23));
  DELETE FROM identity.memberships WHERE shop_id=s AND user_id=subject
   AND access_id=grant_id AND role<>'owner' RETURNING role INTO job;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO identity.staff_cutoffs VALUES(s,subject,clock_timestamp())
   ON CONFLICT(shop_id,user_id) DO UPDATE SET revoked=excluded.revoked;
 END IF;
 IF job IS NULL THEN RETURN false; END IF;
 INSERT INTO identity.events(actor,shop_id,action)
 VALUES(actor_id,s,(CASE WHEN pending THEN 'staff.cancel:' ELSE 'staff.revoke:' END)||job||':'||grant_id);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION identity.staff_invite(uuid,text,bytea,text),identity.staff_list(uuid),
 identity.staff_remove(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.staff_invite(uuid,text,bytea,text),identity.staff_list(uuid),
 identity.staff_remove(uuid,uuid,boolean) TO bk_identity;
COMMIT;
