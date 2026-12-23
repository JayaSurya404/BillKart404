BEGIN;
SELECT pg_advisory_xact_lock(428101);
ALTER TABLE identity.subscriptions ADD COLUMN IF NOT EXISTS recheck boolean NOT NULL DEFAULT false;

-- Retain 021 owner checks and grants. Only the current grant can fund reservations.
CREATE OR REPLACE FUNCTION identity.subscription(s uuid,op text,target uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; r identity.subscriptions; p identity.plans;
 t timestamptz; access text; used boolean; grant_units integer:=0; reserved bigint:=0;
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
  UPDATE identity.subscriptions SET cancelling=true,recheck=recheck OR (lease IS NOT NULL AND NOT cancelling),closed=trial OR phase='queued',due=t WHERE id=r.id RETURNING * INTO r;
 ELSIF op<>'list' THEN RETURN NULL; END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'subscription.'||op||coalesce(':'||r.id::text,''));
 SELECT * INTO p FROM identity.plans WHERE id=r.plan;
 access:=identity.access_phase(r,p,t);
 IF access IN ('trial','active') AND NOT r.delayed THEN
  SELECT e.units,coalesce((SELECT sum(c.unit_price) FROM identity.campaigns c
    JOIN identity.campaign_audience a ON a.shop=c.shop AND a.campaign=c.id
    JOIN LATERAL identity.marketable(c.shop,c.scheduled) m ON m.customer=a.customer AND m.revision=a.revision
    WHERE c.shop=s AND c.grant_source=e.source AND c.held>0 AND c.scheduled>t),0)
  INTO grant_units,reserved FROM identity.credit_entries e
  WHERE e.shop=s AND e.subscription=r.id AND t>=e.period_start AND t<e.period_end
  ORDER BY e.period_start DESC LIMIT 1;
 END IF;
 RETURN jsonb_build_object('access',access,'used',used,'name',CASE WHEN NOT r.closed THEN p.name END,
 'id',CASE WHEN NOT r.closed THEN r.id END,'phase',CASE WHEN NOT r.closed THEN r.phase END,
 'verify_plan',CASE WHEN op='subscribe' THEN p.provider END,
 'verify_price',CASE WHEN op='subscribe' THEN p.paise END,
 'checkout_id',CASE WHEN r.phase='created' AND NOT r.cancelling AND NOT r.closed THEN r.provider END,'delayed',r.delayed,'checked',r.checked,'cancelling',r.cancelling AND NOT r.closed,
 'until',CASE WHEN NOT r.closed THEN r.until_at+CASE WHEN access='grace' THEN p.grace ELSE 0 END*interval '24 hours' END,
 'credits',greatest(0,grant_units-reserved),'reserved',coalesce(reserved,0),
 'history',coalesce((SELECT jsonb_agg(e) FROM (SELECT stamp,units,period_start,period_end FROM identity.credit_entries WHERE shop=s ORDER BY stamp DESC,period_start DESC,source LIMIT 24)e),'[]'),
 'plans',coalesce((SELECT jsonb_agg((to_jsonb(q)-'provider')||jsonb_build_object('paid',q.provider IS NOT NULL) ORDER BY paise,name)
 FROM identity.plans q WHERE NOT retired),'[]'));
END $$;

CREATE OR REPLACE FUNCTION identity.subscription_wake(s uuid,sub text,digest bytea) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target uuid;
BEGIN
 INSERT INTO identity.subscription_hooks(event_hash,subscription) SELECT digest,id FROM identity.subscriptions
 WHERE shop=s AND provider=sub AND NOT closed ON CONFLICT DO NOTHING RETURNING subscription INTO target;
 UPDATE identity.subscriptions SET due=now(),recheck=lease IS NOT NULL WHERE id=target;
END $$;

CREATE OR REPLACE FUNCTION identity.subscription_claim(s uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r identity.subscriptions; p identity.plans; token uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO r FROM identity.subscriptions WHERE shop=s AND NOT closed AND NOT trial AND due<=now()
 AND (lease IS NULL OR leased_until<now()) FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE identity.subscriptions SET recheck=false,lease=token,leased_until=now()+interval '2 minutes',
 phase=CASE WHEN phase='queued' THEN 'creating' ELSE phase END WHERE id=r.id;
 SELECT * INTO p FROM identity.plans WHERE id=r.plan;
 RETURN jsonb_build_object('id',r.id,'lease',token,'create',r.phase='queued','cancel',r.cancelling,
 'provider',r.provider,'plan',p.provider,'paise',p.paise);
END $$;

CREATE OR REPLACE FUNCTION identity.subscription_result(token uuid,sub text,status text,charges jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r identity.subscriptions; e jsonb; expiry timestamptz; amount integer;
BEGIN
 SELECT * INTO r FROM identity.subscriptions WHERE lease=token AND leased_until>clock_timestamp() AND NOT closed FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF status IS NULL THEN
  UPDATE identity.subscriptions SET delayed=true,lease=NULL,due=CASE WHEN recheck THEN now() ELSE now()+interval '90 seconds' END WHERE id=r.id;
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
 due=CASE WHEN recheck THEN now() ELSE now()+interval '5 minutes' END WHERE id=r.id;
END $$;

COMMIT;
