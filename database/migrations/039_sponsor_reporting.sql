BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE INDEX IF NOT EXISTS sponsor_directory ON identity.sponsors(created DESC,id);
CREATE INDEX IF NOT EXISTS sponsor_coverage ON identity.sponsor_agreements(pin,category,until_at);
CREATE INDEX IF NOT EXISTS sponsor_reporting_day ON identity.sponsor_totals(campaign,day DESC);

-- Internal only. Scope the browser key to the shop even when it replaces its public QR code.
CREATE OR REPLACE FUNCTION identity.sponsor_scope(link uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT shop_id FROM identity.public_menus WHERE code=link
$$;
REVOKE ALL ON FUNCTION identity.sponsor_scope(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.sponsor_scope(uuid) TO bk_identity;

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
  IF NOT FOUND AND NOT EXISTS(
   SELECT FROM identity.sponsors c, jsonb_populate_record(NULL::identity.sponsors,creative) x
   WHERE c.id=k AND c.creator=u AND (c.sponsor,c.headline,c.details,c.pin,c.category,c.starts,c.ends)
    =(x.sponsor,x.headline,x.details,x.pin,x.category,x.starts,x.ends)
  ) THEN RETURN '{"conflict":true}'; END IF;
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
 WITH page AS (
  SELECT * FROM identity.sponsors ORDER BY created DESC,id LIMIT 21 OFFSET off_rows
 ), cards AS (
  SELECT c.id,c.created,c.sponsor,c.headline,c.details,c.pin,c.category,c.starts,c.ends,c.state,
   c.creator<>u AND c.state='pending' AND c.ends>statement_timestamp() AS reviewable,
   CASE WHEN c.state IN ('rejected','stopped') THEN c.state
        WHEN c.ends<=statement_timestamp() THEN 'expired'
        WHEN c.state='pending' THEN 'pending'
        WHEN c.starts>statement_timestamp() THEN 'scheduled' ELSE 'in_window' END AS stage,
   (SELECT count(*) FROM identity.sponsor_agreements a
    JOIN identity.settings p ON p.shop_id=a.shop AND p.revision=a.revision
    JOIN identity.public_menus m ON m.shop_id=a.shop
    WHERE a.pin=c.pin AND a.category=c.category AND a.until_at>greatest(statement_timestamp(),c.starts)
     AND c.ends>statement_timestamp()
     AND NOT EXISTS(SELECT FROM identity.shop_review WHERE shop=a.shop AND state='suspended')) AS matches,
   coalesce(stats.views,0) AS impressions,coalesce(stats.hits,0) AS clicks,
   coalesce(stats.recent,'[]'::jsonb) AS recent
  FROM (SELECT * FROM page ORDER BY created DESC,id LIMIT 20) c
  LEFT JOIN LATERAL (
   SELECT sum(d.views) AS views,sum(d.hits) AS hits,
    jsonb_agg(d ORDER BY d.day DESC) FILTER(WHERE d.day BETWEEN
     (statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::date-6 AND
     (statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::date) AS recent
   FROM (SELECT day,sum(impressions) AS views,sum(clicks) AS hits
    FROM identity.sponsor_totals WHERE campaign=c.id GROUP BY day)d
  )stats ON true
 )
 SELECT jsonb_build_object('more',(SELECT count(*)>20 FROM page),
  'rows',coalesce(jsonb_agg(t ORDER BY created DESC,id),'[]')) INTO result FROM cards t;
 RETURN result;
END $$;
COMMIT;
