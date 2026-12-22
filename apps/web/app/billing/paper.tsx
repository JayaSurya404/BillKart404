export type Summary = {
  number: string;
  original?: string;
  payment: string;
  total: number;
  tax: number;
};
export type Bill = Summary & {
  kind: string;
  issued: string;
  token: number | null;
  quote?: string;
  reason?: string;
  original_date?: string;
  final_credit?: boolean;
  prior_credit?: number;
  seller: {
    name: string;
    address: string;
    pin: string;
    gstin: string;
    tax: string;
  };
  lines: {
    id: string;
    name: string;
    qty: number;
    grams: number | null;
    price: number;
    hsn: string;
    sku: string;
    total: number;
    rate: number;
    cgst: number;
    sgst: number;
    base: number;
  }[];
};
export const tender: Record<string, string> = {
  cash: "Cash",
  external_upi: "External UPI",
  external_card: "External card",
  test_upi: "Test UPI",
  test_card: "Test card",
};
export const money = (p: number) => "₹" + (p / 100).toFixed(2);
export const stamp = (v: string) =>
  new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
export function Paper({ bill: b }: { bill: Bill }) {
  const groups = new Map<
    number,
    { base: number; cgst: number; sgst: number }
  >();
  for (const line of b.lines) {
    const totals = groups.get(line.rate) ?? { base: 0, cgst: 0, sgst: 0 };
    totals.base += line.base;
    totals.cgst += line.cgst;
    totals.sgst += line.sgst;
    groups.set(line.rate, totals);
  }
  return (
    <section className="paper">
      <strong>
        {b.quote
          ? "Preview · No sale recorded"
          : "Local test · Accountant review required"}
      </strong>
      <h2>
        {b.kind} {b.number}
      </h2>
      <b>{b.seller.name}</b>
      <div>
        {b.seller.address} · {b.seller.pin}
      </div>
      {b.seller.gstin && (
        <div>
          GSTIN {b.seller.gstin} · State {b.seller.gstin.slice(0, 2)} · Local
          supply · Reverse charge No
        </div>
      )}
      {b.seller.tax === "Composition" && (
        <p>
          Composition taxable person, not eligible to collect tax on supplies
        </p>
      )}
      {b.issued && <div>{stamp(b.issued)} IST · Walk-in customer</div>}
      {b.original && (
        <p>
          Against {b.original} · {stamp(b.original_date!)} · {b.reason}
        </p>
      )}
      {b.token && <h3>Service token #{b.token}</h3>}
      {b.lines.map((l, i) => (
        <div className="billRow" key={i}>
          <div>
            <b>{l.name}</b> {l.sku}
            <small>
              {l.qty}
              {l.grams ? " g" : l.qty === 1 ? " unit" : " units"} ×{" "}
              {money(l.price)} / {l.grams ? l.grams + " g" : "unit"}{" "}
              {l.hsn && " · HSN/SAC " + l.hsn}
            </small>
            {b.seller.tax === "Regular" && (
              <small>
                Taxable {money(l.base)} · CGST {l.rate / 200}% {money(l.cgst)} ·
                SGST {l.rate / 200}% {money(l.sgst)}
              </small>
            )}
          </div>
          <b>{money(l.total)}</b>
        </div>
      ))}
      {b.seller.tax === "Regular" && (
        <section className="taxSummary">
          <h3>GST by rate</h3>
          {[...groups]
            .sort(([a], [b]) => a - b)
            .map(([rate, row]) => (
              <div key={rate} className="billRow">
                <b>{rate / 100}% GST</b>
                <span>
                  Base {money(row.base)} · CGST {money(row.cgst)} · SGST{" "}
                  {money(row.sgst)}
                </span>
              </div>
            ))}
        </section>
      )}
      {b.original && b.final_credit !== undefined && (
        <p>
          {b.final_credit ? "Final credit" : "Partial credit"} · Previously
          credited {money(b.prior_credit ?? 0)}
        </p>
      )}
      <p>
        {tender[b.payment]} · Tax included {money(b.tax)}
      </p>
      <h2>
        {b.original ? "Credit" : "Total"} {money(b.total)}
      </h2>
      {b.payment !== "cash" && (
        <div>Manually recorded · No gateway verification</div>
      )}
      {b.number && <p>Authorised signature __________________</p>}
    </section>
  );
}
