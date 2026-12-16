BEGIN;
SELECT pg_advisory_xact_lock(428101);

CREATE TABLE IF NOT EXISTS identity.counter_links (
 shop_id uuid NOT NULL REFERENCES identity.public_menus(shop_id) ON DELETE CASCADE,
 code uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 label text NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 48)
);
CREATE UNIQUE INDEX IF NOT EXISTS counter_labels ON identity.counter_links(shop_id,lower(trim(label)));
ALTER TABLE identity.counter_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS manage_counters ON identity.counter_links;
CREATE POLICY manage_counters ON identity.counter_links FOR ALL TO bk_identity USING
 (EXISTS (SELECT FROM identity.memberships m WHERE m.shop_id=counter_links.shop_id AND m.role='owner'));
GRANT SELECT,DELETE,INSERT(shop_id,label) ON identity.counter_links TO bk_identity;
ALTER TABLE identity.cash_orders ADD COLUMN IF NOT EXISTS counter_label text;

CREATE OR REPLACE FUNCTION identity.counter_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.events(actor,shop_id,action)
 VALUES(current_setting('billkart.user_id')::uuid,COALESCE(NEW.shop_id,OLD.shop_id),'counter_qr:'||TG_OP);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION identity.counter_event() FROM PUBLIC;
CREATE OR REPLACE TRIGGER counter_event AFTER INSERT OR DELETE ON identity.counter_links
 FOR EACH ROW EXECUTE FUNCTION identity.counter_event();

-- One active menu per shop. A counter never owns a second copy of its catalogue.
CREATE OR REPLACE VIEW identity.menu_routes WITH (security_invoker=true) AS
 SELECT shop_id,code,version,hours,NULL::text AS label FROM identity.public_menus
 UNION ALL
 SELECT m.shop_id,k.code,m.version,m.hours,k.label FROM identity.public_menus m
 JOIN identity.counter_links k USING(shop_id);

CREATE OR REPLACE FUNCTION identity.menu_scope(link uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT shop_id FROM identity.menu_routes WHERE code=link
$$;
REVOKE ALL ON FUNCTION identity.menu_scope(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.menu_scope(uuid) TO bk_identity;

CREATE OR REPLACE FUNCTION identity.menu_head(link uuid)
RETURNS TABLE(version bigint, title text, hours jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT m.version,s.name,m.hours || jsonb_build_object('counter',m.label) FROM identity.menu_routes m
 JOIN identity.shops s ON s.id=m.shop_id WHERE m.code=link
$$;
CREATE OR REPLACE FUNCTION identity.menu_photo(link uuid, photo uuid)
RETURNS bytea LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.thumbnail FROM identity.menu_routes m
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
 FROM identity.menu_routes m WHERE m.code=link AND m.version=expected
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
 desk text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(ticket::text,7));
 SELECT * INTO o FROM identity.cash_orders WHERE link=qr AND attempt=ticket;
 IF FOUND THEN
  IF lines IS NOT NULL AND o.request<>lines THEN RETURN NULL; END IF;
  RETURN identity.cash_view(o);
 END IF;
 IF lines IS NULL OR jsonb_array_length(lines) NOT BETWEEN 1 AND 40 THEN RETURN NULL; END IF;
 SELECT * INTO m FROM identity.public_menus WHERE code=qr FOR SHARE;
 IF NOT FOUND THEN
   SELECT p.* INTO m FROM identity.public_menus p JOIN identity.counter_links k USING(shop_id)
     WHERE k.code=qr FOR SHARE OF p,k;
   IF NOT FOUND THEN RETURN NULL; END IF;
   SELECT label INTO desk FROM identity.counter_links WHERE code=qr AND shop_id=m.shop_id;
   IF desk IS NULL THEN RETURN NULL; END IF;
 END IF;
 IF (m.hours->>'paused')::boolean THEN RETURN NULL; END IF;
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
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,counter_label)
 VALUES(m.shop_id,qr,ticket,lines,snapshot,amount,desk) RETURNING * INTO o;
 RETURN identity.cash_view(o);
END $$;
CREATE OR REPLACE FUNCTION identity.cash_view(o identity.cash_orders)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('counter',o.counter_label,'reference',o.reference,'total',o.total,'items',o.items,
 'expires',o.expires_at,'received',o.received_at,'tender',o.tender,'change',o.change_due,
 'token',o.token,'day',o.business_day,'stage',o.fulfilment,
 'status',CASE WHEN o.received_at IS NOT NULL THEN 'paid'
 WHEN o.expires_at<=clock_timestamp() THEN 'expired' ELSE 'unpaid' END)
$$;

CREATE OR REPLACE FUNCTION identity.kitchen(s uuid, ref text, target text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; job text;
BEGIN
 SELECT role INTO job FROM identity.memberships WHERE shop_id=s AND user_id=u
 AND role IN ('owner','manager','cashier','kitchen') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF ref IS NOT NULL THEN
  IF job='kitchen' AND target='collected' THEN RETURN NULL; END IF;
  UPDATE identity.cash_orders SET fulfilment=target WHERE shop_id=s AND reference=ref AND token IS NOT NULL
   AND received_at IS NOT NULL AND ((fulfilment='paid' AND target='preparing')
   OR (fulfilment='preparing' AND target='ready') OR (fulfilment='ready' AND target='collected'));
  IF NOT FOUND THEN RETURN '{"conflict":true}'::jsonb; END IF;
  INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'queue.'||target||':'||ref);
 END IF;
 RETURN jsonb_build_object('shop',(SELECT name FROM identity.shops WHERE id=s),'role',job,
  'orders',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'counter',counter_label,'reference',reference,'token',token,'day',business_day,'stage',fulfilment,'received',received_at,
    'items',(SELECT jsonb_agg(jsonb_build_object('name',i->>'name','quantity',i->'quantity','category',i->>'category')) FROM jsonb_array_elements(items) i))
    ORDER BY received_at,reference) FROM identity.cash_orders
    WHERE shop_id=s AND token IS NOT NULL AND fulfilment<>'collected'),'[]'::jsonb));
END $$;

COMMIT;
