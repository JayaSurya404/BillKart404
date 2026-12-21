import { useCallback, useState, useRef, useEffect } from "react";
import { ShoppingBag, X } from "lucide-react";
import { useCash } from "./cash";

type Option = {
  id: string;
  name: string;
  tamil: string;
  price: number;
  available: boolean;
};
export type Dish = {
  image_id: string | null;
  weight_grams: number | null;
  modifiers: Option[];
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
            /^[0-9a-f-]{36}(#[1-9][0-9]{0,6})?(:[0-9a-f-]{36}){0,8}$/.test(
              id,
            ) &&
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

// A changed pack size must never silently replace a saved serving.
function packKey(d: Dish) {
  return d.weight_grams ? d.id + "#" + d.weight_grams : d.id;
}
function configured(items: Dish[], key: string) {
  const [id, ...ids] = key.split(":");
  const base = items.find((d) => packKey(d) === id);
  if (!base) return undefined;
  if (!ids.length) return { ...base, id: key };
  const choices = ids.map((mid) => base.modifiers.find((m) => m.id === mid));
  if (choices.some((m) => !m)) return undefined;
  const selected = choices as Option[];
  return {
    ...base,
    id: key,
    name: [base.name, ...selected.map((m) => m.name)].join(" + "),
    tamil: [
      base.tamil || base.name,
      ...selected.map((m) => m.tamil || m.name),
    ].join(" + "),
    price: base.price + selected.reduce((sum, m) => sum + m.price, 0),
    available: base.available && selected.every((m) => m.available),
  };
}
function line(key: string, quantity: number) {
  const [pack, ...modifiers] = key.split(":");
  const [id, grams] = pack.split("#");
  return {
    id,
    quantity,
    modifiers,
    weight_grams: grams ? Number(grams) : null,
  };
}

export function useCart(
  code: string,
  items: Dish[],
  ta: boolean,
  staff?: string,
  upi = false,
) {
  const key =
    "billkart:cart:v1:" + (staff ? "staff:" + staff + ":" : "") + code;
  const [counts, setCounts] = useState<Counts>({});
  useEffect(() => {
    queueMicrotask(() => setCounts(restore(key)));
  }, [key]);
  const [temporary, setTemporary] = useState(false);
  const [parcel, setParcel] = useState(false);
  const [pickup, setPickup] = useState("");
  const [permission, allow] = useState(false);
  const [checking, setBusy] = useState(false);
  const [result, setResult] = useState<{
    items: Dish[];
    message: string;
    valid?: boolean;
    fee?: number;
    saving?: number;
  }>();
  const picker = useRef<HTMLDialogElement>(null);
  const [editing, choose] = useState("");
  const [picked, pick] = useState<string[]>([]);
  const product = items.find((d) => packKey(d) === editing);
  const selection = [editing, ...picked].join(":");
  const preview = configured(items, selection);
  const dialog = useRef<HTMLDialogElement>(null);
  const clearCart = useCallback(() => {
    dialog.current?.close();
    setCounts({});
    setPickup("");
    allow(false);
    setParcel(false);
    setResult(undefined);
    try {
      localStorage.removeItem(key);
    } catch {
      setTemporary(true);
    }
    window.scrollTo(0, 0);
  }, [key]);
  const cash = useCash(code, ta, clearCart, staff, upi);
  const busy = checking || cash.pending;
  const ids = Object.keys(counts);
  const rows = ids.map((id) => ({
    id,
    quantity: counts[id],
    dish: configured(items, id),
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
  function controls(d: Dish, inCart = false) {
    const rowKey = inCart ? d.id : packKey(d);
    if (!inCart && d.available && d.modifiers.length)
      return (
        <button
          className="addDish"
          disabled={busy}
          aria-label={(ta ? "தேர்வு " : "Customize ") + name(d)}
          onClick={() => {
            choose(rowKey);
            pick([]);
            picker.current?.showModal();
          }}
        >
          {ta ? "தேர்வு" : "Customize"} +
        </button>
      );
    const n = counts[rowKey] ?? 0;
    if (!n)
      return d.available ? (
        <button
          className="addDish"
          disabled={busy || ids.length >= 40}
          aria-label={(ta ? "சேர்க்க " : "Add ") + name(d)}
          onClick={() => update(rowKey, 1)}
        >
          {ta ? "சேர்க்க" : "Add"} +
        </button>
      ) : null;
    return (
      <div className="stepper">
        <button
          aria-label={(ta ? "குறைக்க " : "Decrease ") + name(d)}
          disabled={busy}
          onClick={() => update(rowKey, n - 1)}
        >
          −
        </button>
        <b>{n}</b>
        <button
          aria-label={(ta ? "அதிகரிக்க " : "Increase ") + name(d)}
          disabled={busy || n >= 99 || !d.available}
          onClick={() => update(rowKey, n + 1)}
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
          parcel,
          lines: rows.map(({ id, quantity }) => line(id, quantity)),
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
            : data.status !== "open" || data.subtotal !== total
              ? ta
                ? "மெனு மாறியுள்ளது. புதுப்பிக்கவும்."
                : "Menu changed. Refresh and review the cart."
              : (ta ? "சரிபார்த்த தொகை " : "Verified total ") +
                money(data.total_paise);
      setResult({
        items,
        message,
        valid: data.status === "open" && data.subtotal === total,
        fee: data.fee,
        saving: data.saving,
      });
    } catch {
      setResult({ items, message: fail });
    } finally {
      setBusy(false);
    }
  }
  const title = ta ? "கூடை" : "Your cart";
  const panel = (
    <>
      <dialog
        className="cartSheet"
        ref={picker}
        aria-label={ta ? "தேர்வு" : "Customize"}
      >
        <div className="cartHead">
          <h2>{product && name(product)}</h2>
          <button
            aria-label={ta ? "மூடு" : "Close choices"}
            onClick={() => picker.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <p>
          {ta
            ? "விருப்பத் தேர்வுகள் · அதிகபட்சம் 8"
            : "Optional extras · choose up to 8"}
        </p>
        {product?.modifiers.map((m) => (
          <label className="cartLine extraChoice" key={m.id}>
            <input
              type="checkbox"
              checked={picked.includes(m.id)}
              disabled={
                !picked.includes(m.id) && (!m.available || picked.length >= 8)
              }
              onChange={(e) =>
                pick(
                  e.target.checked
                    ? [...picked, m.id].sort()
                    : picked.filter((id) => id !== m.id),
                )
              }
            />
            <span>{ta && m.tamil ? m.tamil : m.name}</span>
            <b>
              {!m.available
                ? ta
                  ? "தீர்ந்துவிட்டது"
                  : "Sold out"
                : m.price
                  ? "+" + money(m.price)
                  : ta
                    ? "இலவசம்"
                    : "Free"}
            </b>
          </label>
        ))}
        {!preview?.available && (
          <p role="alert">
            {ta ? "கிடைக்கவில்லை" : "Unavailable. Close and review the menu."}
          </p>
        )}
        <button
          className="checkCart"
          disabled={
            busy ||
            !preview?.available ||
            (counts[selection] ?? 0) >= 99 ||
            (!counts[selection] && ids.length >= 40)
          }
          onClick={() => {
            update(selection, (counts[selection] ?? 0) + 1);
            picker.current?.close();
          }}
        >
          {ta ? "கூடையில் சேர்க்க" : "Add to cart"} · {money(preview?.price ?? 0)}
        </button>
      </dialog>
      {ids.length ? (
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
            <div className="cartProgress">
              {result?.items === items && result.valid && !invalid
                ? ta
                  ? "தொகை சரிபார்க்கப்பட்டது"
                  : "Total verified"
                : ta
                  ? "பொருட்களைச் சரிபார்க்கவும்"
                  : "Review your items"}
            </div>
            {rows.map(({ dish, id, quantity }) => (
              <div key={id} className="cartLine">
                <div>
                  <b>
                    {dish
                      ? name(dish)
                      : ta
                        ? "கிடைக்கவில்லை"
                        : "Item or pack changed. Remove and reselect."}
                  </b>
                  {dish?.available ? (
                    <div>
                      {money(dish.price)} × {quantity} ={" "}
                      {money(dish.price * quantity)}
                      {dish.weight_grams && quantity > 1 && (
                        <small>
                          {" "}
                          ·{" "}
                          {dish.weight_grams * quantity >= 1000
                            ? (dish.weight_grams * quantity) / 1000 + " kg"
                            : dish.weight_grams * quantity + " g"}{" "}
                          {ta ? "மொத்தம்" : "total"}
                        </small>
                      )}
                    </div>
                  ) : (
                    <div>{ta ? "கிடைக்கவில்லை" : "Unavailable"}</div>
                  )}
                </div>
                {dish?.available ? (
                  controls(dish, true)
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
              <fieldset className="choices" disabled={busy || !!cash.ticket}>
                <legend>{ta ? "ஆர்டர் விவரம்" : "Order details"}</legend>
                <label>
                  <input
                    type="checkbox"
                    checked={parcel}
                    onChange={(e) => {
                      setParcel(e.target.checked);
                      setResult(undefined);
                    }}
                  />{" "}
                  {ta ? "பார்சல் வேண்டும்" : "Pack as parcel"}
                </label>
                <small>
                  {ta
                    ? "கட்டணமும் சலுகையும் தொகையைச் சரிபார்க்கும்போது காட்டப்படும்."
                    : "Check total to see parcel fees and available discounts."}
                </small>
                {!staff && (
                  <label>
                    {ta
                      ? "ஆர்டரைப் பெறப் பெயர் (விருப்பம்)"
                      : "Pickup nickname (optional)"}
                    <input
                      type="text"
                      maxLength={30}
                      autoComplete="off"
                      value={pickup}
                      onChange={(e) => {
                        setPickup(e.target.value);
                        allow(false);
                      }}
                    />
                  </label>
                )}
                {pickup.trim() && (
                  <label>
                    <input
                      type="checkbox"
                      checked={permission}
                      onChange={(e) => allow(e.target.checked)}
                    />{" "}
                    {ta
                      ? "இந்த ஆர்டரை அடையாளம் காண கவுண்டர் ஊழியர்கள் இந்தப் பெயரைப் பயன்படுத்த அனுமதிக்கிறேன். ரசீதில் பெயரை நீக்கலாம்."
                      : "I allow counter staff to use this nickname to identify my order. I can remove it on the receipt."}
                  </label>
                )}
              </fieldset>
            )}
            {!invalid && (
              <div className="cartHead">
                <b>{ta ? "மதிப்பீடு" : "Item subtotal"}</b>
                <b>{money(total)}</b>
              </div>
            )}
            {result?.items === items && result.valid && (
              <>
                {parcel && (
                  <p>
                    {ta ? "பார்சல் கட்டணம்" : "Parcel fee"} +
                    {money(result.fee ?? 0)}
                  </p>
                )}
                {!!result.saving && (
                  <p>
                    {ta ? "கடை தள்ளுபடி" : "Shop discount"} −
                    {money(result.saving)}
                  </p>
                )}
              </>
            )}
            <div role="status">
              {result?.items === items ? result.message : ""}
            </div>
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
                {ta ? "ஆர்டர் நிலை" : "View existing order"}
              </button>
            ) : result?.items === items && result.valid && !invalid ? (
              <button
                className="checkCart"
                disabled={busy || (!!pickup.trim() && !permission)}
                onClick={() =>
                  cash.send(
                    rows.map(({ id, quantity, dish }) => ({
                      ...line(id, quantity),
                      price: dish!.price,
                    })),
                    {
                      parcel,
                      fee: result.fee,
                      saving: result.saving,
                      pickup: pickup.trim() || undefined,
                      consent: pickup.trim()
                        ? ta
                          ? "pickup-v1-ta"
                          : "pickup-v1-en"
                        : undefined,
                    },
                  )
                }
              >
                {upi
                  ? ta
                    ? "ஆர்டர் செய்யவும் · கவுண்டர் அல்லது Razorpay சோதனை"
                    : "Place order · Counter or Razorpay test"
                  : staff
                    ? ta
                      ? "பில் உருவாக்கு"
                      : "Create unpaid counter bill"
                    : ta
                      ? "ஆர்டர் செய்யவும் · கவுண்டரில் பணம் செலுத்தவும்"
                      : "Place order · Pay at counter"}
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
      ) : null}
    </>
  );
  return {
    controls,
    panel,
    browsing:
      !busy &&
      !editing &&
      !units &&
      !cash.ticket &&
      !cash.receipt &&
      !cash.error,
    receipt: cash.panel,
    bill: cash.receipt,
    next: cash.dismiss,
  };
}
