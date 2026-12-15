-- Local Compose database only. Run with psql as the bootstrap role.
\set ON_ERROR_STOP on
BEGIN;
SELECT pg_advisory_xact_lock(428101);
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='bk_identity') THEN
    CREATE ROLE bk_identity LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE bk_identity PASSWORD :'runtime_password';
CREATE SCHEMA IF NOT EXISTS identity;
REVOKE ALL ON SCHEMA identity FROM PUBLIC;
CREATE TABLE IF NOT EXISTS identity.shops (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (length(trim(name)) > 0)
);
CREATE TABLE IF NOT EXISTS identity.memberships (
 shop_id uuid REFERENCES identity.shops(id) NOT NULL,
 user_id uuid NOT NULL,
 role text NOT NULL CHECK (role IN ('owner','manager','cashier','kitchen','accountant')),
 PRIMARY KEY(user_id,shop_id)
);
CREATE TABLE IF NOT EXISTS identity.administrators (user_id uuid PRIMARY KEY);
ALTER TABLE identity.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.administrators ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_memberships ON identity.memberships;
CREATE POLICY own_memberships ON identity.memberships FOR SELECT TO bk_identity
 USING (user_id = nullif(current_setting('billkart.user_id',true),'')::uuid);
DROP POLICY IF EXISTS member_shops ON identity.shops;
CREATE POLICY member_shops ON identity.shops FOR SELECT TO bk_identity
 USING (EXISTS (SELECT FROM identity.memberships m WHERE m.shop_id = shops.id));
DROP POLICY IF EXISTS own_admin ON identity.administrators;
CREATE POLICY own_admin ON identity.administrators FOR SELECT TO bk_identity
 USING (user_id = nullif(current_setting('billkart.user_id',true),'')::uuid);
GRANT USAGE ON SCHEMA identity TO bk_identity;
GRANT SELECT ON identity.shops,identity.memberships,identity.administrators TO bk_identity;
COMMIT;
