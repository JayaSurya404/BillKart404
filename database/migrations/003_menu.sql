BEGIN;
SELECT pg_advisory_xact_lock(428101);

CREATE TABLE IF NOT EXISTS identity.categories (
 shop_id uuid NOT NULL REFERENCES identity.shops(id),
 id uuid NOT NULL,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 60),
 active boolean NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(shop_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS category_names ON identity.categories(shop_id,lower(trim(name)));

CREATE TABLE IF NOT EXISTS identity.products (
 shop_id uuid NOT NULL,
 id uuid NOT NULL,
 category_id uuid NOT NULL,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 tamil text NOT NULL CHECK(length(tamil)<=120),
 price_paise integer NOT NULL CHECK(price_paise BETWEEN 1 AND 99999999),
 available boolean NOT NULL,
 active boolean NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(shop_id,id),
 FOREIGN KEY(shop_id,category_id) REFERENCES identity.categories(shop_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS product_names ON identity.products(shop_id,category_id,lower(trim(name)));

CREATE OR REPLACE FUNCTION identity.menu_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.events(actor,shop_id,action)
 VALUES(current_setting('billkart.user_id')::uuid,NEW.shop_id,
        TG_TABLE_NAME||':'||TG_OP||':'||NEW.id||':'||NEW.revision);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.menu_event() FROM PUBLIC;

ALTER TABLE identity.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.products ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS manage_categories ON identity.categories;
CREATE POLICY manage_categories ON identity.categories FOR ALL TO bk_identity USING
 (EXISTS (SELECT FROM identity.memberships m WHERE m.shop_id=categories.shop_id AND m.role='owner'));
DROP POLICY IF EXISTS manage_products ON identity.products;
CREATE POLICY manage_products ON identity.products FOR ALL TO bk_identity USING
 (EXISTS (SELECT FROM identity.memberships m WHERE m.shop_id=products.shop_id AND m.role='owner'));

GRANT SELECT,INSERT ON identity.categories,identity.products TO bk_identity;
GRANT UPDATE(name,active,revision) ON identity.categories TO bk_identity;
GRANT UPDATE(name,tamil,category_id,price_paise,available,active,revision) ON identity.products TO bk_identity;
CREATE OR REPLACE TRIGGER category_event AFTER INSERT OR UPDATE ON identity.categories
 FOR EACH ROW EXECUTE FUNCTION identity.menu_event();
CREATE OR REPLACE TRIGGER product_event AFTER INSERT OR UPDATE ON identity.products
 FOR EACH ROW EXECUTE FUNCTION identity.menu_event();
COMMIT;
