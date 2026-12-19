BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.campaigns(
 id uuid PRIMARY KEY, shop uuid NOT NULL REFERENCES identity.shops ON DELETE CASCADE,
 creator uuid NOT NULL, template text NOT NULL CHECK(template ~ '^[a-z0-9_]{1,80}$'),
 scheduled timestamptz NOT NULL, cap integer NOT NULL CHECK(cap BETWEEN 1 AND 1000),
 status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','approved','rejected','reserved','stopped','expired')),
 reviewed_by uuid, created timestamptz NOT NULL DEFAULT clock_timestamp(),
 unit_price integer, grant_source text REFERENCES identity.credit_entries(source), held integer NOT NULL DEFAULT 0 CHECK(held>=0),
 UNIQUE(shop,id),CHECK((status='reserved')=(held>0))
);
CREATE INDEX IF NOT EXISTS campaign_shop_date ON identity.campaigns(shop,created DESC,id);
CREATE INDEX IF NOT EXISTS campaign_holds ON identity.campaigns(grant_source) WHERE held>0;
CREATE TABLE IF NOT EXISTS identity.campaign_policy(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), stopped boolean NOT NULL DEFAULT false,
 price integer CHECK(price BETWEEN 1 AND 100000)
);
INSERT INTO identity.campaign_policy(singleton) VALUES(true) ON CONFLICT DO NOTHING;
-- No runtime grants to manufacture verification, approve template bindings or set prices.
CREATE TABLE IF NOT EXISTS identity.marketing_templates(
 shop uuid REFERENCES identity.shops ON DELETE CASCADE, name text, approved_until timestamptz NOT NULL,
 PRIMARY KEY(shop,name)
);
CREATE TABLE IF NOT EXISTS identity.marketing_consent(
 shop uuid, customer uuid, revision integer NOT NULL, verified_until timestamptz NOT NULL,
 last_sent timestamptz, PRIMARY KEY(shop,customer),
 FOREIGN KEY(shop,customer) REFERENCES identity.customers(shop_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS identity.campaign_audience(
 shop uuid NOT NULL, campaign uuid NOT NULL, customer uuid NOT NULL, revision integer NOT NULL,
 PRIMARY KEY(campaign,customer), FOREIGN KEY(shop,campaign) REFERENCES identity.campaigns(shop,id) ON DELETE CASCADE,
 FOREIGN KEY(shop,customer) REFERENCES identity.customers(shop_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS audience_member ON identity.campaign_audience(shop,customer);
ALTER TABLE identity.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.campaign_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.marketing_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.marketing_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.campaign_audience ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.campaigns,identity.campaign_policy,identity.marketing_templates,identity.marketing_consent,identity.campaign_audience FROM PUBLIC,bk_identity,bk_gateway;

-- Any change of CRM revision invalidates the verified destination.
CREATE OR REPLACE FUNCTION identity.release_marketing() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 DELETE FROM identity.campaign_audience WHERE shop=OLD.shop_id AND customer=OLD.id;
 DELETE FROM identity.marketing_consent WHERE shop=OLD.shop_id AND customer=OLD.id;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.release_marketing() FROM PUBLIC;
CREATE OR REPLACE TRIGGER marketing_withdraw BEFORE UPDATE OF revision,offers,phone OR DELETE ON identity.customers
 FOR EACH ROW EXECUTE FUNCTION identity.release_marketing();

CREATE OR REPLACE FUNCTION identity.campaign_hours(t timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT (t AT TIME ZONE 'Asia/Kolkata')::time >= '09:00' AND (t AT TIME ZONE 'Asia/Kolkata')::time < '20:00'
$$;

CREATE OR REPLACE FUNCTION identity.marketable(s uuid,at_time timestamptz)
RETURNS TABLE(customer uuid,revision integer) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT c.id,c.revision FROM identity.customers c JOIN identity.marketing_consent v
 ON v.shop=c.shop_id AND v.customer=c.id AND v.revision=c.revision
 WHERE c.shop_id=s AND c.offers AND c.phone IS NOT NULL AND c.until_at>at_time AND v.verified_until>at_time
 AND (v.last_sent IS NULL OR v.last_sent<=at_time-interval '7 days')
$$;
REVOKE ALL ON FUNCTION identity.marketable(uuid,timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION identity.campaign_control(s uuid,op text,k uuid,tmpl text,run_at timestamptz,n integer,skip_rows integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; admin boolean:=s IS NULL;
 policy identity.campaign_policy; c identity.campaigns; g identity.credit_entries;
 campaign_now timestamptz; units integer; available integer:=0; eligible integer; result jsonb;
BEGIN
 IF admin THEN
  PERFORM FROM identity.administrators WHERE user_id=u FOR SHARE;
  IF NOT FOUND OR current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2' THEN RETURN NULL; END IF;
 ELSE
  PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 IF skip_rows IS NULL OR skip_rows NOT BETWEEN 0 AND 1000000 THEN RETURN NULL; END IF;
 IF op IN ('halt','resume') AND admin THEN
  UPDATE identity.campaign_policy SET stopped=(op='halt') WHERE singleton;
  IF op='halt' THEN
   UPDATE identity.campaigns SET status='stopped',held=0 WHERE status IN ('approved','reserved','requested');
   DELETE FROM identity.campaign_audience;
  END IF;
 ELSE
  PERFORM FROM identity.campaign_policy WHERE singleton FOR SHARE;
 END IF;
 SELECT * INTO STRICT policy FROM identity.campaign_policy WHERE singleton;
 IF NOT admin THEN
  PERFORM FROM identity.shops WHERE id=s FOR UPDATE;
  PERFORM FROM identity.subscriptions WHERE shop=s AND NOT closed FOR UPDATE;
 END IF;
 campaign_now:=clock_timestamp();
 IF NOT admin THEN
  SELECT e.* INTO g FROM identity.credit_entries e JOIN identity.subscriptions r ON r.id=e.subscription AND r.shop=e.shop
  JOIN identity.plans p ON p.id=r.plan
  WHERE e.shop=s AND e.period_start<=campaign_now AND e.period_end>campaign_now
   AND identity.access_phase(r,p,campaign_now) IN ('trial','active') AND NOT r.delayed
  ORDER BY e.period_start DESC LIMIT 1 FOR UPDATE OF e;
  UPDATE identity.campaigns SET status='expired',held=0 WHERE shop=s AND
   ((status IN ('requested','approved','reserved') AND scheduled<=campaign_now)
   OR (status='reserved' AND grant_source IS DISTINCT FROM g.source));
  DELETE FROM identity.campaign_audience a USING identity.campaigns x WHERE a.shop=s AND a.campaign=x.id AND x.status<>'reserved';
  DELETE FROM identity.campaign_audience a USING identity.campaigns x WHERE x.shop=s AND a.campaign=x.id
    AND NOT EXISTS(SELECT FROM identity.marketable(s,x.scheduled) m WHERE m.customer=a.customer AND m.revision=a.revision);
  WITH counts AS (SELECT x.id,count(a.customer) AS remaining FROM identity.campaigns x
    LEFT JOIN identity.campaign_audience a ON x.id=a.campaign WHERE x.shop=s AND x.status='reserved' GROUP BY x.id)
  UPDATE identity.campaigns x SET held=q.remaining*x.unit_price,status=CASE WHEN q.remaining=0 THEN 'stopped' ELSE 'reserved' END
  FROM counts q WHERE x.id=q.id AND x.held<>q.remaining*x.unit_price;
  SELECT greatest(0,coalesce(g.units,0)-coalesce(sum(held),0)) INTO available FROM identity.campaigns WHERE grant_source=g.source;
  SELECT count(*) INTO eligible FROM identity.marketable(s,campaign_now);
 END IF;
 IF op='request' AND NOT admin THEN
  IF policy.stopped OR run_at IS NULL OR run_at<=campaign_now OR run_at>campaign_now+interval '30 days' OR NOT identity.campaign_hours(run_at)
   OR tmpl IS NULL OR n IS NULL OR k IS NULL THEN RETURN '{"conflict":true}'; END IF;
  INSERT INTO identity.campaigns(id,shop,creator,template,scheduled,cap) VALUES(k,s,u,tmpl,run_at,n) ON CONFLICT DO NOTHING;
  IF NOT FOUND AND NOT EXISTS(SELECT FROM identity.campaigns WHERE id=k AND shop=s AND creator=u AND template=tmpl AND scheduled=run_at AND cap=n)
   THEN RETURN '{"conflict":true}'; END IF;
 ELSIF op IN ('approve','reject','stop','reserve') THEN
  SELECT * INTO c FROM identity.campaigns WHERE id=k AND (admin OR shop=s) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF op='stop' AND c.status IN ('requested','approved','reserved') THEN
   UPDATE identity.campaigns SET status='stopped',held=0 WHERE id=k;
   DELETE FROM identity.campaign_audience WHERE campaign=k;
  ELSIF admin AND op IN ('approve','reject') AND c.creator<>u AND c.status='requested' AND c.scheduled>campaign_now AND NOT policy.stopped THEN
   UPDATE identity.campaigns SET status=CASE WHEN op='approve' THEN 'approved' ELSE 'rejected' END, reviewed_by=u WHERE id=k;
  ELSIF NOT admin AND op='reserve' AND c.status='approved' AND NOT policy.stopped AND policy.price IS NOT NULL
    AND c.scheduled>campaign_now AND c.scheduled<g.period_end AND identity.campaign_hours(c.scheduled)
    AND EXISTS(SELECT FROM identity.marketing_templates WHERE shop=s AND name=c.template AND approved_until>c.scheduled)
    AND EXISTS(SELECT FROM identity.subscriptions WHERE id=g.subscription AND until_at>c.scheduled) THEN
   INSERT INTO identity.campaign_audience(shop,campaign,customer,revision)
   SELECT s,k,m.customer,m.revision FROM identity.marketable(s,c.scheduled) m
   WHERE NOT EXISTS(SELECT FROM identity.campaign_audience a JOIN identity.campaigns x ON x.id=a.campaign
     WHERE a.shop=s AND a.customer=m.customer AND x.status='reserved' AND abs(extract(epoch FROM x.scheduled-c.scheduled))<604800)
   ORDER BY m.customer LIMIT c.cap;
   GET DIAGNOSTICS units=ROW_COUNT;
   units:=units*policy.price;
   IF units=0 OR units>available THEN
    DELETE FROM identity.campaign_audience WHERE campaign=k;
    RETURN '{"conflict":true}';
   END IF;
   UPDATE identity.campaigns SET status='reserved',unit_price=policy.price,held=units,grant_source=g.source WHERE id=k;
   available:=available-units;
  ELSE RETURN '{"conflict":true}'; END IF;
 ELSIF op<>'list' AND NOT (admin AND op IN ('halt','resume')) THEN RETURN NULL; END IF;
 INSERT INTO identity.plan_audit(actor,action) VALUES(u,'campaign.'||op||':'||coalesce(k::text,s::text,'global'));
 SELECT jsonb_build_object('halted',policy.stopped,'price',policy.price,'eligible',eligible,'available',available,
  'rows',coalesce(jsonb_agg(q ORDER BY q.created DESC,q.id),'[]')) INTO result FROM (
  SELECT x.id,b.name AS shop,x.template,x.scheduled,x.cap,x.created,
    CASE WHEN x.scheduled<=campaign_now AND x.status IN ('requested','approved','reserved') THEN 'expired' ELSE x.status END AS status,
    CASE WHEN x.scheduled<=campaign_now THEN 0 ELSE x.held END AS held
  FROM identity.campaigns x JOIN identity.shops b ON b.id=x.shop WHERE admin OR x.shop=s
  ORDER BY x.created DESC,x.id LIMIT 25 OFFSET skip_rows) q;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION identity.campaign_control(uuid,text,uuid,text,timestamptz,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.campaign_control(uuid,text,uuid,text,timestamptz,integer,integer) TO bk_identity;
COMMIT;
