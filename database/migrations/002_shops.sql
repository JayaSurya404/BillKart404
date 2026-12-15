BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.settings (
 shop_id uuid PRIMARY KEY REFERENCES identity.shops(id), revision integer NOT NULL DEFAULT 1,
 sealed bytea NOT NULL, verification text NOT NULL DEFAULT 'not_started'
 CHECK (verification IN ('not_started','pending','verified','rejected'))
);
CREATE TABLE IF NOT EXISTS identity.invitations (
 digest bytea PRIMARY KEY, shop_id uuid NOT NULL REFERENCES identity.shops(id),
 role text NOT NULL CHECK (role IN ('manager','cashier','kitchen','accountant')),
 expires timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE TABLE IF NOT EXISTS identity.events (
 actor uuid NOT NULL, shop_id uuid NOT NULL, action text NOT NULL, recorded timestamptz DEFAULT now()
);
REVOKE ALL ON identity.settings,identity.invitations,identity.events FROM PUBLIC,bk_identity;
ALTER TABLE identity.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS owner_settings ON identity.settings;
CREATE POLICY owner_settings ON identity.settings FOR SELECT TO bk_identity USING
 (EXISTS (SELECT FROM identity.memberships WHERE shop_id=settings.shop_id AND role='owner'));
GRANT SELECT ON identity.settings TO bk_identity;

CREATE OR REPLACE FUNCTION identity.save_shop(s uuid, title text, payload bytea, expected integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid := current_setting('billkart.user_id')::uuid;
BEGIN
 IF expected=0 THEN
  INSERT INTO identity.shops(id,name) VALUES(s,title) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO identity.memberships VALUES(s,u,'owner');
  INSERT INTO identity.settings(shop_id,sealed) VALUES(s,payload);
 ELSE
  PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE identity.settings SET sealed=payload,revision=revision+1 WHERE shop_id=s AND revision=expected;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE identity.shops SET name=title WHERE id=s;
 END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'save');
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.invite(s uuid, job text, hash bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid := current_setting('billkart.user_id')::uuid;
BEGIN
 PERFORM FROM identity.memberships WHERE user_id=u AND shop_id=s AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO identity.invitations(digest,shop_id,role) VALUES(hash,s,job);
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'invite:'||job);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.join_shop(hash bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid := current_setting('billkart.user_id')::uuid;
        ticket identity.invitations;
BEGIN
 SELECT * INTO ticket FROM identity.invitations WHERE digest=hash AND expires>now() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO identity.memberships VALUES(ticket.shop_id,u,ticket.role) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM identity.invitations WHERE digest=hash;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,ticket.shop_id,'join:'||ticket.role);
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION identity.save_shop(uuid,text,bytea,integer),identity.invite(uuid,text,bytea),identity.join_shop(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.save_shop(uuid,text,bytea,integer),identity.invite(uuid,text,bytea),identity.join_shop(bytea) TO bk_identity;
COMMIT;
