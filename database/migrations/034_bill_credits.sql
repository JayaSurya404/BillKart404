BEGIN;
SELECT pg_advisory_xact_lock(428101);
ALTER TABLE identity.bills ADD COLUMN IF NOT EXISTS prior_credit bigint NOT NULL DEFAULT 0 CHECK(prior_credit>=0);
ALTER TABLE identity.bills DROP CONSTRAINT IF EXISTS bills_shop_id_original_key;
-- Concurrent writers observing the same balance cannot both commit.
CREATE UNIQUE INDEX IF NOT EXISTS bill_credit_position ON identity.bills(shop_id,original,prior_credit)
 WHERE original IS NOT NULL;
CREATE OR REPLACE FUNCTION identity.check_bill_credit() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE sale identity.bills%ROWTYPE; used bigint; used_tax bigint;
BEGIN
 SELECT * INTO sale FROM identity.bills WHERE shop_id=NEW.shop_id AND number=NEW.original AND original IS NULL;
 IF NOT FOUND OR sale.payment<>NEW.payment THEN
  RAISE EXCEPTION 'Invalid credit source' USING ERRCODE='23514';
 END IF;
 SELECT coalesce(sum(total),0),coalesce(sum(tax),0) INTO used,used_tax
 FROM identity.bills WHERE shop_id=NEW.shop_id AND original=NEW.original;
 IF NEW.prior_credit<>used OR NEW.total>sale.total-used OR NEW.tax>sale.tax-used_tax
    OR NEW.total-NEW.tax>sale.total-sale.tax-used+used_tax THEN
  RAISE EXCEPTION 'Invalid credit balance' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.check_bill_credit() FROM PUBLIC;
DROP TRIGGER IF EXISTS check_credit ON identity.bills;
CREATE TRIGGER check_credit BEFORE INSERT ON identity.bills FOR EACH ROW
 WHEN (NEW.original IS NOT NULL) EXECUTE FUNCTION identity.check_bill_credit();
COMMIT;
