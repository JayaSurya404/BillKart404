"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil, Search, QrCode } from "lucide-react";
import { Workspace } from "../workspace";
import { Schedule, describe, type WindowSlot } from "./schedule";
import { PhotoEditor } from "./photo";
import { Stock, type Inventory } from "./stock";
import { CheckoutRules, type Rules } from "./checkout";
import { ShopQR, type Change, type Desk } from "./qr";
import "./menu.css";

type Category = {
  schedule?: WindowSlot[];
  id: string;
  revision: number;
  name: string;
  active: boolean;
};
type Product = Category & {
  category_id: string;
  parent_id?: string | null;
  image_id?: string | null;
  weight_grams?: number | null;
  tamil: string;
  available: boolean;
  price_paise: number;
};
type Modifier = Omit<
  Product,
  "category_id" | "parent_id" | "weight_grams" | "image_id"
> & {
  product_id: string;
};
type Menu = {
  stock: Record<string, Inventory>;
  checkout: Rules | null;
  counters: Desk[];
  modifiers: Modifier[];
  shop: string;
  code: string | null;
  categories: Category[];
  products: Product[];
};
type Entry = Category | Product | Modifier;
const money = (p: number) => (p / 100).toFixed(2);
async function request(entry?: Entry | Change | { enabled: boolean }) {
  const shop = new URLSearchParams(location.search).get("shop");
  const qr = entry && ("enabled" in entry || "menu_code" in entry);
  const res = await fetch(
    "/merchant?action=" +
      (entry && "menu_code" in entry ? "counter-qr" : qr ? "qr" : "menu") +
      "&shop=" +
      encodeURIComponent(shop ?? ""),
    {
      method: entry ? "POST" : "GET",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: entry
        ? JSON.stringify(
            qr
              ? entry
              : {
                  ...entry,
                  image_id: undefined,
                  kind:
                    "product_id" in entry
                      ? "modifier"
                      : "category_id" in entry
                        ? "product"
                        : "category",
                },
          )
        : undefined,
    },
  );
  if (res.status === 401) location.replace("/login");
  if (!res.ok)
    throw Error(
      res.status === 409
        ? "Name already used or entry changed. Check the name or reload before retrying."
        : res.status === 403
          ? "Only this shop’s owner can manage its menu."
          : res.status === 422
            ? "Check the name, category and price."
            : res.status === 429
              ? "Too many requests. Wait a minute and retry."
              : "Could not reach your menu. Reload to check the latest changes.",
    );
  return res.json();
}

export default function MenuPage() {
  const [photo, setPhoto] = useState<Product>();
  const [menu, setMenu] = useState<Menu>();
  const [schedule, setSchedule] = useState<WindowSlot[]>([]);
  const [unit, setUnit] = useState("each");
  const [weight, setWeight] = useState("");
  const [edit, setEdit] = useState<Entry>();
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    request()
      .then((data) => {
        if (active) setMenu(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  async function share(enabled: boolean) {
    if (!menu || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { code } = await request({ enabled });
      setMenu({ ...menu, code, counters: code ? menu.counters : [] });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Check the menu link and retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function manage(change: Change): Promise<Desk[] | undefined> {
    if (!menu || busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const { counters } = await request(change);
      setMenu({ ...menu, counters });
      setNotice(
        change.action === "revoke"
          ? "Counter QR revoked."
          : change.action === "replace"
            ? "New QR ready. Replace the old print."
            : "Counter QR ready.",
      );
      return counters;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Reload the menu to check counter links.",
      );
    } finally {
      setBusy(false);
    }
  }
  function start(entry: Entry) {
    setError("");
    setNotice("");
    const grams = "category_id" in entry ? entry.weight_grams : null;
    setUnit(!grams ? "each" : grams >= 1000 ? "kg" : "g");
    setWeight(grams ? String(grams >= 1000 ? grams / 1000 : grams) : "");
    setSchedule(entry.schedule ?? []);
    setEdit(entry);
  }
  function fresh() {
    return { name: "", revision: 0, id: crypto.randomUUID(), active: true };
  }
  async function save(entry: Entry) {
    if (!menu || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request(entry);
      const saved = { ...entry, revision: result.revision };
      function replace<T extends Entry>(rows: T[], row: T) {
        return [...rows.filter((x) => x.id !== row.id), row].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      }
      if ("product_id" in saved) {
        setMenu({ ...menu, modifiers: replace(menu.modifiers, saved) });
      } else if ("category_id" in saved) {
        setMenu({
          ...menu,
          products: replace(
            menu.products.map((p) =>
              p.parent_id === saved.id
                ? { ...p, category_id: saved.category_id }
                : p,
            ),
            saved,
          ),
        });
        if (edit) {
          setSearch("");
          if (filter) setFilter(saved.category_id);
        }
      } else {
        setMenu({ ...menu, categories: replace(menu.categories, saved) });
        setFilter(saved.id);
        setSearch("");
      }
      setEdit(undefined);
      setNotice(entry.name + " saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!edit) return;
    const data = new FormData(e.currentTarget);
    const read = (key: string) => String(data.get(key) ?? "").trim();
    const name = read("name");
    if (!name) return setError("Enter a name.");
    const active = data.has("active");
    if ("price_paise" in edit) {
      const [whole, fraction = ""] = read("price").split(".");
      const price_paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
      if ("product_id" in edit) {
        if (
          !Number.isInteger(price_paise) ||
          price_paise < 0 ||
          price_paise > 9999999
        )
          return setError("Enter an extra price from ₹0 to ₹99,999.99.");
        void save({
          ...edit,
          name,
          active,
          tamil: read("tamil"),
          price_paise,
          available: data.has("available"),
        });
        return;
      }
      if (
        !Number.isInteger(price_paise) ||
        price_paise < 1 ||
        price_paise > 99999999
      )
        return setError("Enter a price from ₹0.01 to ₹9,99,999.99.");
      let weight_grams: number | null = null;
      if (unit !== "each") {
        if (
          !(unit === "kg" ? /^\d{1,4}(\.\d{1,3})?$/ : /^\d{1,7}$/).test(weight)
        )
          return setError(
            "Enter whole grams or kilograms with up to three decimal places.",
          );
        const [wholeGrams, part = ""] = weight.split(".");
        weight_grams =
          unit === "kg"
            ? Number(wholeGrams) * 1000 + Number(part.padEnd(3, "0"))
            : Number(weight);
        if (weight_grams < 1 || weight_grams > 1000000)
          return setError("Pack weight must be between 1 g and 1,000 kg.");
      }
      void save({
        ...edit,
        name,
        active,
        weight_grams,
        category_id: edit.parent_id ? edit.category_id : read("category"),
        tamil: read("tamil"),
        price_paise,
        available: data.has("available"),
      });
    } else {
      if (schedule.some((s) => !s.days.length || s.opens === s.closes))
        return setError(
          "Select days and different start and end times for each period.",
        );
      void save({ ...edit, name, active, schedule });
    }
  }
  const products = menu?.products ?? [];
  const categories = menu?.categories ?? [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const parent = (p: Product) =>
    p.parent_id ? byId.get(p.parent_id) : undefined;
  const title = (p: Product) =>
    (p.parent_id ? parent(p)?.name + " · " + p.name : p.name) +
    (p.weight_grams
      ? " · " +
        (p.weight_grams >= 1000
          ? p.weight_grams / 1000 + " kg"
          : p.weight_grams + " g")
      : "");
  const visible = products
    .filter(
      (p) =>
        (!filter || filter === p.category_id) &&
        [title(p), p.tamil, parent(p)?.tamil]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => title(a).localeCompare(title(b)));
  const selected = categories.find((c) => c.id === filter);
  const modifier = edit && "product_id" in edit ? edit : undefined;
  const priced = edit && "price_paise" in edit ? edit : undefined;
  const target = modifier && byId.get(modifier.product_id);
  const item = edit && "category_id" in edit ? edit : undefined;
  return (
    <Workspace page="menu">
      <div className="catalog">
        <main className="wrap">
          <div className="menuTitle">
            <div>
              <strong>{menu?.shop ?? "Merchant workspace"}</strong>
              <h1>Products &amp; QR</h1>
            </div>
            {menu && !edit && (
              <div className="actions">
                <button disabled={busy} onClick={() => start(fresh())}>
                  <Plus size={17} />
                  Category
                </button>
                <button
                  className="primary"
                  disabled={busy || !categories.length}
                  onClick={() =>
                    start({
                      ...fresh(),
                      category_id: filter || categories[0].id,
                      tamil: "",
                      price_paise: 0,
                      available: true,
                    })
                  }
                >
                  <Plus size={17} />
                  Product
                </button>
              </div>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {!menu && !error && <p role="status">Loading menu…</p>}
          {edit ? (
            <form key={edit.id} onSubmit={submit}>
              <fieldset disabled={busy}>
                <h2>
                  {edit.revision ? "Edit" : "Add"}{" "}
                  {target
                    ? "modifier for " + title(target)
                    : item?.parent_id
                      ? "variant for " + parent(item)?.name
                      : item
                        ? "product"
                        : "category"}
                </h2>
                <label>
                  {modifier
                    ? "Modifier"
                    : item?.parent_id
                      ? "Variant"
                      : item
                        ? "Product"
                        : "Category"}{" "}
                  name
                  <input
                    autoFocus
                    name="name"
                    required
                    maxLength={item ? 80 : 60}
                    defaultValue={edit.name}
                  />
                </label>
                {priced && (
                  <>
                    <label>
                      Tamil name (optional)
                      <input
                        name="tamil"
                        lang="ta"
                        maxLength={120}
                        defaultValue={priced.tamil}
                      />
                    </label>
                    {item && (
                      <label>
                        Category
                        <select
                          disabled={!!item.parent_id}
                          name="category"
                          defaultValue={item.category_id}
                        >
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {c.active ? "" : " (hidden)"}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {item && (
                      <>
                        <label>
                          Sold by
                          <select
                            value={unit}
                            onChange={(e) => {
                              setUnit(e.target.value);
                              setWeight("");
                            }}
                          >
                            <option value="each">Each / serving</option>
                            <option value="g">Fixed pack · grams (g)</option>
                            <option value="kg">
                              Fixed pack · kilograms (kg)
                            </option>
                          </select>
                        </label>
                        {unit !== "each" && (
                          <label>
                            Weight per pack ({unit})
                            <input
                              name="weight"
                              inputMode={unit === "kg" ? "decimal" : "numeric"}
                              required
                              maxLength={8}
                              value={weight}
                              onChange={(e) => setWeight(e.target.value)}
                              placeholder={unit === "kg" ? "1.25" : "250"}
                            />
                            <small>
                              Enter whole grams or up to 3 decimals in kg.
                              Customers order whole packs.
                            </small>
                          </label>
                        )}
                      </>
                    )}
                    <label>
                      {modifier
                        ? "Extra price per serving (₹) · 0 for free"
                        : unit === "each"
                          ? "Price (₹)"
                          : "Price per pack (₹)"}
                      <input
                        name="price"
                        inputMode="decimal"
                        required
                        pattern="[0-9]{1,6}([.][0-9]{1,2})?"
                        title="Up to six digits and two decimal places"
                        defaultValue={
                          priced.price_paise || modifier
                            ? money(priced.price_paise)
                            : ""
                        }
                      />
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        name="available"
                        defaultChecked={priced.available}
                      />{" "}
                      In stock
                    </label>
                  </>
                )}
                {!priced && <Schedule slots={schedule} change={setSchedule} />}
                <label>
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={edit.active}
                  />{" "}
                  {modifier
                    ? "Offer this choice when the item is visible"
                    : item
                      ? item.parent_id
                        ? "Show when the product and category are visible"
                        : "Show product and listed variants when category is visible"
                      : "Show category and its listed products"}
                </label>
                <div className="actions">
                  <button className="primary">
                    {busy
                      ? "Saving…"
                      : modifier
                        ? "Save modifier"
                        : item?.parent_id
                          ? "Save variant"
                          : item
                            ? "Save product"
                            : "Save category"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEdit(undefined);
                      setError("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </fieldset>
            </form>
          ) : (
            menu && (
              <>
                {photo && (
                  <PhotoEditor
                    id={photo.id}
                    title={title(photo)}
                    current={photo.image_id}
                    revision={photo.revision}
                    close={() => setPhoto(undefined)}
                    save={(result) => {
                      setMenu({
                        ...menu,
                        products: menu.products.map((p) =>
                          p.id === photo.id ? { ...p, ...result } : p,
                        ),
                      });
                      setNotice(
                        title(photo) +
                          (result.image_id
                            ? " photo saved."
                            : " photo removed."),
                      );
                      setPhoto(undefined);
                    }}
                  />
                )}
                <CheckoutRules
                  initial={menu.checkout}
                  onSaved={(checkout) => setMenu({ ...menu, checkout })}
                />
                <ShopQR
                  counters={menu.counters}
                  manage={manage}
                  shop={menu.shop}
                  code={menu.code}
                  busy={busy}
                  share={share}
                />
                <div className="menuTools">
                  <div className="actions">
                    <button
                      aria-pressed={!filter}
                      onClick={() => setFilter("")}
                    >
                      All · {products.length}
                    </button>
                    {categories.map((c) => (
                      <button
                        key={c.id}
                        aria-pressed={filter === c.id}
                        onClick={() => setFilter(c.id)}
                      >
                        {c.name}
                        {!c.active && " · Hidden"}
                      </button>
                    ))}
                  </div>
                  <label className="find">
                    <Search size={18} />
                    <input
                      aria-label="Search products"
                      placeholder="Search products"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                </div>
                {selected && (
                  <button disabled={busy} onClick={() => start(selected)}>
                    <Pencil size={15} />
                    Edit category & schedule
                  </button>
                )}
                {!visible.length && (
                  <div className="empty">
                    <QrCode />
                    <h2>
                      {!categories.length
                        ? "Create your first category"
                        : search
                          ? "No matching products"
                          : "Add your first product here"}
                    </h2>
                    <p>
                      {!categories.length
                        ? "Group products or services into categories so customers can find them quickly."
                        : search
                          ? "Try a different name or category."
                          : "Use + Product to add a name and price."}
                    </p>
                  </div>
                )}
                {categories.map((c) => {
                  const rows = visible.filter((p) => p.category_id === c.id);
                  if (!rows.length) return null;
                  return (
                    <section key={c.id}>
                      <h2>
                        {c.name}
                        {!c.active && " · Hidden"}
                      </h2>
                      {c.schedule?.map((slot, i) => (
                        <small key={i}>{describe(slot)}</small>
                      ))}
                      {rows.map((p) => (
                        <div key={p.id} className="dish">
                          <div>
                            <b>{title(p)}</b>
                            {p.tamil && <span lang="ta">{p.tamil}</span>}
                            {(!p.active ||
                              !c.active ||
                              parent(p)?.active === false) && (
                              <small>Hidden from menu</small>
                            )}
                            <Stock
                              id={p.id}
                              name={title(p)}
                              initial={menu.stock[p.id]}
                              onSaved={(value) =>
                                setMenu(
                                  (current) =>
                                    current && {
                                      ...current,
                                      stock: {
                                        ...current.stock,
                                        [p.id]: value,
                                      },
                                    },
                                )
                              }
                            />
                            <div className="modifierTools">
                              <button
                                className="variant"
                                disabled={busy}
                                aria-label={"Photo for " + title(p)}
                                onClick={() => {
                                  setError("");
                                  setNotice("");
                                  setPhoto(p);
                                }}
                              >
                                {p.image_id ? "Manage photo" : "+ Photo"}
                              </button>
                              {!p.parent_id && (
                                <button
                                  className="variant"
                                  disabled={busy}
                                  aria-label={"Add variant for " + p.name}
                                  onClick={() =>
                                    start({
                                      ...fresh(),
                                      parent_id: p.id,
                                      category_id: p.category_id,
                                      tamil: "",
                                      price_paise: p.price_paise,
                                      available: true,
                                    })
                                  }
                                >
                                  <Plus size={14} />
                                  Variant
                                </button>
                              )}
                              <button
                                className="variant"
                                disabled={busy}
                                aria-label={"Add modifier for " + title(p)}
                                onClick={() =>
                                  start({
                                    ...fresh(),
                                    product_id: p.id,
                                    tamil: "",
                                    price_paise: 0,
                                    available: true,
                                  })
                                }
                              >
                                <Plus size={14} />
                                Modifier
                              </button>
                            </div>
                          </div>
                          <b>₹{money(p.price_paise)}</b>
                          <button
                            className={p.available ? "stock" : "sold"}
                            disabled={busy}
                            aria-label={
                              (p.available
                                ? "Mark sold out: "
                                : "Mark available: ") + title(p)
                            }
                            onClick={() =>
                              save({ ...p, available: !p.available })
                            }
                          >
                            {p.available ? "Available" : "Sold out"}
                          </button>
                          <button
                            disabled={busy}
                            aria-label={"Edit " + title(p)}
                            onClick={() => start(p)}
                          >
                            <Pencil size={15} /> Edit
                          </button>
                          {menu.modifiers
                            .filter((m) => m.product_id === p.id)
                            .map((m) => (
                              <div className="modifierRow" key={m.id}>
                                <div>
                                  <b>{m.name}</b> ·{" "}
                                  {m.price_paise
                                    ? "+₹" + money(m.price_paise)
                                    : "Free"}
                                  {!m.active && " · Hidden"}
                                  {m.tamil && <span lang="ta">{m.tamil}</span>}
                                </div>
                                <button
                                  className={m.available ? "stock" : "sold"}
                                  disabled={busy}
                                  aria-label={
                                    "Toggle stock for " +
                                    title(p) +
                                    " " +
                                    m.name
                                  }
                                  onClick={() =>
                                    save({ ...m, available: !m.available })
                                  }
                                >
                                  {m.available ? "Available" : "Sold out"}
                                </button>
                                <button
                                  disabled={busy}
                                  aria-label={"Edit " + title(p) + " " + m.name}
                                  onClick={() => start(m)}
                                >
                                  <Pencil size={15} />
                                  Edit
                                </button>
                              </div>
                            ))}
                        </div>
                      ))}
                    </section>
                  );
                })}
              </>
            )
          )}
        </main>
      </div>
    </Workspace>
  );
}
