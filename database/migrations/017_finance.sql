BEGIN;
SELECT pg_advisory_xact_lock(428101);

CREATE TABLE IF NOT EXISTS identity.books(
 shop_id uuid NOT NULL, reference text NOT NULL,
 checked_at timestamptz, provider_refunded bigint, fee bigint, tax bigint, issue text,
 due timestamptz DEFAULT clock_timestamp(), lease uuid, attempts integer NOT NULL DEFAULT 0,
 PRIMARY KEY(shop_id,reference),
 FOREIGN KEY(shop_id,reference) REFERENCES identity.cash_orders ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS books_due ON identity.books(shop_id,due);
CREATE TABLE IF NOT EXISTS identity.refunds(
 id uuid PRIMARY KEY, shop_id uuid NOT NULL, reference text NOT NULL,
 actor uuid NOT NULL, amount bigint NOT NULL CHECK(amount>0), reason text NOT NULL,
 expected bigint NOT NULL, status text NOT NULL CHECK(status IN ('queued','pending','processed','failed','review')),
 provider_id text UNIQUE, created_at timestamptz DEFAULT clock_timestamp(), updated_at timestamptz DEFAULT clock_timestamp(),
 FOREIGN KEY(shop_id,reference) REFERENCES identity.cash_orders ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS order_refunds ON identity.refunds(shop_id,reference);
CREATE UNIQUE INDEX IF NOT EXISTS one_unfinished ON identity.refunds(shop_id,reference)
 WHERE status IN ('queued','pending','review');
CREATE TABLE IF NOT EXISTS identity.journal(
 shop_id uuid NOT NULL, reference text NOT NULL, kind text NOT NULL, entry_key text NOT NULL,
 amount bigint NOT NULL CHECK(amount>0), debit text NOT NULL, credit text NOT NULL CHECK(credit<>debit),
 posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(shop_id,reference,kind,entry_key),
 FOREIGN KEY(shop_id,reference) REFERENCES identity.cash_orders ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS journal_date ON identity.journal(shop_id,posted_at DESC);
CREATE TABLE IF NOT EXISTS identity.payout_lines(
 shop_id uuid NOT NULL, reference text NOT NULL, entity text NOT NULL, kind text NOT NULL,
 batch text, net bigint NOT NULL, settled_at timestamptz, issue text,
 PRIMARY KEY(shop_id,entity,kind),
 FOREIGN KEY(shop_id,reference) REFERENCES identity.cash_orders ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS identity.recon_runs(
 shop_id uuid PRIMARY KEY REFERENCES identity.shops ON DELETE CASCADE, checked_at timestamptz, issue text
);
ALTER TABLE identity.books ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.payout_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.recon_runs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION identity.post_sale() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO identity.journal(shop_id,reference,kind,entry_key,amount,debit,credit,posted_at)
 VALUES(NEW.shop_id,NEW.reference,'sale','sale',NEW.total,
  CASE NEW.method WHEN 'cash' THEN 'drawer' ELSE 'gateway' END,'sales',NEW.received_at);
 IF NEW.method='upi' THEN INSERT INTO identity.books(shop_id,reference) VALUES(NEW.shop_id,NEW.reference); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.post_sale() FROM PUBLIC;
CREATE OR REPLACE TRIGGER post_sale AFTER UPDATE OF received_at ON identity.cash_orders
 FOR EACH ROW WHEN (OLD.received_at IS NULL AND NEW.received_at IS NOT NULL) EXECUTE FUNCTION identity.post_sale();
INSERT INTO identity.journal(shop_id,reference,kind,entry_key,amount,debit,credit,posted_at)
 SELECT shop_id,reference,'sale','sale',total,CASE method WHEN 'cash' THEN 'drawer' ELSE 'gateway' END,'sales',received_at
 FROM identity.cash_orders WHERE received_at IS NOT NULL ON CONFLICT DO NOTHING;
INSERT INTO identity.books(shop_id,reference)
 SELECT shop_id,reference FROM identity.cash_orders WHERE gateway_state='captured' ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION identity.reserve_refund(s uuid,ref text,k uuid,n bigint,balance bigint,reason_code text,method_name text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; o identity.cash_orders; r identity.refunds; used bigint; outcome text;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO o FROM identity.cash_orders WHERE shop_id=s AND reference=ref AND method=method_name AND received_at IS NOT NULL FOR UPDATE;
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
 IF o.method='upi' THEN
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
 SELECT jsonb_build_object('lease',b.lease,'reference',b.reference,'payment',o.gateway_payment,'order',g.provider_order,
   'total',o.total,'attempts',b.attempts,'review',g.review,'request',r.id,'amount',r.amount,'status',r.status,
   'refund',r.provider_id,'expected',o.total-r.expected,'recent',r.created_at>statement_timestamp()-interval '20 minutes')
 FROM leased b JOIN identity.cash_orders o USING(shop_id,reference) JOIN identity.gateway_orders g USING(shop_id,reference)
 LEFT JOIN identity.refunds r ON r.shop_id=b.shop_id AND r.reference=b.reference AND r.status IN ('queued','pending','review')
$$;
CREATE OR REPLACE FUNCTION identity.finance_finish(s uuid,ref text,job uuid,fee_paid bigint,tax_paid bigint,
 refunded bigint,problem text,k uuid,rid text,outcome text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b identity.books; r identity.refunds; paid bigint; delay interval;
BEGIN
 SELECT * INTO b FROM identity.books WHERE shop_id=s AND reference=ref AND lease=job FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF k IS NOT NULL THEN
  SELECT * INTO STRICT r FROM identity.refunds WHERE shop_id=s AND reference=ref AND id=k FOR UPDATE;
  IF r.status IN ('processed','failed') OR (r.provider_id IS NOT NULL AND r.provider_id IS DISTINCT FROM rid) THEN RETURN; END IF;
  IF outcome IN ('processed','failed','pending') AND rid IS NULL THEN RAISE EXCEPTION 'Missing refund binding'; END IF;
  UPDATE identity.refunds SET status=outcome,provider_id=rid,updated_at=clock_timestamp() WHERE id=k;
  IF outcome='processed' THEN
   INSERT INTO identity.journal(shop_id,reference,kind,entry_key,amount,debit,credit)
    VALUES(s,ref,'refund',k::text,r.amount,'returns','gateway');
  END IF;
 END IF;
 IF fee_paid IS NOT NULL AND b.fee IS NOT NULL AND fee_paid<>b.fee THEN problem:='fee_changed'; END IF;
 IF fee_paid>0 AND b.fee IS NULL THEN
  INSERT INTO identity.journal(shop_id,reference,kind,entry_key,amount,debit,credit)
   VALUES(s,ref,'fee','fee',fee_paid,'fees','gateway');
 END IF;
 SELECT coalesce(sum(amount),0) INTO paid FROM identity.refunds WHERE shop_id=s AND reference=ref AND status='processed';
 IF problem IS NULL AND refunded IS DISTINCT FROM paid THEN problem:='refund_mismatch'; END IF;
 delay:=CASE WHEN b.attempts>=8 THEN interval '15 minutes' WHEN outcome IN ('queued','pending') OR problem IS NOT NULL
  THEN interval '20 seconds' ELSE interval '10 minutes' END;
 UPDATE identity.books SET lease=NULL,checked_at=clock_timestamp(),due=clock_timestamp()+delay,
  attempts=CASE WHEN problem IS NULL AND coalesce(outcome,'') NOT IN ('queued','pending') THEN 0 ELSE attempts END,
  fee=coalesce(fee,fee_paid),tax=coalesce(tax,tax_paid),provider_refunded=coalesce(refunded,provider_refunded),issue=problem
  WHERE shop_id=s AND reference=ref;
END $$;

-- Import only lines that can be tied to a local provider payment or refund.
CREATE OR REPLACE FUNCTION identity.payout_sync(s uuid,lines jsonb,problem text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x record; ref text; expected bigint; err text; value bigint;
BEGIN
 FOR x IN SELECT * FROM jsonb_to_recordset(lines) t(entity text,kind text,payment text,batch text,
   amount bigint,credit bigint,debit bigint,fee bigint,settled boolean,stamp bigint,hold boolean)
 LOOP
  IF x.kind='refund' THEN
   SELECT reference,amount INTO ref,expected FROM identity.refunds WHERE shop_id=s AND provider_id=x.entity AND status='processed';
  ELSE
   SELECT reference,total INTO ref,expected FROM identity.cash_orders WHERE shop_id=s AND gateway_payment=
    CASE WHEN x.kind='payment' THEN x.entity ELSE x.payment END;
  END IF;
  IF ref IS NULL THEN CONTINUE; END IF;
  value:=x.credit-x.debit;
  err:=CASE WHEN x.kind IN ('transfer','reversal') THEN 'transfer_review'
   WHEN x.amount IS DISTINCT FROM expected OR value IS DISTINCT FROM
     (CASE WHEN x.kind='refund' THEN -expected ELSE expected END)-x.fee THEN 'settlement_mismatch'
   WHEN x.hold THEN 'on_hold' WHEN x.settled AND (x.batch IS NULL OR x.stamp IS NULL) THEN 'missing_batch' END;
  INSERT INTO identity.payout_lines AS l(shop_id,reference,entity,kind,batch,net,settled_at,issue)
   VALUES(s,ref,x.entity,x.kind,x.batch,value,CASE WHEN x.settled THEN to_timestamp(x.stamp) END,err)
   ON CONFLICT(shop_id,entity,kind) DO UPDATE SET
    issue=CASE WHEN l.settled_at IS NOT NULL AND (l.net<>excluded.net OR l.batch IS DISTINCT FROM excluded.batch
      OR excluded.settled_at IS NULL) THEN 'settlement_changed' ELSE excluded.issue END,
    batch=CASE WHEN l.settled_at IS NULL THEN excluded.batch ELSE l.batch END,
    net=CASE WHEN l.settled_at IS NULL THEN excluded.net ELSE l.net END,
    settled_at=coalesce(l.settled_at,excluded.settled_at)
   RETURNING issue INTO err;
  IF err IS NULL AND x.settled AND value<>0 THEN
   INSERT INTO identity.journal(shop_id,reference,kind,entry_key,amount,debit,credit)
    VALUES(s,ref,'settlement',x.entity,abs(value),CASE WHEN value>0 THEN 'bank' ELSE 'gateway' END,
     CASE WHEN value>0 THEN 'gateway' ELSE 'bank' END) ON CONFLICT DO NOTHING;
  END IF;
 END LOOP;
 INSERT INTO identity.recon_runs VALUES(s,clock_timestamp(),problem) ON CONFLICT(shop_id)
  DO UPDATE SET checked_at=excluded.checked_at,issue=excluded.issue;
END $$;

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
    WHEN o.method='upi' AND b.checked_at IS NULL THEN 'verification_due'
    WHEN o.method='upi' AND b.checked_at<clock_timestamp()-interval '30 minutes' THEN 'check_stale'
    WHEN o.cancelled_at IS NOT NULL AND coalesce(f.paid,0)<o.total THEN 'cash_return_due'
    WHEN f.latest IN ('failed','review') THEN 'refund_'||f.latest
    WHEN o.method='upi' AND p.settled IS NULL AND o.received_at<clock_timestamp()-interval '3 days' THEN 'settlement_pending'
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
  'fees',coalesce(sum(fee),0),'refunds',coalesce(sum(refunded),0),'settled',coalesce(sum(settled),0),
  'orders',coalesce((SELECT jsonb_agg(t) FROM (SELECT * FROM rows ORDER BY (issue IS NOT NULL) DESC,received_at DESC,reference LIMIT 40 OFFSET skip_rows) t),'[]'),
  'payouts',coalesce((SELECT jsonb_agg(t) FROM (SELECT right(batch,6) batch_suffix,max(settled_at) settled_at,sum(net) net
    FROM identity.payout_lines WHERE shop_id=s AND settled_at IS NOT NULL AND issue IS NULL GROUP BY batch ORDER BY max(settled_at) DESC LIMIT 30)t),'[]'),
  'journal',coalesce((SELECT jsonb_agg(t) FROM (SELECT reference,kind,posted_at,amount,debit,credit
   FROM identity.journal WHERE shop_id=s ORDER BY posted_at DESC,reference LIMIT 50)t),'[]')
 ) INTO result FROM rows;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION identity.finance_report(uuid,integer),
 identity.reserve_refund(uuid,text,uuid,bigint,bigint,text,text),
 identity.payout_sync(uuid,jsonb,text),identity.finance_claim(uuid),
 identity.finance_finish(uuid,text,uuid,bigint,bigint,bigint,text,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.finance_report(uuid,integer),identity.reserve_refund(uuid,text,uuid,bigint,bigint,text,text) TO bk_identity;
GRANT EXECUTE ON FUNCTION identity.payout_sync(uuid,jsonb,text),identity.finance_claim(uuid),
 identity.finance_finish(uuid,text,uuid,bigint,bigint,bigint,text,uuid,text,text) TO bk_gateway;
CREATE OR REPLACE FUNCTION identity.cash_view(o identity.cash_orders)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('returned',coalesce((SELECT sum(r.amount) FROM identity.refunds r
 WHERE r.shop_id=o.shop_id AND r.reference=o.reference AND r.status='processed'),0),'source',o.source,'method',o.method,'gateway',o.gateway_state,'cancelled',o.cancelled_at,'parcel',o.parcel,'fee',o.fee,'saving',o.saving,
 'has_pickup',o.pickup IS NOT NULL,'counter',o.counter_label,'reference',o.reference,'total',o.total,'items',o.items,
 'expires',o.expires_at,'received',o.received_at,'tender',o.tender,'change',o.change_due,
 'token',o.token,'day',o.business_day,'stage',o.fulfilment,
 'status',CASE WHEN o.received_at IS NOT NULL THEN 'paid'
 WHEN o.cancelled_at IS NOT NULL THEN 'cancelled' WHEN o.expires_at<=clock_timestamp() THEN 'expired' ELSE 'unpaid' END)
$$;

-- Late capture notifications for a known payment must not flag a legitimate refund as a second charge.
CREATE OR REPLACE FUNCTION identity.already_booked(s uuid,p text,pid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM identity.gateway_orders g JOIN identity.cash_orders o USING(shop_id,reference)
 WHERE g.shop_id=s AND g.provider_order=p AND o.gateway_payment=pid AND o.gateway_state='captured')
$$;
REVOKE ALL ON FUNCTION identity.already_booked(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.already_booked(uuid,text,text) TO bk_gateway;
COMMIT;
