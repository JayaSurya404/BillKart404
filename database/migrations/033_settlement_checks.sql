BEGIN;
SELECT pg_advisory_xact_lock(428101);
-- Import only lines that can be tied to a local provider payment or refund.
CREATE OR REPLACE FUNCTION identity.payout_sync(s uuid,lines jsonb,problem text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x record; ref text; expected bigint; err text; value bigint; original_payment text; booked_fee bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(s::text,73));
 -- A failed scan can update the warning but must never post a partial payout.
 IF problem IS NOT NULL THEN
  lines:='[]'::jsonb;
 ELSIF jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines)>2000 THEN
  RAISE EXCEPTION 'Invalid payout report';
 ELSIF EXISTS(SELECT FROM jsonb_array_elements(lines) a GROUP BY a->>'kind',a->>'entity' HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Duplicate payout line';
 END IF;
 FOR x IN SELECT * FROM jsonb_to_recordset(lines) t(entity text,kind text,payment text,batch text,
   amount bigint,credit bigint,debit bigint,fee bigint,settled boolean,stamp bigint,hold boolean)
 LOOP
  IF x.kind IS NULL OR x.kind NOT IN ('payment','refund','transfer','reversal')
    OR nullif(x.entity,'') IS NULL OR x.settled IS NULL OR x.hold IS NULL
    OR coalesce(x.amount,-1)<0 OR coalesce(x.credit,-1)<0 OR coalesce(x.debit,-1)<0 OR coalesce(x.fee,-1)<0 THEN
   RAISE EXCEPTION 'Invalid payout line';
  END IF;
  IF x.kind='refund' THEN
   SELECT reference,amount INTO ref,expected FROM identity.refunds WHERE shop_id=s AND provider_id=x.entity AND status='processed';
  ELSE
   SELECT reference,total INTO ref,expected FROM identity.cash_orders WHERE shop_id=s AND gateway_payment=
    CASE WHEN x.kind='payment' THEN x.entity ELSE x.payment END;
  END IF;
  IF ref IS NULL THEN CONTINUE; END IF;
  SELECT o.gateway_payment,b.fee INTO original_payment,booked_fee
   FROM identity.cash_orders o LEFT JOIN identity.books b USING(shop_id,reference)
   WHERE o.shop_id=s AND o.reference=ref;
  value:=x.credit-x.debit;
  err:=CASE WHEN x.kind IN ('transfer','reversal') THEN 'transfer_review'
   WHEN x.kind='refund' AND (original_payment IS NULL OR x.payment IS DISTINCT FROM original_payment) THEN 'refund_link_mismatch'
   WHEN x.kind='payment' AND x.payment IS NOT NULL AND x.payment<>original_payment THEN 'payment_mismatch'
   WHEN x.kind='payment' AND booked_fee IS DISTINCT FROM x.fee THEN 'fee_mismatch'
   WHEN (x.kind='payment' AND x.debit<>0) OR (x.kind='refund' AND x.credit<>0) THEN 'settlement_mismatch'
   WHEN x.amount IS DISTINCT FROM expected OR value IS DISTINCT FROM
     (CASE WHEN x.kind='refund' THEN -expected ELSE expected END)-x.fee THEN 'settlement_mismatch'
   WHEN x.hold THEN 'on_hold' WHEN x.settled AND (nullif(x.batch,'') IS NULL OR coalesce(x.stamp,0)<=0) THEN 'missing_batch' END;
  INSERT INTO identity.payout_lines AS l(shop_id,reference,entity,kind,batch,net,settled_at,issue)
   VALUES(s,ref,x.entity,x.kind,x.batch,value,CASE WHEN x.settled AND err IS NULL THEN to_timestamp(x.stamp) END,err)
   ON CONFLICT(shop_id,entity,kind) DO UPDATE SET
    issue=CASE WHEN l.settled_at IS NOT NULL AND (l.net<>excluded.net OR l.batch IS DISTINCT FROM excluded.batch
      OR l.settled_at IS DISTINCT FROM excluded.settled_at) THEN 'settlement_changed' ELSE excluded.issue END,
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
COMMIT;
