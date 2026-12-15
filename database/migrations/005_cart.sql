BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE OR REPLACE FUNCTION identity.menu_items(link uuid, expected bigint, ids uuid[])
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT COALESCE((SELECT json_agg(json_build_object(
   'id',p.id,'category',c.name,'name',p.name,'tamil',p.tamil,'price',p.price_paise,'available',p.available)
   ORDER BY lower(c.name),lower(p.name))
 FROM identity.categories c JOIN identity.products p ON p.shop_id=c.shop_id AND p.category_id=c.id
 WHERE c.shop_id=m.shop_id AND c.active AND p.active AND (ids IS NULL OR p.id=ANY(ids))),'[]'::json)
 FROM identity.public_menus m WHERE m.code=link AND m.version=expected
$$;
REVOKE ALL ON FUNCTION identity.menu_items(uuid,bigint,uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.menu_items(uuid,bigint,uuid[]) TO bk_identity;
COMMIT;
