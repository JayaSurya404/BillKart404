BEGIN;
SELECT pg_advisory_xact_lock(428101);

ALTER TABLE identity.products ADD COLUMN IF NOT EXISTS image_id uuid;
ALTER TABLE identity.products ADD COLUMN IF NOT EXISTS thumbnail bytea
 CHECK ((thumbnail IS NULL AND image_id IS NULL) OR
        (thumbnail IS NOT NULL AND image_id IS NOT NULL AND octet_length(thumbnail) BETWEEN 1 AND 131072));
CREATE UNIQUE INDEX IF NOT EXISTS product_image_ids ON identity.products(image_id)
 WHERE image_id IS NOT NULL;
GRANT UPDATE(image_id,thumbnail) ON identity.products TO bk_identity;

-- Every guest read checks the current QR, category, variant and parent visibility.
CREATE OR REPLACE FUNCTION identity.menu_photo(link uuid, photo uuid)
RETURNS bytea LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.thumbnail FROM identity.public_menus m
 JOIN identity.products p ON p.shop_id=m.shop_id
 JOIN identity.sellable s ON s.shop_id=p.shop_id AND s.id=p.id
 JOIN identity.categories c ON c.shop_id=p.shop_id AND c.id=p.category_id
 WHERE m.code=link AND p.image_id=photo AND s.active AND c.active
$$;
REVOKE ALL ON FUNCTION identity.menu_photo(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.menu_photo(uuid,uuid) TO bk_identity;

CREATE OR REPLACE FUNCTION identity.menu_items(link uuid, expected bigint, ids uuid[])
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT COALESCE((SELECT json_agg(json_build_object(
   'id',p.id,'image_id',q.image_id,'weight_grams',p.weight_grams,'category',c.name,'name',p.name,'tamil',p.tamil,'price',p.price_paise,'available',p.available,
   'modifiers', COALESCE((SELECT json_agg(json_build_object('id',a.id,'name',a.name,
      'tamil',a.tamil,'price',a.price_paise,'available',a.available) ORDER BY lower(a.name),a.id)
      FROM identity.modifiers a WHERE a.shop_id=p.shop_id AND a.product_id=p.id AND a.active),'[]'::json))
   ORDER BY lower(c.name),lower(p.name))
 FROM identity.categories c JOIN identity.pack_items p ON p.shop_id=c.shop_id AND p.category_id=c.id
 JOIN identity.products q ON q.shop_id=p.shop_id AND q.id=p.id
 WHERE c.shop_id=m.shop_id AND c.active AND p.active AND (ids IS NULL OR p.id=ANY(ids))),'[]'::json)
 FROM identity.public_menus m WHERE m.code=link AND m.version=expected
$$;
COMMIT;
