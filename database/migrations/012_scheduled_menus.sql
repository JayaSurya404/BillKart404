BEGIN;
SELECT pg_advisory_xact_lock(428101);

ALTER TABLE identity.categories ADD COLUMN IF NOT EXISTS schedule jsonb NOT NULL DEFAULT '[]'
 CHECK (jsonb_typeof(schedule)='array' AND jsonb_array_length(schedule)<=14);
GRANT UPDATE(schedule) ON identity.categories TO bk_identity;

-- Local wall clock, Monday = 0. Overnight service belongs to its opening day.
CREATE OR REPLACE FUNCTION identity.in_service(slots jsonb, local_time timestamp)
RETURNS boolean LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT slots='[]'::jsonb OR EXISTS (
   SELECT FROM jsonb_to_recordset(slots) w(days jsonb,opens text,closes text)
   CROSS JOIN (SELECT extract(isodow FROM local_time)::integer-1 AS dow,
                      to_char(local_time,'HH24:MI') AS hm) t
   WHERE CASE
     WHEN w.opens<w.closes THEN w.days @> jsonb_build_array(t.dow)
       AND t.hm>=w.opens AND t.hm<w.closes
     WHEN w.opens>w.closes THEN
       (w.days @> jsonb_build_array(t.dow) AND t.hm>=w.opens)
       OR (w.days @> jsonb_build_array((t.dow+6)%7) AND t.hm<w.closes)
     ELSE false END
 )
$$;
REVOKE ALL ON FUNCTION identity.in_service(jsonb,timestamp) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.in_service(jsonb,timestamp) TO bk_identity;

CREATE OR REPLACE FUNCTION identity.menu_photo(link uuid, photo uuid)
RETURNS bytea LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.thumbnail FROM identity.public_menus m
 JOIN identity.products p ON p.shop_id=m.shop_id
 JOIN identity.sellable s ON s.shop_id=p.shop_id AND s.id=p.id
 JOIN identity.categories c ON c.shop_id=p.shop_id AND c.id=p.category_id
 WHERE m.code=link AND p.image_id=photo AND s.active AND c.active
   AND identity.in_service(c.schedule,statement_timestamp() AT TIME ZONE 'Asia/Kolkata')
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
 WHERE c.shop_id=m.shop_id AND c.active
   AND identity.in_service(c.schedule,statement_timestamp() AT TIME ZONE 'Asia/Kolkata') AND p.active AND (ids IS NULL OR p.id=ANY(ids))),'[]'::json)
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
    'category',c.name,'weight_grams',p.weight_grams,'price',x.price,'quantity',x.quantity,'modifiers',coalesce(a.details,'[]'::jsonb))
    ORDER BY p.id,a.ids),
    sum(x.price::bigint*x.quantity)
 INTO snapshot,amount
 FROM jsonb_to_recordset(lines) x(id uuid,quantity integer,price integer,modifiers uuid[],weight_grams integer)
 JOIN identity.pack_items p ON p.id=x.id AND p.shop_id=m.shop_id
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
 WHERE identity.in_service(c.schedule,local_time)
   AND p.active AND c.active AND p.available AND x.quantity BETWEEN 1 AND 99
   AND x.weight_grams IS NOT DISTINCT FROM p.weight_grams
   AND a.matched=coalesce(cardinality(x.modifiers),0) AND a.matched<=8
   AND x.price=p.price_paise+coalesce(a.extra,0)
 HAVING count(DISTINCT (p.id,a.ids))=jsonb_array_length(lines);
 IF amount IS NULL THEN RETURN NULL; END IF;
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
 VALUES(m.shop_id,qr,ticket,lines,snapshot,amount) RETURNING * INTO o;
 RETURN identity.cash_view(o);
END $$;
COMMIT;
