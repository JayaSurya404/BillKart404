BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.customers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES identity.shops,
 subject uuid NOT NULL, until_at timestamptz NOT NULL, phone bytea, suffix text CHECK(suffix ~ '^[0-9]{2}$'),
 offers boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1,
 UNIQUE(shop_id,subject), UNIQUE(shop_id,id),CHECK((phone IS NULL)=(suffix IS NULL)),CHECK(NOT offers OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS customer_subject ON identity.customers(subject);
CREATE INDEX IF NOT EXISTS customer_expiry ON identity.customers(until_at);
CREATE TABLE IF NOT EXISTS identity.visits(
 shop_id uuid NOT NULL, customer uuid NOT NULL, reference text NOT NULL, visited timestamptz NOT NULL,
 PRIMARY KEY(shop_id,reference),FOREIGN KEY(shop_id,customer) REFERENCES identity.customers(shop_id,id) ON DELETE CASCADE,
 FOREIGN KEY(shop_id,reference) REFERENCES identity.cash_orders(shop_id,reference) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS visits_by_customer ON identity.visits(customer,visited DESC);
CREATE INDEX IF NOT EXISTS visits_by_date ON identity.visits(visited);
-- Keep a short, separate receipt guard after withdrawal, without a customer pointer.
CREATE TABLE IF NOT EXISTS identity.claimed_visits(
 shop_id uuid NOT NULL, reference text NOT NULL, expires timestamptz NOT NULL, PRIMARY KEY(shop_id,reference),
 FOREIGN KEY(shop_id,reference) REFERENCES identity.cash_orders(shop_id,reference) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS claimed_expiry ON identity.claimed_visits(expires);
CREATE TABLE IF NOT EXISTS identity.privacy_log(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL REFERENCES identity.shops,
 subject uuid NOT NULL, kind text NOT NULL, notice text NOT NULL DEFAULT 'visits-v1',
 profile uuid REFERENCES identity.customers(id) ON DELETE SET NULL,
 stamp timestamptz NOT NULL DEFAULT clock_timestamp(), reviewed timestamptz, resolved timestamptz
);
CREATE INDEX IF NOT EXISTS privacy_by_user ON identity.privacy_log(subject,stamp DESC);
CREATE INDEX IF NOT EXISTS privacy_by_shop ON identity.privacy_log(shop_id,stamp DESC);
CREATE INDEX IF NOT EXISTS privacy_age ON identity.privacy_log(stamp);
ALTER TABLE identity.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.claimed_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.privacy_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.customers,identity.visits,identity.claimed_visits,identity.privacy_log FROM PUBLIC,bk_identity,bk_gateway;

CREATE OR REPLACE FUNCTION identity.save_visit(qr uuid,ticket uuid,proof bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; o identity.cash_orders; c uuid;
BEGIN
 SELECT * INTO o FROM identity.cash_orders WHERE link=qr AND attempt=ticket AND recovery=proof
  AND source='qr' AND received_at>clock_timestamp()-interval '24 hours' AND cancelled_at IS NULL
  AND (method='cash' OR (method='upi' AND gateway_state='captured')) FOR SHARE;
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

CREATE OR REPLACE FUNCTION identity.my_privacy()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH me AS (SELECT current_setting('billkart.user_id')::uuid AS uid)
 SELECT jsonb_build_object('profiles',coalesce((
 SELECT jsonb_agg(jsonb_build_object('id',c.id,'shop',s.name,'revision',c.revision,'until',c.until_at,
  'suffix',c.suffix,'offers',c.offers,'visits',coalesce((SELECT jsonb_agg(v.visited ORDER BY v.visited DESC)
  FROM identity.visits v WHERE v.customer=c.id AND v.visited>statement_timestamp()-interval '90 days'),'[]')) ORDER BY s.name)
 FROM identity.customers c JOIN identity.shops s ON s.id=c.shop_id,me
 WHERE c.subject=me.uid AND c.until_at>statement_timestamp()),'[]'),
 'history',coalesce((SELECT jsonb_agg(e) FROM (SELECT l.id,s.name AS shop,l.kind,l.notice,l.stamp,l.reviewed,l.resolved
 FROM identity.privacy_log l JOIN identity.shops s ON s.id=l.shop_id,me WHERE l.subject=me.uid
 AND (coalesce(l.resolved,l.stamp)>statement_timestamp()-interval '90 days' OR (kind='grievance' AND resolved IS NULL))
 ORDER BY l.stamp DESC LIMIT 200)e),'[]'))
$$;

CREATE OR REPLACE FUNCTION identity.preference(p uuid,rev integer,op text,sealed bytea,tail text,promo boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; c identity.customers;
BEGIN
 SELECT * INTO c FROM identity.customers WHERE id=p AND subject=u AND until_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR (op NOT IN ('opt_out','erase') AND c.revision<>rev) THEN RETURN false; END IF;
 IF op='erase' THEN
  DELETE FROM identity.customers WHERE id=p;
 ELSIF op='phone' AND sealed IS NOT NULL AND tail IS NOT NULL THEN
  UPDATE identity.customers SET phone=sealed,suffix=tail,offers=false,revision=revision+1 WHERE id=p;
 ELSIF op='remove_phone' THEN
  UPDATE identity.customers SET phone=NULL,suffix=NULL,offers=false,revision=revision+1 WHERE id=p;
 ELSIF op='opt_out' OR (op='opt_in' AND promo IS TRUE AND c.phone IS NOT NULL) THEN
  UPDATE identity.customers SET offers=(op='opt_in'),revision=revision+1 WHERE id=p;
 ELSIF op='grievance' THEN
  IF EXISTS(SELECT FROM identity.privacy_log WHERE subject=u AND shop_id=c.shop_id AND kind=op AND resolved IS NULL) THEN RETURN true; END IF;
 ELSIF op<>'access' OR op IS NULL THEN RETURN false;
 END IF;
 INSERT INTO identity.privacy_log(shop_id,subject,kind,profile,resolved) VALUES(c.shop_id,u,op,CASE WHEN op='grievance' THEN p END,
 CASE WHEN op<>'grievance' THEN clock_timestamp() END);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION identity.crm(s uuid,op text,case_id uuid,skip_rows integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND OR op NOT IN ('list','export','review','resolve') OR skip_rows<0 THEN RETURN NULL; END IF;
 IF op='review' THEN
  UPDATE identity.privacy_log SET reviewed=clock_timestamp() WHERE id=case_id AND shop_id=s
   AND kind='grievance' AND reviewed IS NULL;
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
 ELSIF op='resolve' THEN
  UPDATE identity.privacy_log SET resolved=clock_timestamp() WHERE id=case_id AND shop_id=s
   AND kind='grievance' AND reviewed IS NOT NULL AND resolved IS NULL;
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
 END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'crm.'||op||coalesce(':'||case_id::text,''));
 WITH stats AS (
 SELECT c.id,c.suffix,c.offers,count(v.customer) visits,max(v.visited) latest
 FROM identity.customers c LEFT JOIN identity.visits v ON v.customer=c.id AND v.visited>statement_timestamp()-interval '90 days'
 WHERE c.shop_id=s AND c.until_at>statement_timestamp() GROUP BY c.id
 )
 SELECT jsonb_build_object('profiles',count(*),'repeat',count(*) FILTER(WHERE visits>=2),
 'recent',count(*) FILTER(WHERE latest>=statement_timestamp()-interval '30 days'),
 'visits',coalesce(sum(visits),0)) ||
 CASE WHEN op='export' THEN '{}'::jsonb ELSE jsonb_build_object(
 'shop',(SELECT name FROM identity.shops WHERE id=s),
 'rows',coalesce((SELECT jsonb_agg(r) FROM (SELECT id,suffix,offers,visits,latest FROM stats
 ORDER BY latest DESC NULLS LAST,id LIMIT 40 OFFSET skip_rows)r),'[]'),
 'cases',coalesce((SELECT jsonb_agg(q) FROM (SELECT l.id,l.stamp,l.reviewed,l.resolved,c.id AS profile
 FROM identity.privacy_log l LEFT JOIN identity.customers c ON c.shop_id=s AND c.id=l.profile AND c.until_at>statement_timestamp()
 WHERE l.shop_id=s AND l.kind='grievance' AND (l.resolved IS NULL OR l.resolved>statement_timestamp()-interval '90 days')
 ORDER BY (l.resolved IS NOT NULL),l.stamp LIMIT 100)q),'[]')) END INTO result FROM stats;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION identity.purge_crm() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 DELETE FROM identity.customers WHERE id IN (SELECT id FROM identity.customers WHERE until_at<=clock_timestamp() LIMIT 250 FOR UPDATE SKIP LOCKED);
 DELETE FROM identity.visits WHERE ctid IN (SELECT ctid FROM identity.visits WHERE visited<=clock_timestamp()-interval '90 days' LIMIT 500 FOR UPDATE SKIP LOCKED);
 DELETE FROM identity.claimed_visits WHERE ctid IN (SELECT ctid FROM identity.claimed_visits WHERE expires<=clock_timestamp() LIMIT 500 FOR UPDATE SKIP LOCKED);
 DELETE FROM identity.privacy_log WHERE id IN (SELECT id FROM identity.privacy_log WHERE (kind<>'grievance' OR resolved IS NOT NULL)
 AND coalesce(resolved,stamp)<=clock_timestamp()-interval '90 days' LIMIT 500 FOR UPDATE SKIP LOCKED);
END $$;
REVOKE ALL ON FUNCTION identity.save_visit(uuid,uuid,bytea),identity.my_privacy(),identity.preference(uuid,integer,text,bytea,text,boolean),identity.crm(uuid,text,uuid,integer),identity.purge_crm() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.save_visit(uuid,uuid,bytea),identity.my_privacy(),identity.preference(uuid,integer,text,bytea,text,boolean),identity.crm(uuid,text,uuid,integer),identity.purge_crm() TO bk_identity;
COMMIT;
