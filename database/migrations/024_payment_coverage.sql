BEGIN;
SELECT pg_advisory_xact_lock(428101);
ALTER TABLE identity.cash_orders DROP CONSTRAINT IF EXISTS cash_orders_check;
ALTER TABLE identity.cash_orders DROP CONSTRAINT IF EXISTS payment_coverage_check;
ALTER TABLE identity.cash_orders ADD CONSTRAINT payment_coverage_check CHECK (
 (method IN ('cash','upi') AND received_at IS NULL AND received_by IS NULL AND tender IS NULL AND gateway_payment IS NULL)
 OR (received_at IS NOT NULL AND received_at<expires_at AND (
  (method='cash' AND received_by IS NOT NULL AND tender IS NOT NULL AND tender>=total AND gateway_payment IS NULL)
  OR (method IN ('external_card','external_upi') AND received_by IS NOT NULL
      AND tender IS NULL AND gateway_payment IS NULL AND gateway_state IS NULL)
  OR (method IN ('upi','card') AND received_by IS NULL AND tender IS NULL AND gateway_payment IS NOT NULL AND gateway_state IS NOT DISTINCT FROM 'captured')
  ))
);

-- The gateway role alone can commit a provider-checked switch. Keep the binding
-- for late callbacks. A switch never deletes or reuses a provider order.
ALTER TABLE identity.gateway_orders ADD COLUMN IF NOT EXISTS switched_at timestamptz;

CREATE OR REPLACE FUNCTION identity.switch_candidate(s uuid,ref text,u uuid,n bigint)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT g.provider_order FROM identity.gateway_orders g JOIN identity.cash_orders o USING(shop_id,reference)
 WHERE g.shop_id=s AND g.reference=ref AND NOT g.review AND g.switched_at IS NULL
 AND o.method='upi' AND o.gateway_state='pending' AND o.total=n AND o.received_at IS NULL
 AND o.fulfilment='pending' AND o.expires_at>clock_timestamp() AND o.cancelled_at IS NULL
 AND NOT EXISTS(SELECT FROM identity.gateway_events e WHERE e.receipt=g.receipt)
 AND EXISTS(SELECT FROM identity.memberships WHERE user_id=u AND shop_id=s AND role IN ('owner','manager','cashier'))
$$;

CREATE OR REPLACE FUNCTION identity.switch_cash(s uuid,ref text,u uuid,n bigint,p text,cash bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE o identity.cash_orders; stamp timestamptz;
BEGIN
 PERFORM FROM identity.memberships WHERE user_id=u AND shop_id=s AND role IN ('owner','manager','cashier') FOR SHARE;
 IF NOT FOUND OR cash IS NULL OR cash<n OR p IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 PERFORM FROM identity.gateway_orders WHERE shop_id=s AND reference=ref AND provider_order=p FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref FOR UPDATE;
 IF identity.switch_candidate(s,ref,u,n) IS DISTINCT FROM p THEN RETURN NULL; END IF;
 stamp:=clock_timestamp();
 IF stamp>=o.expires_at THEN RETURN NULL; END IF;
 UPDATE identity.gateway_orders SET switched_at=stamp,due=stamp,checks=0 WHERE shop_id=s AND reference=ref;
 UPDATE identity.cash_orders SET method='cash',gateway_state=NULL,received_by=u,received_at=stamp,tender=cash
 WHERE shop_id=s AND reference=ref RETURNING * INTO o;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'gateway.to_cash:'||ref);
 RETURN identity.cash_view(o);
END $$;
REVOKE ALL ON FUNCTION identity.switch_candidate(uuid,text,uuid,bigint),identity.switch_cash(uuid,text,uuid,bigint,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.switch_candidate(uuid,text,uuid,bigint),identity.switch_cash(uuid,text,uuid,bigint,text,bigint) TO bk_gateway;

-- Only a current counter operator may attest to a full off-platform payment.
CREATE OR REPLACE FUNCTION identity.external_counter(s uuid,ref text,mode text,expected bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; o identity.cash_orders; stamp timestamptz;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role IN ('owner','manager','cashier') FOR SHARE;
 IF NOT FOUND OR mode IS NULL OR mode NOT IN ('external_upi','external_card') THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF expected IS DISTINCT FROM o.total THEN RETURN '{"conflict":true}'; END IF;
 IF o.received_at IS NOT NULL AND o.method=mode AND o.received_by=u THEN
  RETURN identity.cash_counter(s,ref,NULL);
 END IF;
 stamp:=clock_timestamp();
 IF o.method<>'cash' OR o.received_at IS NOT NULL OR o.cancelled_at IS NOT NULL OR o.fulfilment<>'pending'
    OR stamp>=o.expires_at OR EXISTS(SELECT FROM identity.gateway_orders WHERE shop_id=s AND reference=ref)
 THEN RETURN '{"conflict":true}'; END IF;
 UPDATE identity.cash_orders SET method=mode,received_by=u,received_at=stamp WHERE shop_id=s AND reference=ref;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'receive.'||mode||':'||ref);
 RETURN identity.cash_counter(s,ref,NULL);
END $$;
REVOKE ALL ON FUNCTION identity.external_counter(uuid,text,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.external_counter(uuid,text,text,bigint) TO bk_identity;

CREATE OR REPLACE FUNCTION identity.finish_upi(s uuid,r uuid,p text,payment text,amount bigint,result text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE g identity.gateway_orders; o identity.cash_orders; stamp timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51));
 SELECT * INTO g FROM identity.gateway_orders WHERE shop_id=s AND receipt=r FOR UPDATE;
 IF NOT FOUND OR g.provider_order IS DISTINCT FROM p THEN RETURN; END IF;
 SELECT * INTO STRICT o FROM identity.cash_orders WHERE shop_id=s AND reference=g.reference FOR UPDATE;
 stamp:=clock_timestamp();
 IF g.switched_at IS NOT NULL THEN
  -- Continue polling for 72 hours. A later webhook can always wake this row.
  UPDATE identity.gateway_orders SET
   review=review OR result IS DISTINCT FROM 'pending' OR payment IS NOT NULL,
   due=CASE WHEN stamp<g.switched_at+interval '72 hours' THEN stamp+
     CASE WHEN checks<12 THEN interval '30 seconds' ELSE interval '15 minutes' END END
   WHERE receipt=r;
  RETURN;
 END IF;
 IF o.method NOT IN ('upi','card') OR o.total IS DISTINCT FROM amount THEN RETURN; END IF;
 IF o.received_at IS NOT NULL THEN
  UPDATE identity.gateway_orders SET due=NULL,review=review OR result='review'
   OR (result IN ('captured','captured_card') AND (payment IS DISTINCT FROM o.gateway_payment OR (result='captured_card')<>(o.method='card'))) WHERE receipt=r;
  RETURN;
 END IF;
 IF result IN ('captured','captured_card') AND p IS NOT NULL AND payment ~ '^pay_[A-Za-z0-9]+$' AND NOT g.review
    AND stamp<o.expires_at AND o.cancelled_at IS NULL AND o.fulfilment='pending' THEN
  UPDATE identity.cash_orders SET method=CASE WHEN result='captured_card' THEN 'card' ELSE 'upi' END,
   received_at=stamp,gateway_payment=payment,gateway_state='captured'
   WHERE shop_id=s AND reference=g.reference;
  UPDATE identity.gateway_orders SET due=NULL WHERE receipt=r;
 ELSIF result IN ('captured','captured_card','review') OR g.review OR p IS NULL THEN
  UPDATE identity.gateway_orders SET due=NULL,review=true WHERE receipt=r;
  UPDATE identity.cash_orders SET gateway_state='review' WHERE shop_id=s AND reference=g.reference;
 ELSE
  IF stamp>=o.expires_at THEN UPDATE identity.gateway_orders SET due=NULL WHERE receipt=r; END IF;
  UPDATE identity.cash_orders SET gateway_state=CASE WHEN result IN ('failed','attempted') THEN result ELSE 'pending' END
   WHERE shop_id=s AND reference=g.reference;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION identity.post_sale() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.journal(shop_id,reference,kind,entry_key,amount,debit,credit,posted_at)
 VALUES(NEW.shop_id,NEW.reference,'sale','sale',NEW.total,
  CASE NEW.method WHEN 'cash' THEN 'drawer' WHEN 'upi' THEN 'gateway' WHEN 'card' THEN 'gateway' ELSE NEW.method END,'sales',NEW.received_at);
 IF NEW.method IN ('upi','card') THEN INSERT INTO identity.books(shop_id,reference) VALUES(NEW.shop_id,NEW.reference); END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION identity.reserve_refund(s uuid,ref text,k uuid,n bigint,balance bigint,reason_code text,method_name text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; o identity.cash_orders; r identity.refunds; used bigint; outcome text;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF method_name='cash' THEN PERFORM pg_advisory_xact_lock(hashtextextended(s::text,51)); END IF;
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref AND method IN ('cash','upi','card') AND method=method_name AND received_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO r FROM identity.refunds WHERE id=k;
 IF FOUND THEN
  IF (r.shop_id,r.reference,r.actor,r.amount,r.expected,r.reason) IS NOT DISTINCT FROM (s,ref,u,n,balance,reason_code)
   THEN RETURN r.status; END IF;
  RETURN 'conflict';
 END IF;
 IF n<1 OR reason_code NOT IN ('return','duplicate','cancelled','service') THEN RETURN 'conflict'; END IF;
 SELECT coalesce(sum(amount),0) INTO used FROM identity.refunds WHERE shop_id=s AND reference=ref AND status<>'failed';
 IF balance<>o.total-used OR n>o.total-used OR EXISTS(
   SELECT FROM identity.refunds WHERE shop_id=s AND reference=ref AND status IN ('queued','pending','review')
 ) THEN RETURN 'conflict'; END IF;
 IF o.method IN ('upi','card') THEN
  PERFORM FROM identity.books b JOIN identity.gateway_orders g USING(shop_id,reference)
   WHERE b.shop_id=s AND b.reference=ref AND NOT g.review AND b.issue IS NULL
   AND NOT EXISTS(SELECT FROM identity.payout_lines WHERE shop_id=s AND reference=ref AND issue IS NOT NULL)
   AND b.provider_refunded=used AND b.checked_at>clock_timestamp()-interval '30 minutes' FOR UPDATE OF b;
  IF NOT FOUND OR o.gateway_state<>'captured' THEN RETURN 'conflict'; END IF;
  UPDATE identity.books SET due=clock_timestamp(),lease=NULL,attempts=0 WHERE shop_id=s AND reference=ref;
  outcome:='queued';
 ELSE
  outcome:='processed';
 END IF;
 INSERT INTO identity.refunds(id,shop_id,reference,actor,amount,expected,reason,status)
 VALUES(k,s,ref,u,n,balance,reason_code,outcome) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'conflict'; END IF;
 IF o.method='cash' THEN
  INSERT INTO identity.journal(shop_id,reference,kind,entry_key,amount,debit,credit)
   VALUES(s,ref,'refund',k::text,n,'returns','drawer');
 END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'refund.'||o.method||':'||ref||':'||k);
 RETURN outcome;
END $$;

CREATE OR REPLACE FUNCTION identity.finance_claim(s uuid)
RETURNS SETOF jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH jobs AS (
  SELECT b.reference FROM identity.books b WHERE b.shop_id=s AND b.due<=statement_timestamp()
  ORDER BY b.due LIMIT 4 FOR UPDATE SKIP LOCKED
 ), leased AS (
  UPDATE identity.books b SET due=clock_timestamp()+interval '60 seconds',lease=gen_random_uuid(),attempts=attempts+1
  FROM jobs WHERE b.shop_id=s AND b.reference=jobs.reference RETURNING b.*
 )
 SELECT jsonb_build_object('lease',b.lease,'reference',b.reference,'method',o.method,'payment',o.gateway_payment,'order',g.provider_order,
   'total',o.total,'attempts',b.attempts,'review',g.review,'request',r.id,'amount',r.amount,'status',r.status,
   'refund',r.provider_id,'expected',o.total-r.expected,'recent',r.created_at>statement_timestamp()-interval '20 minutes')
 FROM leased b JOIN identity.cash_orders o USING(shop_id,reference) JOIN identity.gateway_orders g USING(shop_id,reference)
 LEFT JOIN identity.refunds r ON r.shop_id=b.shop_id AND r.reference=b.reference AND r.status IN ('queued','pending','review')
$$;
CREATE OR REPLACE FUNCTION identity.finance_report(s uuid,skip_rows integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; job text; result jsonb;
BEGIN
 SELECT role INTO job FROM identity.memberships WHERE shop_id=s AND user_id=u AND role IN ('owner','accountant') FOR SHARE;
 IF NOT FOUND OR skip_rows<0 THEN RETURN NULL; END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'finance.read');
 WITH rows AS (
 SELECT o.reference,o.total,o.received_at,o.method,o.cancelled_at IS NOT NULL AS cancelled,
  coalesce(f.paid,0) AS refunded,coalesce(f.held,0) AS reserved,b.fee,b.tax,b.checked_at,
  f.latest,coalesce(p.settled,0) AS settled,
  CASE WHEN g.review THEN 'gateway_review' WHEN p.issue IS NOT NULL THEN p.issue
    WHEN b.issue IS NOT NULL THEN b.issue
    WHEN o.method IN ('upi','card') AND b.checked_at IS NULL THEN 'verification_due'
    WHEN o.method IN ('upi','card') AND b.checked_at<clock_timestamp()-interval '30 minutes' THEN 'check_stale'
    WHEN o.cancelled_at IS NOT NULL AND coalesce(f.paid,0)<o.total THEN 'cash_return_due'
    WHEN f.latest IN ('failed','review') THEN 'refund_'||f.latest
    WHEN o.method IN ('upi','card') AND p.settled IS NULL AND o.received_at<clock_timestamp()-interval '3 days' THEN 'settlement_pending'
  END AS issue
 FROM identity.cash_orders o
 LEFT JOIN identity.books b USING(shop_id,reference)
 LEFT JOIN identity.gateway_orders g USING(shop_id,reference)
 LEFT JOIN LATERAL (
  SELECT sum(amount) FILTER(WHERE status='processed') paid,sum(amount) FILTER(WHERE status IN ('queued','pending','review')) held,
   (array_agg(status ORDER BY created_at DESC))[1] latest FROM identity.refunds WHERE shop_id=s AND reference=o.reference
 ) f ON true
 LEFT JOIN LATERAL (
  SELECT sum(net) FILTER(WHERE settled_at IS NOT NULL AND issue IS NULL) settled,max(issue) issue
  FROM identity.payout_lines WHERE shop_id=s AND reference=o.reference
 ) p ON true
 WHERE o.shop_id=s AND (o.received_at IS NOT NULL OR g.review)
 )
 SELECT jsonb_build_object('role',job,'shop',(SELECT name FROM identity.shops WHERE id=s),
  'sync',(SELECT jsonb_build_object('checked',checked_at,'issue',coalesce(issue,
    CASE WHEN checked_at<clock_timestamp()-interval '35 minutes' THEN 'settlement_check_stale' END))
    FROM identity.recon_runs WHERE shop_id=s),
  'count',count(*),'alerts',count(*) FILTER(WHERE issue IS NOT NULL),
  'gross',coalesce(sum(total) FILTER(WHERE received_at IS NOT NULL),0),
  'cash',coalesce(sum(total-refunded) FILTER(WHERE method='cash'),0),
  'upi',coalesce(sum(total-refunded) FILTER(WHERE method='upi' AND received_at IS NOT NULL),0),
  'card',coalesce(sum(total-refunded) FILTER(WHERE method='card' AND received_at IS NOT NULL),0),
  'external_upi',coalesce(sum(total-refunded) FILTER(WHERE method='external_upi' AND received_at IS NOT NULL),0),
  'external_card',coalesce(sum(total-refunded) FILTER(WHERE method='external_card' AND received_at IS NOT NULL),0),
  'fees',coalesce(sum(fee),0),'refunds',coalesce(sum(refunded),0),'settled',coalesce(sum(settled),0),
  'orders',coalesce((SELECT jsonb_agg(t) FROM (SELECT * FROM rows ORDER BY (issue IS NOT NULL) DESC,received_at DESC,reference LIMIT 40 OFFSET skip_rows) t),'[]'),
  'payouts',coalesce((SELECT jsonb_agg(t) FROM (SELECT right(batch,6) batch_suffix,max(settled_at) settled_at,sum(net) net
    FROM identity.payout_lines WHERE shop_id=s AND settled_at IS NOT NULL AND issue IS NULL GROUP BY batch ORDER BY max(settled_at) DESC LIMIT 30)t),'[]'),
  'journal',coalesce((SELECT jsonb_agg(t) FROM (SELECT reference,kind,posted_at,amount,debit,credit
   FROM identity.journal WHERE shop_id=s ORDER BY posted_at DESC,reference LIMIT 50)t),'[]')
 ) INTO result FROM rows;
 RETURN result;
END $$;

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
  'cursor',coalesce((SELECT revision FROM identity.queue_clock WHERE shop_id=s),0),
  'paid_count',coalesce((SELECT paid FROM identity.queue_clock WHERE shop_id=s),0),
  'orders',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'payment',CASE WHEN method IN ('upi','card') THEN 'test_'||method ELSE method END,
    'parcel',parcel,'counter',counter_label,'reference',reference,'token',token,'day',business_day,'stage',fulfilment,'received',received_at,
    'items',(SELECT jsonb_agg(jsonb_build_object('name',i->>'name','quantity',i->'quantity','category',i->>'category')) FROM jsonb_array_elements(items) i))
    ORDER BY received_at,reference) FROM identity.cash_orders
    WHERE shop_id=s AND token IS NOT NULL AND received_at IS NOT NULL
    AND (method IN ('cash','external_upi','external_card') OR (method IN ('upi','card') AND gateway_state='captured')) AND fulfilment NOT IN ('collected','cancelled')),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION identity.order_closing(s uuid,d date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE start_at timestamptz:=d::timestamp AT TIME ZONE 'Asia/Kolkata';
BEGIN
 PERFORM identity.billing_log(s,'closing:'||d);
 RETURN (SELECT coalesce(jsonb_object_agg(method,amount),'{}') FROM (
   SELECT CASE WHEN o.method IN ('upi','card') THEN 'test_'||o.method ELSE o.method END AS method,
   sum(CASE WHEN kind='refund' THEN -amount ELSE amount END) amount
   FROM identity.journal JOIN identity.cash_orders o USING(shop_id,reference) WHERE shop_id=s AND posted_at>=start_at AND posted_at<start_at+interval '24 hours'
   AND kind IN ('sale','refund') GROUP BY 1) q);
END $$;

CREATE OR REPLACE FUNCTION identity.save_visit(qr uuid,ticket uuid,proof bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; o identity.cash_orders; c uuid;
BEGIN
 SELECT * INTO o FROM identity.cash_orders WHERE link=qr AND attempt=ticket AND recovery=proof
  AND source='qr' AND received_at>clock_timestamp()-interval '24 hours' AND cancelled_at IS NULL
  AND (method IN ('cash','external_upi','external_card') OR (method IN ('upi','card') AND gateway_state='captured')) FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(o.shop_id::text||u::text,710));
 INSERT INTO identity.claimed_visits VALUES(o.shop_id,o.reference,o.received_at+interval '24 hours') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN EXISTS(SELECT FROM identity.visits v JOIN identity.customers a ON a.id=v.customer
   WHERE v.shop_id=o.shop_id AND v.reference=o.reference AND a.subject=u AND a.until_at>clock_timestamp()); END IF;
 DELETE FROM identity.customers WHERE shop_id=o.shop_id AND subject=u AND until_at<=clock_timestamp();
 INSERT INTO identity.customers AS a(shop_id,subject,until_at) VALUES(o.shop_id,u,clock_timestamp()+interval '90 days')
 ON CONFLICT(shop_id,subject) DO UPDATE SET until_at=excluded.until_at,revision=a.revision+1 RETURNING id INTO c;
 INSERT INTO identity.visits VALUES(o.shop_id,c,o.reference,o.received_at);
 INSERT INTO identity.privacy_log(shop_id,subject,kind) VALUES(o.shop_id,u,'visit_saved');
 RETURN true;
END $$;

-- Immutable, owner-only, per-shop IST drawer history. Counts are snapshots,
-- never sales. A correction is another attributed movement or recount.
CREATE TABLE IF NOT EXISTS identity.drawer_entries(
 shop_id uuid REFERENCES identity.shops ON DELETE CASCADE, request uuid NOT NULL,
 actor uuid NOT NULL DEFAULT current_setting('billkart.user_id')::uuid,
 day date NOT NULL, seq integer NOT NULL CHECK(seq>0), recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 kind text NOT NULL CHECK(kind IN ('float','in','out','deposit','count')),
 amount bigint NOT NULL CHECK(amount BETWEEN 0 AND 99999999999 AND (amount>0 OR kind='count')),
 expected bigint NOT NULL, PRIMARY KEY(shop_id,request), UNIQUE(shop_id,day,seq)
);
CREATE UNIQUE INDEX IF NOT EXISTS drawer_float ON identity.drawer_entries(shop_id,day) WHERE kind='float';
ALTER TABLE identity.drawer_entries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS drawer_owner ON identity.drawer_entries;
CREATE POLICY drawer_owner ON identity.drawer_entries FOR ALL TO bk_identity USING (
 EXISTS(SELECT FROM identity.memberships m WHERE m.shop_id=drawer_entries.shop_id AND m.role='owner'
 AND m.user_id=current_setting('billkart.user_id')::uuid));
GRANT SELECT, INSERT(shop_id,request,day,seq,kind,amount,expected) ON identity.drawer_entries TO bk_identity;
COMMIT;
