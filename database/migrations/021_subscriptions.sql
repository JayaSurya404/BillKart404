BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.plan_audit(actor uuid NOT NULL,action text NOT NULL,stamp timestamptz DEFAULT now());
ALTER TABLE identity.plan_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.plan_audit FROM PUBLIC,bk_identity,bk_gateway;
CREATE TABLE IF NOT EXISTS identity.plans(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 48),
 paise integer NOT NULL CHECK(paise BETWEEN 0 AND 10000000),
 trial integer NOT NULL CHECK(trial BETWEEN 0 AND 90),
 grace integer NOT NULL CHECK(grace BETWEEN 0 AND 14),
 credits integer NOT NULL CHECK(credits BETWEEN 0 AND 100000),
 profiles boolean NOT NULL, exports boolean NOT NULL,
 provider text UNIQUE CHECK(provider ~ '^plan_[A-Za-z0-9]{1,40}$'), retired boolean NOT NULL DEFAULT false,
 CHECK((provider IS NULL AND paise=0 AND trial>0) OR (provider IS NOT NULL AND paise>0))
);
-- Development fixture, never auto-enrolled.
INSERT INTO identity.plans VALUES ('00000000-0000-4000-8000-000000000011','Local CRM trial',0,7,0,20,true,true,NULL,false)
 ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS identity.subscriptions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop uuid NOT NULL REFERENCES identity.shops,
 plan uuid NOT NULL REFERENCES identity.plans, phase text NOT NULL CHECK(phase IN
 ('trial','queued','creating','created','authenticated','active','pending','halted','cancelled','completed','expired','paused','review')),
 provider text UNIQUE, trial boolean NOT NULL, until_at timestamptz, closed boolean NOT NULL DEFAULT false,
 cancelling boolean NOT NULL DEFAULT false, due timestamptz DEFAULT now(), lease uuid, leased_until timestamptz,
 checked timestamptz, delayed boolean NOT NULL DEFAULT false, UNIQUE(shop,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_subscription ON identity.subscriptions(shop) WHERE NOT closed;
CREATE UNIQUE INDEX IF NOT EXISTS one_trial ON identity.subscriptions(shop) WHERE trial;
CREATE INDEX IF NOT EXISTS subscription_due ON identity.subscriptions(due) WHERE NOT closed AND NOT trial;
CREATE TABLE IF NOT EXISTS identity.credit_entries(
 shop uuid NOT NULL, subscription uuid NOT NULL, source text PRIMARY KEY, payment text UNIQUE,
 period_start timestamptz NOT NULL, period_end timestamptz NOT NULL, units integer NOT NULL CHECK(units>=0),
 stamp timestamptz DEFAULT now(), UNIQUE(subscription,period_start), FOREIGN KEY(shop,subscription) REFERENCES identity.subscriptions(shop,id),
 CHECK(period_end>period_start)
);
CREATE TABLE IF NOT EXISTS identity.subscription_hooks(event_hash bytea PRIMARY KEY, subscription uuid REFERENCES identity.subscriptions, stamp timestamptz DEFAULT now());
ALTER TABLE identity.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.credit_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.subscription_hooks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.plans,identity.subscriptions,identity.credit_entries,identity.subscription_hooks FROM PUBLIC,bk_identity,bk_gateway;

CREATE OR REPLACE FUNCTION identity.plan_admin(op text,body jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; target uuid;
BEGIN
 PERFORM FROM identity.administrators WHERE user_id=u FOR SHARE;
 IF NOT FOUND OR current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2' THEN RETURN NULL; END IF;
 IF op='publish' THEN
  INSERT INTO identity.plans(name,paise,trial,grace,credits,profiles,exports,provider)
  SELECT name,paise,trial,grace,credits,profiles,exports,provider FROM jsonb_populate_record(NULL::identity.plans,body)
  RETURNING id INTO target;
 ELSIF op='retire' THEN
  UPDATE identity.plans SET retired=true WHERE id=(body->>'id')::uuid AND NOT retired AND id<>'00000000-0000-4000-8000-000000000011' RETURNING id INTO target;
  IF NOT FOUND THEN RETURN NULL; END IF;
 ELSIF op<>'list' THEN RETURN NULL; END IF;
 INSERT INTO identity.plan_audit(actor,action) VALUES(u,'plans.'||op||coalesce(':'||target::text,''));
 RETURN jsonb_build_object('plans',coalesce((SELECT jsonb_agg(p ORDER BY name,id) FROM identity.plans p WHERE NOT retired),'[]'));
END $$;

CREATE OR REPLACE FUNCTION identity.access_phase(r identity.subscriptions,p identity.plans,t timestamptz)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN r.closed OR r.cancelling THEN 'starter'
 WHEN r.phase='trial' AND r.until_at>t THEN 'trial'
 WHEN r.phase IN ('active','completed','pending') AND r.until_at>t THEN 'active'
 WHEN r.phase='pending' AND r.until_at+p.grace*interval '24 hours'>t THEN 'grace'
 ELSE 'starter' END
$$;

CREATE OR REPLACE FUNCTION identity.subscription(s uuid,op text,target uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; r identity.subscriptions; p identity.plans;
 t timestamptz; access text; used boolean;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM identity.shops WHERE id=s FOR UPDATE;
 t:=clock_timestamp();
 UPDATE identity.subscriptions SET closed=true WHERE shop=s AND NOT closed AND (trial OR phase='completed') AND until_at<=t;
 SELECT * INTO r FROM identity.subscriptions WHERE shop=s AND NOT closed FOR UPDATE;
 SELECT EXISTS(SELECT FROM identity.subscriptions WHERE shop=s AND trial) INTO used;
 IF op IN ('trial','subscribe') THEN
  SELECT * INTO p FROM identity.plans WHERE id=target AND NOT retired FOR SHARE;
  IF NOT FOUND OR r.id IS NOT NULL OR (op='trial' AND (used OR p.trial=0)) OR (op='subscribe' AND p.provider IS NULL)
   THEN RETURN '{"conflict":true}'; END IF;
  INSERT INTO identity.subscriptions(shop,plan,phase,trial,until_at)
   VALUES(s,target,CASE WHEN op='trial' THEN 'trial' ELSE 'queued' END,op='trial',
   CASE WHEN op='trial' THEN t+p.trial*interval '24 hours' END) RETURNING * INTO r;
  IF r.trial THEN
   used:=true;
   INSERT INTO identity.credit_entries(shop,subscription,source,period_start,period_end,units)
    VALUES(s,r.id,'trial:'||r.id,t,r.until_at,p.credits);
  END IF;
 ELSIF op='cancel' THEN
  IF r.id IS NULL OR target IS DISTINCT FROM r.id THEN RETURN '{"conflict":true}'; END IF;
  UPDATE identity.subscriptions SET cancelling=true,closed=trial OR phase='queued',due=t WHERE id=r.id RETURNING * INTO r;
 ELSIF op<>'list' THEN RETURN NULL; END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'subscription.'||op||coalesce(':'||r.id::text,''));
 SELECT * INTO p FROM identity.plans WHERE id=r.plan;
 access:=identity.access_phase(r,p,t);
 RETURN jsonb_build_object('access',access,'used',used,'name',CASE WHEN NOT r.closed THEN p.name END,
 'id',CASE WHEN NOT r.closed THEN r.id END,'phase',CASE WHEN NOT r.closed THEN r.phase END,
 'verify_plan',CASE WHEN op='subscribe' THEN p.provider END,
 'verify_price',CASE WHEN op='subscribe' THEN p.paise END,
 'checkout_id',CASE WHEN r.phase='created' AND NOT r.cancelling AND NOT r.closed THEN r.provider END,'delayed',r.delayed,'checked',r.checked,'cancelling',r.cancelling AND NOT r.closed,
 'until',CASE WHEN NOT r.closed THEN r.until_at+CASE WHEN access='grace' THEN p.grace ELSE 0 END*interval '24 hours' END,
 'credits',CASE WHEN access='starter' THEN 0 ELSE coalesce((SELECT sum(units) FROM identity.credit_entries
 WHERE shop=s AND subscription=r.id AND t>=period_start AND t<period_end),0) END,
 'history',coalesce((SELECT jsonb_agg(e) FROM (SELECT stamp,units,period_end FROM identity.credit_entries WHERE shop=s ORDER BY stamp DESC LIMIT 24)e),'[]'),
 'plans',coalesce((SELECT jsonb_agg((to_jsonb(q)-'provider')||jsonb_build_object('paid',q.provider IS NOT NULL) ORDER BY paise,name)
 FROM identity.plans q WHERE NOT retired),'[]'));
END $$;

CREATE OR REPLACE FUNCTION identity.subscription_wake(s uuid,sub text,digest bytea) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target uuid;
BEGIN
 INSERT INTO identity.subscription_hooks(event_hash,subscription) SELECT digest,id FROM identity.subscriptions
 WHERE shop=s AND provider=sub AND NOT closed ON CONFLICT DO NOTHING RETURNING subscription INTO target;
 UPDATE identity.subscriptions SET due=now() WHERE id=target;
END $$;

CREATE OR REPLACE FUNCTION identity.subscription_claim(s uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r identity.subscriptions; p identity.plans; token uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO r FROM identity.subscriptions WHERE shop=s AND NOT closed AND NOT trial AND due<=now()
 AND (lease IS NULL OR leased_until<now()) FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE identity.subscriptions SET lease=token,leased_until=now()+interval '2 minutes',
 phase=CASE WHEN phase='queued' THEN 'creating' ELSE phase END WHERE id=r.id;
 SELECT * INTO p FROM identity.plans WHERE id=r.plan;
 RETURN jsonb_build_object('id',r.id,'lease',token,'create',r.phase='queued','cancel',r.cancelling,
 'provider',r.provider,'plan',p.provider,'paise',p.paise);
END $$;

CREATE OR REPLACE FUNCTION identity.subscription_result(token uuid,sub text,status text,charges jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r identity.subscriptions; e jsonb; expiry timestamptz; amount integer;
BEGIN
 SELECT * INTO r FROM identity.subscriptions WHERE lease=token AND NOT closed FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF status IS NULL THEN
  UPDATE identity.subscriptions SET delayed=true,lease=NULL,due=now()+interval '90 seconds' WHERE id=r.id;
  RETURN;
 END IF;
 IF sub IS NULL OR (r.provider IS NOT NULL AND r.provider<>sub) OR status IN ('trial','creating','queued') THEN RAISE EXCEPTION 'Invalid binding'; END IF;
 SELECT credits INTO amount FROM identity.plans WHERE id=r.plan;
 FOR e IN SELECT value FROM jsonb_array_elements(charges) LOOP
  INSERT INTO identity.credit_entries(shop,subscription,source,payment,period_start,period_end,units)
   VALUES(r.shop,r.id,e->>'invoice',e->>'payment',to_timestamp((e->>'start')::bigint),to_timestamp((e->>'end')::bigint),amount)
   ON CONFLICT(source) DO NOTHING;
  IF NOT EXISTS(SELECT FROM identity.credit_entries WHERE source=e->>'invoice' AND subscription=r.id AND payment=e->>'payment'
    AND period_start=to_timestamp((e->>'start')::bigint) AND period_end=to_timestamp((e->>'end')::bigint))
    THEN RAISE EXCEPTION 'Conflicting invoice'; END IF;
  expiry:=greatest(expiry,to_timestamp((e->>'end')::bigint));
 END LOOP;
 UPDATE identity.subscriptions SET provider=sub,phase=status,until_at=expiry,checked=now(),lease=NULL,delayed=false,
 closed=status IN ('cancelled','expired') OR (status='completed' AND (expiry IS NULL OR expiry<=now())),
 due=CASE WHEN cancelling AND NOT r.cancelling THEN now() ELSE now()+interval '5 minutes' END WHERE id=r.id;
END $$;

CREATE OR REPLACE FUNCTION identity.crm(s uuid,op text,case_id uuid,skip_rows integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb; r identity.subscriptions; p identity.plans; premium boolean;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND OR op NOT IN ('list','export','review','resolve') OR skip_rows<0 THEN RETURN NULL; END IF;
 SELECT * INTO r FROM identity.subscriptions WHERE shop=s AND NOT closed FOR SHARE;
 SELECT * INTO p FROM identity.plans WHERE id=r.plan;
 premium:=identity.access_phase(r,p,clock_timestamp())<>'starter';
 IF op='export' AND NOT (premium AND p.exports) THEN RETURN NULL; END IF;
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
 'canProfiles',premium AND p.profiles,'canExport',premium AND p.exports,
 'rows',coalesce((SELECT jsonb_agg(profile_row) FROM (SELECT id,suffix,offers,visits,latest FROM stats WHERE premium AND p.profiles
 ORDER BY latest DESC NULLS LAST,id LIMIT 40 OFFSET skip_rows)profile_row),'[]'),
 'cases',coalesce((SELECT jsonb_agg(q) FROM (SELECT l.id,l.stamp,l.reviewed,l.resolved,CASE WHEN premium AND p.profiles THEN c.id END AS profile
 FROM identity.privacy_log l LEFT JOIN identity.customers c ON c.shop_id=s AND c.id=l.profile AND c.until_at>statement_timestamp()
 WHERE l.shop_id=s AND l.kind='grievance' AND (l.resolved IS NULL OR l.resolved>statement_timestamp()-interval '90 days')
 ORDER BY (l.resolved IS NOT NULL),l.stamp LIMIT 100)q),'[]')) END INTO result FROM stats;
 RETURN result;
END $$;


REVOKE ALL ON FUNCTION identity.plan_admin(text,jsonb),identity.subscription(uuid,text,uuid),
 identity.access_phase(identity.subscriptions,identity.plans,timestamptz),identity.subscription_wake(uuid,text,bytea),
 identity.subscription_claim(uuid),identity.subscription_result(uuid,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.plan_admin(text,jsonb),identity.subscription(uuid,text,uuid) TO bk_identity;
GRANT EXECUTE ON FUNCTION identity.subscription_wake(uuid,text,bytea),identity.subscription_claim(uuid),
 identity.subscription_result(uuid,text,text,jsonb) TO bk_gateway;
COMMIT;
