BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.checkout_rules(
 shop_id uuid PRIMARY KEY REFERENCES identity.shops(id) ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 revision integer NOT NULL DEFAULT 1,
 fee integer NOT NULL CHECK(fee BETWEEN 0 AND 999999),
 percent integer NOT NULL CHECK(percent BETWEEN 0 AND 100),
 minimum integer NOT NULL CHECK(minimum BETWEEN 0 AND 99999999),
 cap integer NOT NULL CHECK(cap BETWEEN 0 AND 99999999),
 daily integer NOT NULL CHECK(daily BETWEEN 0 AND 100000),
 CHECK(percent=0 OR (cap>0 AND daily>0))
);
ALTER TABLE identity.checkout_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS checkout_owner ON identity.checkout_rules;
CREATE POLICY checkout_owner ON identity.checkout_rules FOR ALL TO bk_identity USING
 (EXISTS(SELECT FROM identity.memberships m WHERE m.shop_id=checkout_rules.shop_id AND m.role='owner'));
GRANT SELECT,INSERT,UPDATE(fee,percent,minimum,cap,daily,revision) ON identity.checkout_rules TO bk_identity;
CREATE OR REPLACE TRIGGER checkout_event AFTER INSERT OR UPDATE ON identity.checkout_rules
 FOR EACH ROW EXECUTE FUNCTION identity.menu_event();

ALTER TABLE identity.cash_orders
 ADD COLUMN IF NOT EXISTS parcel boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS fee integer NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS saving integer NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS recovery bytea,
 ADD COLUMN IF NOT EXISTS pickup bytea,
 ADD COLUMN IF NOT EXISTS consent_version text,
 ADD COLUMN IF NOT EXISTS consented_at timestamptz,
 ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz;
CREATE INDEX IF NOT EXISTS daily_savings ON identity.cash_orders(shop_id,created_at) WHERE saving>0;

-- A pending order reserves a redemption until its cash deadline.
CREATE OR REPLACE FUNCTION identity.checkout_price(qr uuid,amount bigint,parcel boolean,stamp timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE s uuid:=identity.menu_scope(qr); r identity.checkout_rules;
 start_at timestamptz:=date_trunc('day',stamp,'Asia/Kolkata');
 saving integer:=0;
BEGIN
 IF s IS NULL OR amount<1 OR amount>999999999999 THEN RETURN NULL; END IF;
 SELECT * INTO r FROM identity.checkout_rules WHERE shop_id=s;
 IF FOUND AND r.percent>0 AND amount>=r.minimum AND
    (SELECT count(*) FROM identity.cash_orders co WHERE co.shop_id=s AND co.saving>0
     AND created_at>=start_at AND created_at<start_at+interval '24 hours'
     AND (received_at IS NOT NULL OR expires_at>stamp))<r.daily THEN
   saving:=least(r.cap,amount*r.percent/100,amount-1);
 END IF;
 RETURN jsonb_build_object('fee',CASE WHEN parcel THEN coalesce(r.fee,0) ELSE 0 END,'saving',saving);
END $$;
REVOKE ALL ON FUNCTION identity.checkout_price(uuid,bigint,boolean,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.checkout_price(uuid,bigint,boolean,timestamptz) TO bk_identity;
REVOKE EXECUTE ON FUNCTION identity.cash_submit(uuid,uuid,jsonb) FROM bk_identity;

CREATE OR REPLACE FUNCTION identity.checkout_submit(qr uuid,ticket uuid,lines jsonb,parcel boolean,fee integer,saving integer,proof bytea,sealed bytea,notice text,forget boolean)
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
 pricing jsonb;
 stamp timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(ticket::text,7));
 SELECT * INTO o FROM identity.cash_orders WHERE link=qr AND attempt=ticket;
 IF FOUND THEN
  IF o.recovery IS NOT NULL AND o.recovery IS DISTINCT FROM proof THEN RETURN NULL; END IF;
  IF lines IS NOT NULL AND (o.request<>lines OR o.parcel<>parcel OR o.fee<>fee OR o.saving<>saving)
    THEN RETURN NULL; END IF;
  IF forget AND o.pickup IS NOT NULL THEN
    UPDATE identity.cash_orders SET pickup=NULL,withdrawn_at=clock_timestamp()
      WHERE shop_id=o.shop_id AND reference=o.reference RETURNING * INTO o;
  END IF;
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
 PERFORM pg_advisory_xact_lock(hashtextextended(m.shop_id::text,51));
 stamp:=clock_timestamp();
 local_time:=stamp AT TIME ZONE 'Asia/Kolkata';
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
 pricing:=identity.checkout_price(qr,amount,parcel,stamp);
 IF pricing IS NULL OR fee IS DISTINCT FROM (pricing->>'fee')::integer
   OR saving IS DISTINCT FROM (pricing->>'saving')::integer THEN RETURN NULL; END IF;
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,counter_label,
    parcel,fee,saving,recovery,pickup,consent_version,consented_at,created_at)
 VALUES(m.shop_id,qr,ticket,lines,snapshot,amount+fee-saving,desk,
    parcel,fee,saving,proof,sealed,notice,CASE WHEN sealed IS NOT NULL THEN stamp END,stamp)
 RETURNING * INTO o;
 RETURN identity.cash_view(o);
END $$;
CREATE OR REPLACE FUNCTION identity.cash_view(o identity.cash_orders)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('parcel',o.parcel,'fee',o.fee,'saving',o.saving,
 'has_pickup',o.pickup IS NOT NULL,'counter',o.counter_label,'reference',o.reference,'total',o.total,'items',o.items,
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
    'parcel',parcel,'counter',counter_label,'reference',reference,'token',token,'day',business_day,'stage',fulfilment,'received',received_at,
    'items',(SELECT jsonb_agg(jsonb_build_object('name',i->>'name','quantity',i->'quantity','category',i->>'category')) FROM jsonb_array_elements(items) i))
    ORDER BY received_at,reference) FROM identity.cash_orders
    WHERE shop_id=s AND token IS NOT NULL AND fulfilment<>'collected'),'[]'::jsonb));
END $$;


CREATE OR REPLACE FUNCTION identity.cash_counter(s uuid, ref text, cash bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor_id uuid:=current_setting('billkart.user_id')::uuid;
 o identity.cash_orders;
 stamp timestamptz;
 event_name text:='cash.lookup';
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=actor_id
 AND role IN ('owner','manager','cashier') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 stamp:=clock_timestamp();
 IF cash IS NOT NULL THEN
  IF o.received_at IS NOT NULL THEN
   IF cash<>o.tender OR actor_id<>o.received_by THEN RETURN '{"conflict":true}'::jsonb; END IF;
  ELSE
   IF cash<o.total OR stamp>=o.expires_at THEN RETURN '{"conflict":true}'::jsonb; END IF;
   UPDATE identity.cash_orders SET tender=cash,received_at=stamp,received_by=actor_id
   WHERE shop_id=s AND reference=ref RETURNING * INTO o;
   event_name:='cash.receive';
  END IF;
 END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(actor_id,s,event_name||':'||ref);
 RETURN identity.cash_view(o) || CASE WHEN o.pickup IS NOT NULL AND o.fulfilment<>'collected' AND o.created_at>stamp-interval '24 hours'
    AND (o.received_at IS NOT NULL OR o.expires_at>stamp)
   THEN jsonb_build_object('private_pickup',encode(o.pickup,'hex'),'aad',o.attempt)
   ELSE '{}'::jsonb END;
END $$;

REVOKE ALL ON FUNCTION identity.checkout_submit(uuid,uuid,jsonb,boolean,integer,integer,bytea,bytea,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.checkout_submit(uuid,uuid,jsonb,boolean,integer,integer,bytea,bytea,text,boolean) TO bk_identity;
CREATE INDEX IF NOT EXISTS pickup_cleanup ON identity.cash_orders(created_at) WHERE pickup IS NOT NULL;
CREATE OR REPLACE FUNCTION identity.purge_pickups() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH expired AS (
   SELECT shop_id,reference FROM identity.cash_orders
   WHERE pickup IS NOT NULL AND (fulfilment='collected' OR created_at<=statement_timestamp()-interval '24 hours'
     OR (received_at IS NULL AND expires_at<=statement_timestamp()))
   ORDER BY created_at LIMIT 200 FOR UPDATE SKIP LOCKED
 )
 UPDATE identity.cash_orders o SET pickup=NULL FROM expired e
 WHERE o.shop_id=e.shop_id AND o.reference=e.reference
$$;
REVOKE ALL ON FUNCTION identity.purge_pickups() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.purge_pickups() TO bk_identity;
COMMIT;
