import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Banknote,
  IndianRupee,
  ClipboardList,
  CreditCard,
  RefreshCw,
  ClipboardCheck,
  Wallet,
} from "lucide-react";

type Register = {
  day: string;
  closing: Record<string, number>;
  drawer: { expected: number };
};
type Ticket = {
  token: number;
  stage: "paid" | "preparing" | "ready";
  reference: string;
  counter: string | null;
  parcel: boolean;
};
const labels = { paid: "New", preparing: "Preparing", ready: "Ready" };
const amount = (paise: number) =>
  "₹" +
  (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function useReport<T>(path: string, version: number, post = false) {
  const [result, setResult] = useState<{ version: number; data?: T }>();
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          signal: controller.signal,
          ...(post
            ? {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "view" }),
              }
            : {}),
        });
        if (response.status === 401) {
          location.replace("/login");
          return;
        }
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) setResult({ version, data });
      } catch {
        if (!controller.signal.aborted) setResult({ version });
      }
    }
    void read();
    return () => controller.abort();
  }, [path, version, post]);
  return result?.version === version ? (result.data ?? null) : undefined;
}

function Totals({ shop, version }: { shop: string; version: number }) {
  const report = useReport<Register>(
    "/merchant?action=billing&shop=" + shop,
    version,
    true,
  );
  if (!report)
    return (
      <p className="dashState" role="status">
        {report === null
          ? "Sales unavailable. Check access and refresh."
          : "Loading today’s sales…"}
      </p>
    );
  const {
    cash = 0,
    external_upi = 0,
    external_card = 0,
    test_upi = 0,
    test_card = 0,
  } = report.closing;
  const external = external_upi + external_card;
  const metrics = [
    {
      icon: IndianRupee,
      name: "Net sales",
      value: cash + external,
      detail: "Cash and external payments",
    },
    {
      icon: Banknote,
      name: "Cash sales",
      value: cash,
      detail: "After refunds and credits",
    },
    {
      icon: CreditCard,
      name: "External payments",
      value: external,
      detail: "UPI and card terminal",
    },
    {
      icon: Wallet,
      name: "Expected in drawer",
      value: report.drawer.expected,
      detail: "Including adjustments",
    },
  ];
  return (
    <div>
      <div className="dashMetrics">
        {metrics.map(({ icon: Icon, name, value, detail }) => (
          <section key={name}>
            <h3>
              <Icon size={19} />
              {name}
            </h3>
            <strong>{amount(value)}</strong>
            <p>{detail}</p>
          </section>
        ))}
      </div>
      <div className="dashCaption">
        {report.day} · IST{" "}
        <span>
          Test UPI &amp; card excluded · {amount(test_upi + test_card)}
        </span>
      </div>
    </div>
  );
}

function Queue({ shop, version }: { shop: string; version: number }) {
  const report = useReport<{ orders: Ticket[] }>(
    "/merchant?action=kitchen&shop=" + shop,
    version,
  );
  return (
    <section className="dashQueue">
      <div className="dashHeading">
        <h2>
          <ClipboardList />
          Order queue {report && <span>{report.orders.length}</span>}
        </h2>
        <Link href={"/kitchen?shop=" + shop}>
          Open queue <ArrowUpRight size={16} />
        </Link>
      </div>
      {!report ? (
        <p role="status">
          {report === null
            ? "Queue unavailable. Check access and refresh."
            : "Loading orders…"}
        </p>
      ) : report.orders.length === 0 ? (
        <div className="dashEmpty">
          <ClipboardCheck size={30} />
          <h3>No active orders</h3>
          <p>Paid orders appear here until collected.</p>
        </div>
      ) : (
        report.orders.slice(0, 5).map((order) => (
          <div className="dashTicket" key={order.reference}>
            <b>#{order.token}</b>
            <span>
              {order.counter || "Counter"}
              {order.parcel ? " · Parcel" : ""}
            </span>
            <span className={order.stage}>{labels[order.stage]}</span>
          </div>
        ))
      )}
    </section>
  );
}

export function Overview({
  shop,
  owner,
  queue,
  children,
}: {
  shop: string;
  owner: boolean;
  queue: boolean;
  children: (refresh: () => void) => React.ReactNode;
}) {
  const [version, refresh] = useState(0);
  return (
    <>
      {(owner || queue) && (
        <div className="dashHeading dashActivity">
          <h2>{owner ? "Today’s overview" : "Orders"}</h2>
          <button onClick={() => refresh((v) => v + 1)} type="button">
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      )}
      {owner && <Totals shop={shop} version={version} />}
      <div className="dashColumns">
        {queue && <Queue shop={shop} version={version} />}
        {children(() => refresh((v) => v + 1))}
      </div>
    </>
  );
}
