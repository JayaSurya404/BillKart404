BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE INDEX IF NOT EXISTS privacy_shop_subject_time ON identity.privacy_log(shop_id,subject,stamp DESC,id DESC);
CREATE INDEX IF NOT EXISTS privacy_case_order ON identity.privacy_log(shop_id,(resolved IS NOT NULL),stamp,id)
 WHERE kind='grievance';

CREATE OR REPLACE FUNCTION identity.my_privacy_page(skip_events integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH me AS (SELECT current_setting('billkart.user_id')::uuid AS uid), activity AS (SELECT l.id,s.name AS shop,l.kind,l.notice,l.stamp,l.reviewed,l.resolved
 FROM identity.privacy_log l JOIN identity.shops s ON s.id=l.shop_id,me WHERE l.subject=me.uid
 AND (coalesce(l.resolved,l.stamp)>statement_timestamp()-interval '90 days' OR (kind='grievance' AND resolved IS NULL))
 ORDER BY l.stamp DESC,l.id DESC LIMIT 201 OFFSET skip_events)
 SELECT jsonb_build_object('profiles',coalesce((
 SELECT jsonb_agg(jsonb_build_object('id',c.id,'shop',s.name,'revision',c.revision,'until',c.until_at,
  'suffix',c.suffix,'offers',c.offers,'visits',coalesce((SELECT jsonb_agg(v.visited ORDER BY v.visited DESC)
  FROM identity.visits v WHERE v.customer=c.id AND v.visited>statement_timestamp()-interval '90 days'),'[]')) ORDER BY s.name)
 FROM identity.customers c JOIN identity.shops s ON s.id=c.shop_id,me
 WHERE c.subject=me.uid AND c.until_at>statement_timestamp()),'[]'),
 'moreHistory',(SELECT count(*)>200 FROM activity),
 'history',coalesce((SELECT jsonb_agg(e ORDER BY e.stamp DESC,e.id DESC) FROM
 (SELECT * FROM activity ORDER BY stamp DESC,id DESC LIMIT 200)e),'[]'))
$$;
REVOKE ALL ON FUNCTION identity.my_privacy_page(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.my_privacy_page(integer) TO bk_identity;

-- The caller can only request their own current profile. Shop names are not identifiers.
CREATE OR REPLACE FUNCTION identity.masked_report(p uuid,rev integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb;
BEGIN
 IF rev IS NULL OR NOT identity.preference(p,rev,'access',NULL,NULL,false) THEN RETURN NULL; END IF;
 SELECT jsonb_build_object('profile',jsonb_build_object(
    'shop',s.name,'until',c.until_at,'suffix',c.suffix,'offers',c.offers,
    'visits',coalesce((SELECT jsonb_agg(v.visited ORDER BY v.visited DESC)
     FROM identity.visits v WHERE v.shop_id=c.shop_id AND v.customer=c.id
     AND v.visited>statement_timestamp()-interval '90 days'),'[]')),
    'history',coalesce((SELECT jsonb_agg(e) FROM (
     SELECT l.kind,l.notice,l.stamp,l.reviewed,l.resolved,
      CASE WHEN l.kind='grievance' THEN left(l.id::text,8) END AS case_ref
     FROM identity.privacy_log l WHERE l.shop_id=c.shop_id AND l.subject=u
     AND (coalesce(l.resolved,l.stamp)>statement_timestamp()-interval '90 days'
      OR (l.kind='grievance' AND l.resolved IS NULL))
     ORDER BY l.stamp DESC,l.id DESC LIMIT 200)e),'[]'))
 INTO result FROM identity.customers c JOIN identity.shops s ON s.id=c.shop_id
 WHERE c.id=p AND c.subject=u AND c.until_at>clock_timestamp();
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION identity.crm_v2(s uuid,op text,case_id uuid,skip_rows integer,skip_cases integer,segment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid; result jsonb; r identity.subscriptions; p identity.plans; premium boolean;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND OR op NOT IN ('list','export','review','resolve') OR op IS NULL
 OR (op IN ('review','resolve'))<>(case_id IS NOT NULL)
 OR coalesce(skip_rows,-1) NOT BETWEEN 0 AND 1000000
 OR coalesce(skip_cases,-1) NOT BETWEEN 0 AND 1000000
 OR coalesce(segment,'') NOT IN ('all','first','repeat','recent') THEN RETURN NULL; END IF;
 SELECT * INTO r FROM identity.subscriptions WHERE shop=s AND NOT closed FOR SHARE;
 SELECT * INTO p FROM identity.plans WHERE id=r.plan;
 premium:=identity.access_phase(r,p,clock_timestamp())<>'starter';
 IF op='export' AND (premium AND p.exports) IS NOT TRUE THEN RETURN NULL; END IF;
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
 ), filtered AS (
 SELECT * FROM stats WHERE premium AND p.profiles AND
 (segment='all' OR (segment='first' AND visits=1) OR (segment='repeat' AND visits>=2)
 OR (segment='recent' AND latest>=statement_timestamp()-interval '30 days'))
 ), requests AS (
 SELECT l.id,l.stamp,l.reviewed,l.resolved,CASE WHEN premium AND p.profiles THEN c.id END AS profile
 FROM identity.privacy_log l LEFT JOIN identity.customers c ON c.shop_id=s AND c.id=l.profile AND c.until_at>statement_timestamp()
 WHERE l.shop_id=s AND l.kind='grievance' AND (l.resolved IS NULL OR l.resolved>statement_timestamp()-interval '90 days')
 )
 SELECT jsonb_build_object('profiles',count(*),'repeat',count(*) FILTER(WHERE visits>=2),
 'recent',count(*) FILTER(WHERE latest>=statement_timestamp()-interval '30 days'),
 'visits',coalesce(sum(visits),0)) ||
 CASE WHEN op='export' THEN '{}'::jsonb ELSE jsonb_build_object(
 'shop',(SELECT name FROM identity.shops WHERE id=s),
 'canProfiles',premium AND p.profiles,'canExport',premium AND p.exports,
 'matching',(SELECT count(*) FROM filtered),'caseCount',(SELECT count(*) FROM requests),
 'rows',coalesce((SELECT jsonb_agg(profile_row) FROM (SELECT id,suffix,offers,visits,latest FROM filtered
 ORDER BY latest DESC NULLS LAST,id LIMIT 40 OFFSET skip_rows)profile_row),'[]'),
 'cases',coalesce((SELECT jsonb_agg(q) FROM (SELECT * FROM requests
 ORDER BY (resolved IS NOT NULL),stamp,id LIMIT 40 OFFSET skip_cases)q),'[]')) END INTO result FROM stats;
 RETURN result;
END $$;

-- Preserve the original four-argument entry point for earlier application builds.
CREATE OR REPLACE FUNCTION identity.crm(s uuid,op text,case_id uuid,skip_rows integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT identity.crm_v2(s,op,case_id,skip_rows,0,'all')
$$;
REVOKE ALL ON FUNCTION identity.masked_report(uuid,integer),identity.crm_v2(uuid,text,uuid,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.masked_report(uuid,integer),identity.crm_v2(uuid,text,uuid,integer,integer,text) TO bk_identity;
COMMIT;
