BEGIN;
SELECT pg_advisory_xact_lock(428101);

CREATE TABLE IF NOT EXISTS identity.modifiers (
 shop_id uuid NOT NULL,
 id uuid NOT NULL,
 product_id uuid NOT NULL,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 60),
 tamil text NOT NULL CHECK(length(tamil)<=120),
 price_paise integer NOT NULL CHECK(price_paise BETWEEN 0 AND 9999999),
 available boolean NOT NULL,
 active boolean NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(shop_id,id),
 FOREIGN KEY(shop_id,product_id) REFERENCES identity.products(shop_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS modifier_names
 ON identity.modifiers(shop_id,product_id,lower(trim(name)));
ALTER TABLE identity.modifiers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS manage_modifiers ON identity.modifiers;
CREATE POLICY manage_modifiers ON identity.modifiers FOR ALL TO bk_identity USING
 (EXISTS (SELECT FROM identity.memberships m WHERE m.shop_id=modifiers.shop_id AND m.role='owner'));
GRANT SELECT,INSERT ON identity.modifiers TO bk_identity;
GRANT UPDATE(name,tamil,price_paise,available,active,revision) ON identity.modifiers TO bk_identity;
CREATE OR REPLACE TRIGGER modifier_event AFTER INSERT OR UPDATE ON identity.modifiers
 FOR EACH ROW EXECUTE FUNCTION identity.menu_event();
CREATE OR REPLACE TRIGGER modifier_version AFTER INSERT OR UPDATE ON identity.modifiers
 FOR EACH ROW EXECUTE FUNCTION identity.bump_menu();

CREATE OR REPLACE FUNCTION identity.menu_items(link uuid, expected bigint, ids uuid[])
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT COALESCE((SELECT json_agg(json_build_object(
   'id',p.id,'category',c.name,'name',p.name,'tamil',p.tamil,'price',p.price_paise,'available',p.available,
   'modifiers', COALESCE((SELECT json_agg(json_build_object('id',a.id,'name',a.name,
      'tamil',a.tamil,'price',a.price_paise,'available',a.available) ORDER BY lower(a.name),a.id)
      FROM identity.modifiers a WHERE a.shop_id=p.shop_id AND a.product_id=p.id AND a.active),'[]'::json))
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

 -- Only matched, distinct options contribute. Preserve a separate snapshot per configuration.
 SELECT jsonb_agg(jsonb_build_object('name',p.name || coalesce(a.names,''),
    'tamil',CASE WHEN a.names IS NULL THEN p.tamil ELSE coalesce(nullif(p.tamil,''),p.name) || a.labels END,
    'category',c.name,'price',x.price,'quantity',x.quantity,'modifiers',coalesce(a.details,'[]'::jsonb))
    ORDER BY p.id,a.ids),
    sum(x.price::bigint*x.quantity)
 INTO snapshot,amount
 FROM jsonb_to_recordset(lines) x(id uuid,quantity integer,price integer,modifiers uuid[])
 JOIN identity.sellable p ON p.id=x.id AND p.shop_id=m.shop_id
 JOIN identity.categories c ON c.id=p.category_id AND c.shop_id=p.shop_id
 CROSS JOIN LATERAL (
   SELECT count(*) AS matched, sum(d.price_paise) AS extra, array_agg(d.id ORDER BY d.id) AS ids,
     string_agg(' + ' || d.name,'' ORDER BY d.id) AS names,
     string_agg(' + ' || coalesce(nullif(d.tamil,''),d.name),'' ORDER BY d.id) AS labels,
     jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'tamil',d.tamil,'price',d.price_paise)
       ORDER BY d.id) AS details
   FROM identity.modifiers d WHERE d.shop_id=p.shop_id AND d.product_id=p.id
     AND d.active AND d.available AND d.id=ANY(x.modifiers)
 ) a
 WHERE p.active AND c.active AND p.available AND x.quantity BETWEEN 1 AND 99
   AND a.matched=coalesce(cardinality(x.modifiers),0) AND a.matched<=8
   AND x.price=p.price_paise+coalesce(a.extra,0)
 HAVING count(DISTINCT (p.id,a.ids))=jsonb_array_length(lines);
 IF amount IS NULL THEN RETURN NULL; END IF;
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
 VALUES(m.shop_id,qr,ticket,lines,snapshot,amount) RETURNING * INTO o;
 RETURN identity.cash_view(o);
END $$;
COMMIT;
