BEGIN;
SELECT pg_advisory_xact_lock(428101);

ALTER TABLE identity.products ADD COLUMN IF NOT EXISTS parent_id uuid;
DO $$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='identity.products'::regclass
                AND conname='variant_parent') THEN
   ALTER TABLE identity.products ADD UNIQUE(shop_id,id,category_id);
   ALTER TABLE identity.products ADD CONSTRAINT variant_parent
     FOREIGN KEY(shop_id,parent_id,category_id)
     REFERENCES identity.products(shop_id,id,category_id) ON UPDATE CASCADE;
   DROP INDEX identity.product_names;
   CREATE UNIQUE INDEX product_names ON identity.products(shop_id,category_id,lower(trim(name)))
     WHERE parent_id IS NULL;
   CREATE UNIQUE INDEX variant_names ON identity.products(shop_id,parent_id,lower(trim(name)))
     WHERE parent_id IS NOT NULL;
 END IF;
END $$;

-- The application role cannot update parent_id. Reject nested or self references.
CREATE OR REPLACE FUNCTION identity.check_variant() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.id=NEW.parent_id OR NOT EXISTS (
   SELECT FROM identity.products WHERE shop_id=NEW.shop_id AND id=NEW.parent_id AND parent_id IS NULL
 ) THEN
   RAISE foreign_key_violation;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.check_variant() FROM PUBLIC;
CREATE OR REPLACE TRIGGER check_variant BEFORE INSERT ON identity.products
 FOR EACH ROW WHEN (NEW.parent_id IS NOT NULL) EXECUTE FUNCTION identity.check_variant();

-- One projection for browsing, price validation and immutable order snapshots.
CREATE OR REPLACE VIEW identity.sellable WITH (security_invoker=true) AS
 SELECT p.shop_id,p.id,p.category_id,p.price_paise,p.available,
   p.active AND (p.parent_id IS NULL OR b.active) AS active,
   CASE WHEN p.parent_id IS NULL THEN p.name ELSE b.name || ' · ' || p.name END AS name,
   CASE WHEN p.parent_id IS NULL THEN p.tamil
        WHEN b.tamil='' AND p.tamil='' THEN ''
        ELSE coalesce(nullif(b.tamil,''),b.name) || ' · ' || coalesce(nullif(p.tamil,''),p.name)
   END AS tamil
 FROM identity.products p LEFT JOIN identity.products b ON b.shop_id=p.shop_id AND b.id=p.parent_id;

REVOKE EXECUTE ON FUNCTION identity.menu_rows(uuid,bigint) FROM bk_identity;
CREATE OR REPLACE FUNCTION identity.menu_items(link uuid, expected bigint, ids uuid[])
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT COALESCE((SELECT json_agg(json_build_object(
   'id',p.id,'category',c.name,'name',p.name,'tamil',p.tamil,'price',p.price_paise,'available',p.available)
   ORDER BY lower(c.name),lower(p.name))
 FROM identity.categories c JOIN identity.sellable p ON p.shop_id=c.shop_id AND p.category_id=c.id
 WHERE c.shop_id=m.shop_id AND c.active AND p.active AND (ids IS NULL OR p.id=ANY(ids))),'[]'::json)
 FROM identity.public_menus m WHERE m.code=link AND m.version=expected
$$;

CREATE OR REPLACE FUNCTION identity.cash_submit(qr uuid, ticket uuid, lines jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 o identity.cash_orders;
 m identity.public_menus;
 local_time timestamp;
 weekday integer;
 hm text;
 opening text;
 closing text;
 snapshot jsonb;
 amount bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(ticket::text,7));
 SELECT * INTO o FROM identity.cash_orders WHERE link=qr AND attempt=ticket;
 IF FOUND THEN
  IF lines IS NOT NULL AND o.request<>lines THEN RETURN NULL; END IF;
  RETURN identity.cash_view(o);
 END IF;
 IF lines IS NULL OR jsonb_array_length(lines) NOT BETWEEN 1 AND 40 THEN RETURN NULL; END IF;
 SELECT * INTO m FROM identity.public_menus WHERE code=qr FOR SHARE;
 IF NOT FOUND OR (m.hours->>'paused')::boolean THEN RETURN NULL; END IF;
 local_time:=clock_timestamp() AT TIME ZONE 'Asia/Kolkata';
 weekday:=extract(isodow from local_time)::integer-1;
 hm:=to_char(local_time,'HH24:MI');
 opening:=m.hours->>'opens';
 closing:=m.hours->>'closes';
 IF opening<closing THEN
  IF hm<opening OR hm>=closing THEN RETURN NULL; END IF;
 ELSIF hm<closing THEN weekday:=(weekday+6)%7;
 ELSIF hm<opening THEN RETURN NULL;
 END IF;
 IF NOT (m.hours->'days' @> jsonb_build_array(weekday)) THEN RETURN NULL; END IF;

 SELECT jsonb_agg(jsonb_build_object('name',p.name,'tamil',p.tamil,'category',c.name,
    'price',p.price_paise,'quantity',x.quantity) ORDER BY p.id),
    sum(p.price_paise::bigint*x.quantity)
 INTO snapshot,amount
 FROM jsonb_to_recordset(lines) x(id uuid,quantity integer,price integer)
 JOIN identity.sellable p ON p.id=x.id AND p.shop_id=m.shop_id
 JOIN identity.categories c ON c.id=p.category_id AND c.shop_id=p.shop_id
 WHERE p.active AND c.active AND p.available AND x.quantity BETWEEN 1 AND 99 AND x.price=p.price_paise
 HAVING count(DISTINCT p.id)=jsonb_array_length(lines);
 IF amount IS NULL THEN RETURN NULL; END IF;
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
 VALUES(m.shop_id,qr,ticket,lines,snapshot,amount) RETURNING * INTO o;
 RETURN identity.cash_view(o);
END $$;
COMMIT;
