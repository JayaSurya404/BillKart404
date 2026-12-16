BEGIN;
SELECT pg_advisory_xact_lock(428101);
ALTER TABLE identity.cash_orders ADD COLUMN IF NOT EXISTS created_by uuid,
 ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
 ADD COLUMN IF NOT EXISTS cancelled_by uuid,
 ADD COLUMN IF NOT EXISTS cancel_reason text,
 ADD COLUMN IF NOT EXISTS deducted jsonb;
CREATE INDEX IF NOT EXISTS open_holds ON identity.cash_orders(shop_id,expires_at)
 WHERE received_at IS NULL AND cancelled_at IS NULL;

CREATE TABLE IF NOT EXISTS identity.stock(
 shop_id uuid NOT NULL, id uuid NOT NULL,
 units integer CHECK(units BETWEEN 0 AND 999999999),
 revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY(shop_id,id),
 FOREIGN KEY(shop_id,id) REFERENCES identity.products ON DELETE CASCADE
);
ALTER TABLE identity.stock ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stock_owner ON identity.stock;
CREATE POLICY stock_owner ON identity.stock FOR SELECT TO bk_identity USING
 (EXISTS(SELECT FROM identity.memberships m WHERE m.shop_id=stock.shop_id AND m.role='owner'));
GRANT SELECT ON identity.stock TO bk_identity;

-- Live holds come from the original immutable lines, including all modifier combinations.
CREATE OR REPLACE FUNCTION identity.remaining(s uuid, stamp timestamptz)
RETURNS TABLE(product uuid, free bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT t.id,t.units-coalesce(h.held,0) FROM identity.stock t LEFT JOIN (
  SELECT x.id,sum(x.quantity) held FROM identity.cash_orders o
  CROSS JOIN LATERAL jsonb_to_recordset(o.request) x(id uuid,quantity integer)
  WHERE o.shop_id=s AND o.received_at IS NULL AND o.cancelled_at IS NULL AND o.expires_at>stamp
  GROUP BY x.id
 ) h USING(id) WHERE t.shop_id=s AND t.units IS NOT NULL
$$;
REVOKE ALL ON FUNCTION identity.remaining(uuid,timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION identity.shortages(qr uuid, lines jsonb)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT product FROM identity.remaining(identity.menu_scope(qr),statement_timestamp()) r
 LEFT JOIN (SELECT id,sum(quantity) needed FROM jsonb_to_recordset(lines) x(id uuid,quantity integer) GROUP BY id) n
 ON n.id=r.product WHERE (lines IS NULL AND r.free<1) OR r.free<n.needed
$$;

CREATE OR REPLACE FUNCTION identity.set_stock(s uuid,p uuid,amount integer,rev integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; v integer; held bigint;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM identity.products WHERE shop_id=s AND id=p) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 SELECT coalesce(sum(x.quantity),0) INTO held FROM identity.cash_orders o
 CROSS JOIN LATERAL jsonb_to_recordset(o.request) x(id uuid,quantity integer)
 WHERE o.shop_id=s AND x.id=p AND o.received_at IS NULL AND o.cancelled_at IS NULL AND o.expires_at>clock_timestamp();
 IF amount<held OR (amount IS NULL AND held>0) THEN RETURN NULL; END IF;
 IF rev=0 THEN
  INSERT INTO identity.stock(shop_id,id,units) VALUES(s,p,amount)
   ON CONFLICT DO NOTHING RETURNING revision INTO v;
 ELSE
  UPDATE identity.stock SET units=amount,revision=revision+1 WHERE shop_id=s AND id=p AND revision=rev
   RETURNING revision INTO v;
 END IF;
 IF v IS NOT NULL THEN
  INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'stock:'||p||':'||v||':'||coalesce(amount::text,'off'));
 END IF;
 RETURN v;
END $$;

-- The same shop lock protects submission, settlement, cancellation and stock edits.
CREATE OR REPLACE FUNCTION identity.apply_stock() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.received_at IS NOT NULL AND OLD.received_at IS NULL THEN
  WITH changed AS (
   UPDATE identity.stock t SET units=t.units-q.qty,revision=t.revision+1
   FROM (SELECT id,sum(quantity)::integer qty FROM jsonb_to_recordset(NEW.request) x(id uuid,quantity integer) GROUP BY id) q
   WHERE t.shop_id=NEW.shop_id AND t.id=q.id AND t.units IS NOT NULL
   RETURNING t.id,q.qty
  ) SELECT jsonb_agg(changed) INTO NEW.deducted FROM changed;
 ELSIF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL AND OLD.deducted IS NOT NULL THEN
  UPDATE identity.stock t SET units=t.units+q.qty,revision=t.revision+1
  FROM jsonb_to_recordset(OLD.deducted) q(id uuid,qty integer)
  WHERE t.shop_id=NEW.shop_id AND t.id=q.id AND t.units IS NOT NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.apply_stock() FROM PUBLIC;
CREATE OR REPLACE TRIGGER settle_stock BEFORE UPDATE OF received_at,cancelled_at ON identity.cash_orders
 FOR EACH ROW EXECUTE FUNCTION identity.apply_stock();
CREATE OR REPLACE FUNCTION identity.checkout_price(qr uuid,amount bigint,parcel boolean,stamp timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE s uuid:=identity.menu_scope(qr); r identity.checkout_rules;
 start_at timestamptz:=date_trunc('day',stamp,'Asia/Kolkata');
 saving integer:=0;
BEGIN
 IF s IS NULL OR amount<1 OR amount>999999999999 THEN RETURN NULL; END IF;
 SELECT * INTO r FROM identity.checkout_rules WHERE shop_id=s;
 IF FOUND AND r.percent>0 AND amount>=r.minimum AND
    (SELECT count(*) FROM identity.cash_orders co WHERE co.shop_id=s AND co.saving>0 AND cancelled_at IS NULL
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
 IF amount IS NULL OR EXISTS(
  SELECT FROM identity.remaining(m.shop_id,stamp) r JOIN
   (SELECT id,sum(quantity) needed FROM jsonb_to_recordset(lines) x(id uuid,quantity integer) GROUP BY id) q
  ON r.product=q.id WHERE q.needed>r.free
 ) THEN RETURN NULL; END IF;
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
 SELECT jsonb_build_object('source',o.source,'method',o.method,'cancelled',o.cancelled_at,'parcel',o.parcel,'fee',o.fee,'saving',o.saving,
 'has_pickup',o.pickup IS NOT NULL,'counter',o.counter_label,'reference',o.reference,'total',o.total,'items',o.items,
 'expires',o.expires_at,'received',o.received_at,'tender',o.tender,'change',o.change_due,
 'token',o.token,'day',o.business_day,'stage',o.fulfilment,
 'status',CASE WHEN o.received_at IS NOT NULL THEN 'paid'
 WHEN o.cancelled_at IS NOT NULL THEN 'cancelled' WHEN o.expires_at<=clock_timestamp() THEN 'expired' ELSE 'unpaid' END)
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
    WHERE shop_id=s AND token IS NOT NULL AND fulfilment NOT IN ('collected','cancelled')),'[]'::jsonb));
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
 IF cash IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51)); END IF;
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref AND method='cash' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 stamp:=clock_timestamp();
 IF cash IS NOT NULL THEN
  IF o.cancelled_at IS NOT NULL THEN RETURN '{"conflict":true}'::jsonb; END IF;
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


CREATE OR REPLACE FUNCTION identity.cancel_cash(s uuid,ref text,expected text,reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; job text; o identity.cash_orders;
BEGIN
 SELECT role INTO job FROM identity.memberships WHERE shop_id=s AND user_id=u
  AND role IN ('owner','manager','cashier') FOR SHARE;
 IF NOT FOUND OR reason IS NULL OR reason NOT IN ('duplicate','customer','unavailable','entry')
    OR expected IS NULL OR expected NOT IN ('pending','paid') OR (job='cashier' AND expected='paid')
    THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref AND method='cash' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF o.cancelled_at IS NOT NULL AND o.cancelled_by=u AND o.cancel_reason=reason THEN RETURN identity.cash_view(o); END IF;
 IF o.fulfilment<>expected OR (expected='pending' AND (o.received_at IS NOT NULL OR o.expires_at<=clock_timestamp()))
    OR (expected='paid' AND o.token IS NULL) THEN RETURN '{"conflict":true}'::jsonb; END IF;
 UPDATE identity.cash_orders SET fulfilment='cancelled',cancelled_by=u,cancelled_at=clock_timestamp(),
    cancel_reason=reason,pickup=NULL WHERE shop_id=s AND reference=ref RETURNING * INTO o;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'cash.cancel:'||ref||':'||reason);
 RETURN identity.cash_view(o);
END $$;

CREATE OR REPLACE FUNCTION identity.assisted(s uuid,qr uuid,ticket uuid,lines jsonb,parcel boolean,fee integer,saving integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb; proof bytea; o identity.cash_orders;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role IN ('owner','manager','cashier') FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF ticket IS NULL THEN
  RETURN (SELECT jsonb_build_object('code',p.code,'role',m.role,'name',sh.name)
   FROM identity.public_menus p JOIN identity.memberships m USING(shop_id)
   JOIN identity.shops sh ON sh.id=p.shop_id WHERE p.shop_id=s AND m.user_id=u);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ticket::text,7));
 SELECT * INTO o FROM identity.cash_orders WHERE link=qr AND attempt=ticket;
 IF FOUND THEN
  IF o.shop_id<>s OR o.source<>'staff' OR o.created_by IS DISTINCT FROM u THEN RETURN NULL; END IF;
 ELSE
  PERFORM FROM identity.public_menus WHERE shop_id=s AND code=qr FOR SHARE;
  IF NOT FOUND OR lines IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
  IF (SELECT count(*) FROM identity.cash_orders WHERE shop_id=s AND created_by=u
      AND received_at IS NULL AND cancelled_at IS NULL AND expires_at>clock_timestamp())>=40
     THEN RETURN '{"conflict":true}'::jsonb; END IF;
 END IF;
 proof:=sha256(convert_to('staff:'||s||':'||u||':'||ticket,'UTF8'));
 result:=identity.checkout_submit(qr,ticket,lines,parcel,fee,saving,proof,NULL,NULL,false);
 IF result IS NULL THEN RETURN '{"conflict":true}'::jsonb; END IF;
 IF o.reference IS NULL THEN
  UPDATE identity.cash_orders SET source='staff',created_by=u WHERE shop_id=s AND link=qr AND attempt=ticket
   RETURNING * INTO STRICT o;
  INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'cash.create:'||o.reference);
 END IF;
 RETURN identity.cash_view(o);
END $$;

REVOKE ALL ON FUNCTION identity.assisted(uuid,uuid,uuid,jsonb,boolean,integer,integer),
 identity.cancel_cash(uuid,text,text,text),identity.shortages(uuid,jsonb),identity.set_stock(uuid,uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.assisted(uuid,uuid,uuid,jsonb,boolean,integer,integer),
 identity.cancel_cash(uuid,text,text,text),identity.shortages(uuid,jsonb),identity.set_stock(uuid,uuid,integer,integer) TO bk_identity;
COMMIT;
