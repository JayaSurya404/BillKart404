BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.cash_orders (
 shop_id uuid NOT NULL REFERENCES identity.shops(id),
 link uuid NOT NULL,
 attempt uuid NOT NULL,
 reference text NOT NULL DEFAULT upper(left(replace(gen_random_uuid()::text,'-',''),10)),
 source text NOT NULL DEFAULT 'qr',
 method text NOT NULL DEFAULT 'cash',
 fulfilment text NOT NULL DEFAULT 'pending',
 request jsonb NOT NULL,
 items jsonb NOT NULL,
 total bigint NOT NULL CHECK(total>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
 received_at timestamptz,
 received_by uuid,
 tender bigint,
 change_due bigint GENERATED ALWAYS AS (tender-total) STORED,
 PRIMARY KEY(shop_id,reference),
 UNIQUE(link,attempt),
 CHECK ((received_at IS NULL AND received_by IS NULL AND tender IS NULL)
 OR (received_at IS NOT NULL AND received_by IS NOT NULL AND tender IS NOT NULL
 AND tender>=total AND received_at<expires_at))
);
ALTER TABLE identity.cash_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.cash_orders FROM PUBLIC,bk_identity;

CREATE OR REPLACE FUNCTION identity.cash_view(o identity.cash_orders)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('reference',o.reference,'total',o.total,'items',o.items,
 'expires',o.expires_at,'received',o.received_at,'tender',o.tender,'change',o.change_due,
 'status',CASE WHEN o.received_at IS NOT NULL THEN 'paid'
 WHEN o.expires_at<=clock_timestamp() THEN 'expired' ELSE 'unpaid' END)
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
 JOIN identity.products p ON p.id=x.id AND p.shop_id=m.shop_id
 JOIN identity.categories c ON c.id=p.category_id AND c.shop_id=p.shop_id
 WHERE p.active AND c.active AND p.available AND x.quantity BETWEEN 1 AND 99 AND x.price=p.price_paise
 HAVING count(DISTINCT p.id)=jsonb_array_length(lines);
 IF amount IS NULL THEN RETURN NULL; END IF;
 INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total)
 VALUES(m.shop_id,qr,ticket,lines,snapshot,amount) RETURNING * INTO o;
 RETURN identity.cash_view(o);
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
 RETURN identity.cash_view(o);
END $$;
REVOKE ALL ON FUNCTION identity.cash_view(identity.cash_orders),identity.cash_submit(uuid,uuid,jsonb),identity.cash_counter(uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.cash_submit(uuid,uuid,jsonb),identity.cash_counter(uuid,text,bigint) TO bk_identity;
COMMIT;
