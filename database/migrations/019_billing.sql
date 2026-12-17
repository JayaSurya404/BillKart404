BEGIN;
SELECT pg_advisory_xact_lock(428101);
CREATE TABLE IF NOT EXISTS identity.retail (
 shop_id uuid NOT NULL,id uuid NOT NULL,sku text,barcode text,hsn text,rate integer CHECK(rate BETWEEN 0 AND 10000),
 loose integer NOT NULL DEFAULT 0 CHECK(loose>=0), revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY(shop_id,id), FOREIGN KEY(shop_id,id) REFERENCES identity.products,
 UNIQUE(shop_id,sku), UNIQUE(shop_id,barcode)
);
CREATE TABLE IF NOT EXISTS identity.bill_sequence (
 shop_id uuid REFERENCES identity.shops,series text, n integer NOT NULL CHECK(n BETWEEN 1 AND 9999999),
 PRIMARY KEY(shop_id,series)
);
CREATE TABLE IF NOT EXISTS identity.bills (
 shop_id uuid REFERENCES identity.shops,number text CHECK(length(number)<=16),
 request uuid NOT NULL, digest bytea NOT NULL, issued timestamptz NOT NULL, original text,
 payment text NOT NULL CHECK(payment IN ('cash','external_upi','external_card')),
 total bigint NOT NULL CHECK(total>0),tax bigint NOT NULL CHECK(tax BETWEEN 0 AND total),
 sealed bytea NOT NULL,actor uuid NOT NULL DEFAULT current_setting('billkart.user_id')::uuid,
 PRIMARY KEY(shop_id,number),UNIQUE(shop_id,request),UNIQUE(shop_id,original),
 FOREIGN KEY(shop_id,original) REFERENCES identity.bills(shop_id,number)
);
CREATE INDEX IF NOT EXISTS bills_day ON identity.bills(shop_id,issued);
CREATE TABLE IF NOT EXISTS identity.turns (
 shop_id uuid,number text,day date NOT NULL,token integer NOT NULL CHECK(token>0),
 stage text NOT NULL DEFAULT 'waiting' CHECK(stage IN ('waiting','serving','skipped','done','cancelled')),
 revision integer NOT NULL DEFAULT 1,PRIMARY KEY(shop_id,number), UNIQUE(shop_id,day,token),
 FOREIGN KEY(shop_id,number) REFERENCES identity.bills
);
CREATE UNIQUE INDEX IF NOT EXISTS one_serving ON identity.turns(shop_id) WHERE stage='serving';
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['retail','bill_sequence','bills','turns'] LOOP
  EXECUTE format('ALTER TABLE identity.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS own ON identity.%I',t);
  EXECUTE format('CREATE POLICY own ON identity.%I FOR ALL TO bk_identity USING (EXISTS
   (SELECT FROM identity.memberships m WHERE m.shop_id=%I.shop_id AND m.role=''owner''))',t,t);
 END LOOP;
END $$;
GRANT SELECT,INSERT ON identity.retail,identity.bill_sequence,identity.bills,identity.turns TO bk_identity;
GRANT UPDATE(sku,barcode,hsn,rate,loose,revision) ON identity.retail TO bk_identity;
GRANT UPDATE(n) ON identity.bill_sequence TO bk_identity;
GRANT UPDATE(stage,revision) ON identity.turns TO bk_identity;

CREATE OR REPLACE FUNCTION identity.billing_log(s uuid,detail text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=current_setting('billkart.user_id')::uuid;
BEGIN
 PERFORM FROM identity.memberships WHERE shop_id=s AND user_id=u AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 INSERT INTO identity.events(actor,shop_id,action) VALUES(u,s,'billing.'||left(detail,180));
END $$;
CREATE OR REPLACE FUNCTION identity.bill_available(s uuid) RETURNS TABLE(product uuid,free bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r.* FROM identity.remaining(s,statement_timestamp()) r WHERE EXISTS(
  SELECT FROM identity.memberships WHERE shop_id=s AND user_id=current_setting('billkart.user_id')::uuid AND role='owner')
$$;
REVOKE ALL ON FUNCTION identity.bill_available(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.bill_available(uuid) TO bk_identity;
CREATE OR REPLACE FUNCTION identity.order_closing(s uuid,d date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE start_at timestamptz:=d::timestamp AT TIME ZONE 'Asia/Kolkata';
BEGIN
 PERFORM identity.billing_log(s,'closing:'||d);
 RETURN (SELECT coalesce(jsonb_object_agg(method,amount),'{}') FROM (
   SELECT CASE WHEN debit='drawer' OR credit='drawer' THEN 'cash' ELSE 'test_upi' END AS method,
   sum(CASE WHEN kind='refund' THEN -amount ELSE amount END) amount
   FROM identity.journal WHERE shop_id=s AND posted_at>=start_at AND posted_at<start_at+interval '24 hours'
   AND kind IN ('sale','refund') GROUP BY 1) q);
END $$;
REVOKE ALL ON FUNCTION identity.billing_log(uuid,text),identity.order_closing(uuid,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.billing_log(uuid,text),identity.order_closing(uuid,date) TO bk_identity;
COMMIT;
