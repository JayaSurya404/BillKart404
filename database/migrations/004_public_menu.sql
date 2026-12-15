BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.public_menus (
 shop_id uuid PRIMARY KEY REFERENCES identity.shops(id),
 code uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 version bigint NOT NULL DEFAULT 1,
 hours jsonb NOT NULL
);
ALTER TABLE identity.public_menus ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS manage_links ON identity.public_menus;
CREATE POLICY manage_links ON identity.public_menus FOR ALL TO bk_identity USING
 (EXISTS (SELECT FROM identity.memberships m WHERE m.shop_id=public_menus.shop_id AND m.role='owner'));
GRANT SELECT, INSERT(shop_id,hours), UPDATE(hours), DELETE ON identity.public_menus TO bk_identity;

CREATE OR REPLACE FUNCTION identity.bump_menu() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE identity.public_menus SET version=version+1 WHERE shop_id=NEW.shop_id;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER category_version AFTER INSERT OR UPDATE ON identity.categories
 FOR EACH ROW EXECUTE FUNCTION identity.bump_menu();
CREATE OR REPLACE TRIGGER product_version AFTER INSERT OR UPDATE ON identity.products
 FOR EACH ROW EXECUTE FUNCTION identity.bump_menu();

-- Expose only the presentation fields for one enabled link.
CREATE OR REPLACE FUNCTION identity.menu_head(link uuid)
RETURNS TABLE(version bigint, title text, hours jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT m.version,s.name,m.hours FROM identity.public_menus m
 JOIN identity.shops s ON s.id=m.shop_id WHERE m.code=link
$$;
CREATE OR REPLACE FUNCTION identity.menu_rows(link uuid, expected bigint)
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT COALESCE((SELECT json_agg(json_build_object(
   'category',c.name,'name',p.name,'tamil',p.tamil,'price',p.price_paise,'available',p.available)
   ORDER BY lower(c.name),lower(p.name))
 FROM identity.categories c JOIN identity.products p ON p.shop_id=c.shop_id AND p.category_id=c.id
 WHERE c.shop_id=m.shop_id AND c.active AND p.active),'[]'::json)
 FROM identity.public_menus m WHERE m.code=link AND m.version=expected
$$;
REVOKE ALL ON FUNCTION identity.bump_menu(),identity.menu_head(uuid),identity.menu_rows(uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.menu_head(uuid),identity.menu_rows(uuid,bigint) TO bk_identity;
CREATE OR REPLACE FUNCTION identity.sharing_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.events(actor,shop_id,action)
 VALUES(current_setting('billkart.user_id')::uuid,COALESCE(NEW.shop_id,OLD.shop_id),'sharing:'||TG_OP);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION identity.sharing_event() FROM PUBLIC;
CREATE OR REPLACE TRIGGER sharing_event AFTER INSERT OR DELETE ON identity.public_menus
 FOR EACH ROW EXECUTE FUNCTION identity.sharing_event();
COMMIT;
