import { useState, useRef, useEffect } from "react";
import { ShoppingBag, X } from "lucide-react";
import { useCash } from "./cash";

export type Dish = {
  id: string;
  category: string;
  name: string;
  tamil: string;
  price: number;
  available: boolean;
};
type Counts = Record<string, number>;
const money = (p: number) => "₹" + (p / 100).toFixed(p % 100 ? 2 : 0);
function restore(key: string): Counts {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(
      Object.entries<number>(saved)
        .filter(
          ([id, n]) =>
            /^[0-9a-f-]{36}$/.test(id) &&
            Number.isInteger(n) &&
            n >= 1 &&
            n <= 99,
        )
        .slice(0, 40),
    );
  } catch {
    return {};
  }
}

export function useCart(code: string, items: Dish[], ta: boolean) {
  const key = "billkart:cart:v1:" + code;
  const [counts, setCounts] = useState<Counts>({});
  useEffect(() => {
    queueMicrotask(() => setCounts(restore(key)));
  }, [key]);
  const [temporary, setTemporary] = useState(false);
  const [checking, setBusy] = useState(false);
  const [result, setResult] = useState<{
    items: Dish[];
    message: string;
    valid?: boolean;
  }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const cash = useCash(code, ta, () => {
    dialog.current?.close();
    setCounts({});
    setResult(undefined);
    try {
      localStorage.removeItem(key);
    } catch {
      setTemporary(true);
    }
    window.scrollTo(0, 0);
  });
  const busy = checking || cash.pending;
  const ids = Object.keys(counts);
  const rows = ids.map((id) => ({
    id,
    quantity: counts[id],
    dish: items.find((p) => p.id === id),
  }));
  const invalid = rows.some((r) => !r.dish?.available);
  const total = rows.reduce(
    (sum, r) => sum + (r.dish?.price ?? 0) * r.quantity,
    0,
  );
  const units = rows.reduce((sum, r) => sum + r.quantity, 0);
  const name = (d: Dish) => (ta && d.tamil ? d.tamil : d.name);
  function update(id: string, n: number) {
    const next = { ...counts };
    if (n) next[id] = n;
    else delete next[id];
    setResult(undefined);
    setCounts(next);
    if (!Object.keys(next).length) dialog.current?.close();
    try {
      if (Object.keys(next).length)
        localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  function controls(d: Dish) {
    const n = counts[d.id] ?? 0;
    if (!n)
      return d.available ? (
        <button
          className="addDish"
          disabled={busy || ids.length >= 40}
          aria-label={(ta ? "சேர்க்க " : "Add ") + name(d)}
          onClick={() => update(d.id, 1)}
        >
          {ta ? "சேர்க்க" : "Add"} +
        </button>
      ) : null;
    return (
      <div className="stepper">
        <button
          aria-label={(ta ? "குறைக்க " : "Decrease ") + name(d)}
          disabled={busy}
          onClick={() => update(d.id, n - 1)}
        >
          −
        </button>
        <b>{n}</b>
        <button
          aria-label={(ta ? "அதிகரிக்க " : "Increase ") + name(d)}
          disabled={busy || n >= 99 || !d.available}
          onClick={() => update(d.id, n + 1)}
        >
          +
        </button>
      </div>
    );
  }
  async function check() {
    setBusy(true);
    setResult(undefined);
    const fail = ta ? "மீண்டும் முயலவும்." : "Could not check. Please retry.";
    try {
      const response = await fetch("/public-menu/" + encodeURIComponent(code), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: rows.map(({ id, quantity }) => ({ id, quantity })),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        setResult({
          items,
          message:
            response.status === 429
              ? ta
                ? "ஒரு நிமிடம் காத்திருக்கவும்."
                : "Please wait a minute."
              : response.status === 404
                ? ta
                  ? "மெனு கிடைக்கவில்லை."
                  : "Menu link unavailable."
                : fail,
        });
        return;
      }
      const data = await response.json();
      const message =
        data.status === "paused"
          ? ta
            ? "ஆர்டர்கள் நிறுத்தப்பட்டுள்ளன."
            : "Orders paused. Try again when the shop resumes."
          : data.status === "closed"
            ? ta
              ? "கடை மூடப்பட்டுள்ளது."
              : "Shop closed. Check again during opening hours."
            : data.status !== "open" || data.total_paise !== total
              ? ta
                ? "மெனு மாறியுள்ளது. புதுப்பிக்கவும்."
                : "Menu changed. Refresh and review the cart."
              : (ta ? "சரிபார்த்த தொகை " : "Verified total ") +
                money(data.total_paise);
      setResult({
        items,
        message,
        valid: data.status === "open" && data.total_paise === total,
      });
    } catch {
      setResult({ items, message: fail });
    } finally {
      setBusy(false);
    }
  }
  const title = ta ? "கூடை" : "Your cart";
  const panel = ids.length ? (
    <>
      <button
        className="cartDock"
        onClick={() => {
          setResult(undefined);
          dialog.current?.showModal();
        }}
      >
        <ShoppingBag size={19} />
        {title} · {units}
        <span>{invalid ? (ta ? "சரிபார்" : "Review") : money(total)} ↑</span>
      </button>
      <dialog ref={dialog} className="cartSheet" aria-label={title}>
        <div className="cartHead">
          <h2>{title}</h2>
          <button
            aria-label={ta ? "மூடு" : "Close cart"}
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        {rows.map(({ dish, id, quantity }) => (
          <div key={id} className="cartLine">
            <div>
              <b>
                {dish
                  ? name(dish)
                  : ta
                    ? "கிடைக்கவில்லை"
                    : "Item no longer listed"}
              </b>
              {dish?.available ? (
                <div>
                  {money(dish.price)} × {quantity} ={" "}
                  {money(dish.price * quantity)}
                </div>
              ) : (
                <div>{ta ? "கிடைக்கவில்லை" : "Unavailable"}</div>
              )}
            </div>
            {dish?.available ? (
              controls(dish)
            ) : (
              <button disabled={busy} onClick={() => update(id, 0)}>
                {ta ? "நீக்கு" : "Remove"}
              </button>
            )}
          </div>
        ))}
        {temporary && (
          <p role="alert">
            {ta
              ? "இந்தப் பக்கத்தில் மட்டும் சேமிக்கப்பட்டது."
              : "Browser storage unavailable. Cart lasts until reload."}
          </p>
        )}
        {ids.length >= 40 && (
          <p>{ta ? "அதிகபட்சம் 40 வகைகள்" : "Limit of 40 different items"}</p>
        )}
        {!invalid && (
          <div className="cartHead">
            <b>{ta ? "மதிப்பீடு" : "Estimated total"}</b>
            <b>{money(total)}</b>
          </div>
        )}
        <div role="status">{result?.items === items ? result.message : ""}</div>
        {cash.error && <div role="alert">{cash.error}</div>}
        {cash.ticket ? (
          <button
            className="checkCart"
            disabled={busy}
            onClick={() => {
              dialog.current?.close();
              window.scrollTo(0, 0);
            }}
          >
            {ta ? "ஆர்டர் நிலை" : "View existing cash order"}
          </button>
        ) : result?.items === items && result.valid && !invalid ? (
          <button
            className="checkCart"
            disabled={busy}
            onClick={() =>
              cash.send(
                rows.map(({ id, quantity, dish }) => ({
                  id,
                  quantity,
                  price: dish!.price,
                })),
              )
            }
          >
            {ta
              ? "ஆர்டர் செய்யவும் · கவுண்டரில் பணம் செலுத்தவும்"
              : "Place order · Pay cash at counter"}
          </button>
        ) : (
          <button
            className="checkCart"
            disabled={busy || invalid}
            onClick={check}
          >
            {busy ? "…" : ta ? "தொகையைச் சரிபார்" : "Check total"}
          </button>
        )}
      </dialog>
    </>
  ) : null;
  return { controls, panel, receipt: cash.panel };
}
