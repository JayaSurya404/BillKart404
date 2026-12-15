"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Plus, Pencil, Search, Utensils } from "lucide-react";
import { Brand } from "../brand";
import { ShopQR } from "./qr";
import "./menu.css";

type Category = { id: string; revision: number; name: string; active: boolean };
type Product = Category & {
  category_id: string;
  parent_id?: string | null;
  tamil: string;
  available: boolean;
  price_paise: number;
};
type Menu = {
  shop: string;
  code: string | null;
  categories: Category[];
  products: Product[];
};
type Entry = Category | Product;
const money = (p: number) => (p / 100).toFixed(2);
async function request(entry?: Entry | { enabled: boolean }) {
  const shop = new URLSearchParams(location.search).get("shop");
  const qr = entry && "enabled" in entry;
  const res = await fetch(
    "/merchant?action=" +
      (qr ? "qr" : "menu") +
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
                  kind: "category_id" in entry ? "product" : "category",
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
  const [menu, setMenu] = useState<Menu>();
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
      setMenu({ ...menu, code });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Check the menu link and retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  function start(entry: Entry) {
    setError("");
    setNotice("");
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
      if ("category_id" in saved) {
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
    if ("category_id" in edit) {
      const [whole, fraction = ""] = read("price").split(".");
      const price_paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
      if (
        !Number.isInteger(price_paise) ||
        price_paise < 1 ||
        price_paise > 99999999
      )
        return setError("Enter a price from ₹0.01 to ₹9,99,999.99.");
      void save({
        ...edit,
        name,
        active,
        category_id: edit.parent_id ? edit.category_id : read("category"),
        tamil: read("tamil"),
        price_paise,
        available: data.has("available"),
      });
    } else void save({ ...edit, name, active });
  }
  const products = menu?.products ?? [];
  const categories = menu?.categories ?? [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const parent = (p: Product) =>
    p.parent_id ? byId.get(p.parent_id) : undefined;
  const title = (p: Product) =>
    p.parent_id ? parent(p)?.name + " · " + p.name : p.name;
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
  const item = edit && "category_id" in edit ? edit : undefined;
  return (
    <div className="catalog">
      <header className="wrap">
        <Brand />
        <Link href="/shops">
          <ArrowLeft size={17} /> Shop settings
        </Link>
      </header>
      <main className="wrap">
        <div className="menuTitle">
          <div>
            <strong>{menu?.shop ?? "Merchant workspace"}</strong>
            <h1>Menu</h1>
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
                {item?.parent_id
                  ? "variant for " + parent(item)?.name
                  : item
                    ? "product"
                    : "category"}
              </h2>
              <label>
                {item?.parent_id ? "Variant" : item ? "Product" : "Category"}{" "}
                name
                <input
                  autoFocus
                  name="name"
                  required
                  maxLength={item ? 80 : 60}
                  defaultValue={edit.name}
                />
              </label>
              {item && (
                <>
                  <label>
                    Tamil name (optional)
                    <input
                      name="tamil"
                      lang="ta"
                      maxLength={120}
                      defaultValue={item.tamil}
                    />
                  </label>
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
                  <label>
                    Price (₹)
                    <input
                      name="price"
                      inputMode="decimal"
                      required
                      pattern="[0-9]{1,6}([.][0-9]{1,2})?"
                      title="Up to six digits and two decimal places"
                      defaultValue={
                        item.price_paise ? money(item.price_paise) : ""
                      }
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      name="available"
                      defaultChecked={item.available}
                    />{" "}
                    In stock
                  </label>
                </>
              )}
              <label>
                <input
                  type="checkbox"
                  name="active"
                  defaultChecked={edit.active}
                />{" "}
                {item
                  ? item.parent_id
                    ? "Show when the product and category are visible"
                    : "Show product and listed variants when category is visible"
                  : "Show category and its listed products"}
              </label>
              <div className="actions">
                <button className="primary">
                  {busy
                    ? "Saving…"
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
              <ShopQR
                shop={menu.shop}
                code={menu.code}
                busy={busy}
                share={share}
              />
              <div className="menuTools">
                <div className="actions">
                  <button aria-pressed={!filter} onClick={() => setFilter("")}>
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
                  Edit category
                </button>
              )}
              {!visible.length && (
                <div className="empty">
                  <Utensils />
                  <h2>
                    {!categories.length
                      ? "Create your first category"
                      : search
                        ? "No matching products"
                        : "Add your first product here"}
                  </h2>
                  <p>
                    {!categories.length
                      ? "Group dishes into sections like Tiffin and Drinks."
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
  );
}
