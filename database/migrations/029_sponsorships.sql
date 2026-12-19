BEGIN;
SELECT pg_advisory_xact_lock(428101);

-- Only the provisioning role can record a documented placement agreement.
CREATE TABLE IF NOT EXISTS identity.sponsor_agreements(
 shop uuid REFERENCES identity.shops ON DELETE CASCADE, revision int NOT NULL,
 pin text NOT NULL CHECK(pin ~ '^[1-9][0-9]{5}$'), category text NOT NULL,
 until_at timestamptz NOT NULL, PRIMARY KEY(shop,category)
);
CREATE TABLE IF NOT EXISTS identity.sponsors(
 id uuid PRIMARY KEY, creator uuid NOT NULL, reviewer uuid,
 sponsor text NOT NULL CHECK(length(trim(sponsor)) BETWEEN 1 AND 60),
 headline text NOT NULL CHECK(length(trim(headline)) BETWEEN 1 AND 90),
 details text NOT NULL CHECK(length(trim(details)) BETWEEN 1 AND 280),
 category text NOT NULL CHECK(length(trim(category)) BETWEEN 1 AND 40),
 pin text NOT NULL CHECK(pin ~ '^[1-9][0-9]{5}$'),
 starts timestamptz NOT NULL, ends timestamptz NOT NULL CHECK(ends>starts),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected','stopped')),
 created timestamptz NOT NULL DEFAULT now(), CHECK(reviewer IS NULL OR reviewer<>creator)
);
CREATE INDEX IF NOT EXISTS sponsor_match ON identity.sponsors(pin,category,ends) WHERE state='approved';
CREATE TABLE IF NOT EXISTS identity.sponsor_views(
 shop uuid REFERENCES identity.shops ON DELETE CASCADE, visitor uuid, day date,
 campaign uuid NOT NULL REFERENCES identity.sponsors, clicked boolean NOT NULL DEFAULT false,
 PRIMARY KEY(shop,visitor,day)
);
CREATE INDEX IF NOT EXISTS sponsor_cleanup ON identity.sponsor_views(day);
CREATE TABLE IF NOT EXISTS identity.sponsor_totals(
 campaign uuid REFERENCES identity.sponsors, shop uuid REFERENCES identity.shops ON DELETE CASCADE,
 day date, impressions bigint NOT NULL DEFAULT 0, clicks bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(campaign,shop,day), CHECK(clicks<=impressions)
);
ALTER TABLE identity.sponsor_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.sponsors ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.sponsor_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.sponsor_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity.sponsors,identity.sponsor_views,identity.sponsor_agreements,identity.sponsor_totals FROM PUBLIC,bk_identity,bk_gateway;

CREATE OR REPLACE FUNCTION identity.manage_sponsors(op text,k uuid,creative jsonb,off_rows int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb;
BEGIN
 PERFORM FROM identity.administrators WHERE user_id=u FOR SHARE;
 IF NOT FOUND OR current_setting('billkart.aal',true) IS DISTINCT FROM 'aal2'
 OR off_rows IS NULL OR off_rows NOT BETWEEN 0 AND 1000000 OR op IS NULL THEN RETURN NULL; END IF;
 IF op='create' THEN
  INSERT INTO identity.sponsors(id,creator,sponsor,headline,details,category,pin,starts,ends)
  SELECT k,u,sponsor,headline,details,category,pin,starts,ends
  FROM jsonb_populate_record(NULL::identity.sponsors,creative)
  WHERE ends>clock_timestamp() AND ends>starts ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
 ELSIF op IN ('approve','reject') THEN
  UPDATE identity.sponsors SET reviewer=u,state=CASE op WHEN 'approve' THEN 'approved' ELSE 'rejected' END
  WHERE id=k AND creator<>u AND state='pending' AND ends>clock_timestamp();
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
 ELSIF op='stop' THEN
  UPDATE identity.sponsors SET state='stopped' WHERE id=k AND state IN ('pending','approved');
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
 ELSIF op<>'list' THEN RETURN NULL;
 END IF;
 INSERT INTO identity.plan_audit(actor,action) VALUES(u,'sponsor.'||op||':'||coalesce(k::text,'list'));
 SELECT jsonb_build_object('rows',coalesce(jsonb_agg(t ORDER BY created DESC,id),'[]')) INTO result FROM (
  SELECT c.id,c.created,c.sponsor,c.headline,c.details,c.pin,c.category,c.starts,c.ends,c.state,
   c.creator<>u AND c.state='pending' AND c.ends>now() AS reviewable,
   coalesce(stats.views,0) AS impressions,coalesce(stats.hits,0) AS clicks
  FROM identity.sponsors c LEFT JOIN LATERAL (
   SELECT sum(impressions) AS views,sum(clicks) AS hits FROM identity.sponsor_totals WHERE campaign=c.id
  ) stats ON true ORDER BY c.created DESC,c.id LIMIT 20 OFFSET off_rows
 )t;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION identity.placement(link uuid,v uuid,op text,k uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE s uuid; c identity.sponsors; d date:=(statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
 IF v IS NULL OR op IS NULL OR op NOT IN ('offer','view','click','check') THEN RETURN NULL; END IF;
 SELECT shop_id INTO s FROM identity.public_menus WHERE code=link;
 IF s IS NULL OR EXISTS(SELECT FROM identity.shop_review WHERE shop=s AND state='suspended') THEN RETURN NULL; END IF;
 SELECT b.* INTO c FROM identity.sponsors b
 JOIN identity.sponsor_agreements a ON a.pin=b.pin AND a.category=b.category AND a.shop=s
 JOIN identity.settings p ON p.shop_id=s AND p.revision=a.revision
 WHERE b.state='approved' AND b.starts<=statement_timestamp() AND b.ends>statement_timestamp()
 AND a.until_at>statement_timestamp() AND (op='offer' OR b.id=k)
 ORDER BY b.ends,b.id LIMIT 1 FOR SHARE OF b,a;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF op='offer' THEN
  IF EXISTS(SELECT FROM identity.sponsor_views WHERE shop=s AND visitor=v AND day=d) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',c.id,'sponsor',c.sponsor,'headline',c.headline,'ends',c.ends);
 ELSIF op='view' THEN
  INSERT INTO identity.sponsor_views(shop,visitor,day,campaign) VALUES(s,v,d,c.id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO identity.sponsor_totals AS t(campaign,shop,day,impressions) VALUES(c.id,s,d,1)
   ON CONFLICT(campaign,shop,day) DO UPDATE SET impressions=t.impressions+1;
 ELSIF op='click' THEN
  UPDATE identity.sponsor_views SET clicked=true WHERE shop=s AND visitor=v AND day=d AND campaign=c.id AND NOT clicked;
  IF FOUND THEN
   UPDATE identity.sponsor_totals SET clicks=clicks+1 WHERE campaign=c.id AND shop=s AND day=d;
  ELSIF NOT EXISTS(SELECT FROM identity.sponsor_views WHERE shop=s AND visitor=v AND day=d AND campaign=c.id AND clicked) THEN RETURN NULL;
  END IF;
  RETURN jsonb_build_object('details',c.details);
 END IF;
 RETURN '{"active":true}';
END $$;

CREATE OR REPLACE FUNCTION identity.purge_sponsors() RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 DELETE FROM identity.sponsor_views WHERE ctid IN (
  SELECT ctid FROM identity.sponsor_views WHERE day<(now() AT TIME ZONE 'Asia/Kolkata')::date LIMIT 5000
 )
$$;
REVOKE ALL ON FUNCTION identity.manage_sponsors(text,uuid,jsonb,int),identity.placement(uuid,uuid,text,uuid),identity.purge_sponsors() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.manage_sponsors(text,uuid,jsonb,int),identity.placement(uuid,uuid,text,uuid),identity.purge_sponsors() TO bk_identity;
COMMIT;
