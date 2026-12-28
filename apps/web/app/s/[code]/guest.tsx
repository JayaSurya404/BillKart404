"use client";
import { useEffect, useState } from "react";
import { Languages, Search, Store, Clock3, RefreshCw } from "lucide-react";
import Image from "next/image";
import { Counter } from "../../shops/counter";
import { Brand } from "../../brand";
import "./guest.css";
import { Sponsor } from "./sponsor";

import { useCart, type Dish } from "./cart";
import "./cart.css";
type Menu = {
  upi: boolean;
  counter: string | null;
  shop: string;
  language: string;
  status: "open" | "closed" | "paused";
  items: Dish[];
};
const labels = {
  en: {
    all: "All",
    menu: "Menu",
    open: "Open now",
    closed: "Closed now",
    paused: "Orders paused",
    sold: "Sold out",
    find: "Search the menu",
    none: "No matching items",
    empty: "No items listed yet",
    missing: "This menu link is unavailable.",
    limit: "Please wait a minute and retry.",
    error: "Couldn’t load the menu.",
    retry: "Refresh",
    loading: "Loading menu…",
  },
  ta: {
    all: "அனைத்தும்",
    menu: "உணவுப் பட்டியல்",
    open: "திறந்துள்ளது",
    closed: "மூடப்பட்டுள்ளது",
    paused: "ஆர்டர்கள் தற்காலிகமாக நிறுத்தப்பட்டுள்ளன",
    sold: "தீர்ந்துவிட்டது",
    find: "உணவைத் தேடுங்கள்",
    none: "பொருட்கள் கிடைக்கவில்லை",
    empty: "இன்னும் பொருட்கள் சேர்க்கப்படவில்லை",
    missing: "இந்த மெனு இணைப்பு கிடைக்கவில்லை.",
    limit: "ஒரு நிமிடம் கழித்து முயலவும்.",
    error: "மெனுவை ஏற்ற முடியவில்லை.",
    retry: "புதுப்பிக்க",
    loading: "மெனு ஏற்றப்படுகிறது…",
  },
};
export function GuestMenu({
  code,
  desk,
}: {
  code: string;
  desk?: { shop: string; role: string; name: string };
}) {
  const [menu, setMenu] = useState<Menu>();
  const [lang, language] = useState<"ta" | "en">();
  const [query, search] = useState("");
  const [category, select] = useState("");
  const [error, setError] = useState<"limit" | "missing" | "error">();
  const [slowTick, setSlowTick] = useState(-1);
  const [tick, refresh] = useState(0);
  const locale = lang ?? (menu?.language === "Tamil" ? "ta" : "en");
  const ta = locale === "ta";
  const t = labels[locale];
  useEffect(() => {
    let active = true;
    const slow = window.setTimeout(() => setSlowTick(tick), 3500);
    let timer: number | undefined;
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch("/public-menu/" + encodeURIComponent(code), {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!active) return;
        clearTimeout(slow);
        if (!res.ok) {
          setMenu(undefined);
          setError(
            res.status === 429
              ? "limit"
              : res.status === 404
                ? "missing"
                : "error",
          );
          return;
        }
        const data: Menu = await res.json();
        if (!active) return;
        setMenu(data);
        setError(undefined);
        select((previous) =>
          data.items.some((x) => x.category === previous) ? previous : "",
        );
        timer = window.setTimeout(() => {
          if (document.hidden) return;
          void load();
        }, 60000);
      } catch {
        clearTimeout(slow);
        if (active) {
          setMenu(undefined);
          setError("error");
        }
      }
    }
    function resume() {
      if (!document.hidden) {
        clearTimeout(timer);
        refresh((v) => v + 1);
      }
    }
    void load();
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      clearTimeout(slow);
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [code, tick]);
  const items = menu?.items ?? [];
  const cart = useCart(code, items, ta, desk?.shop, menu?.upi);
  if (desk && cart.bill)
    return (
      <main className="workspace deskBill">
        <Counter
          key={cart.bill.reference}
          initial={cart.bill}
          upiCode={menu?.upi ? code : undefined}
          shop={desk.shop}
          role={desk.role}
          name={desk.name}
          next={() => {
            cart.next();
            refresh((v) => v + 1);
          }}
        />
      </main>
    );
  const cats = [...new Set(items.map((d) => d.category))];
  const visible = items.filter(
    (d) =>
      (!category || category === d.category) &&
      (d.name + " " + d.tamil)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <main className="guestMenu" lang={locale}>
      <div className="guestBar">
        {desk ? <strong>{ta ? "கவுண்டர்" : "Point of sale"}</strong> : <Brand />}
        <button
          onClick={() => language(ta ? "en" : "ta")}
          lang={ta ? "en" : "ta"}
        >
          <Languages size={18} />
          {ta ? "English" : "தமிழ்"}
        </button>
      </div>
      {cart.receipt}
      {menu ? (
        <>
          <div className="shopSign">
            <div className="signLabel">
              <Store size={17} />
              {t.menu}
            </div>
            {desk ? <h2>{menu.shop}</h2> : <h1>{menu.shop}</h1>}
            {menu.counter && (
              <b>
                {ta ? "கவுண்டர்" : "Counter"} · {menu.counter}
              </b>
            )}
            <span className={"hours " + menu.status}>
              <Clock3 size={16} />
              {t[menu.status]}
            </span>
          </div>
          <div className="lookup">
            <Search size={19} />
            <input
              type="search"
              aria-label={t.find}
              placeholder={t.find}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="filters">
            {["", ...cats].map((c) => (
              <button
                key={c}
                aria-pressed={category === c}
                onClick={() => select(c)}
              >
                {c || t.all}
              </button>
            ))}
          </div>
          {!visible.length && (
            <div className="menuEmpty" role="status">
              <Store size={28} />
              <strong>{items.length ? t.none : t.empty}</strong>
              {items.length > 0 ? (
                <button
                  onClick={() => {
                    search("");
                    select("");
                  }}
                >
                  {ta ? "அனைத்தையும் காட்டு" : "Show all items"}
                </button>
              ) : (
                <span>
                  {ta
                    ? "கடையில் விசாரிக்கவும் அல்லது பின்னர் மீண்டும் பார்க்கவும்."
                    : "Ask the shop about availability or check back later."}
                </span>
              )}
            </div>
          )}
          {cats.map((c) => {
            const rows = visible.filter((d) => d.category === c);
            if (!rows.length) return null;
            return (
              <section className="productGroup" key={c}>
                <h2>
                  {c}
                  <span aria-hidden="true">{rows.length}</span>
                </h2>
                {rows.map((d) => (
                  <div className="foodLine" key={d.id}>
                    <div className="foodInfo">
                      {d.image_id && (
                        <Image
                          key={d.image_id}
                          className="foodPhoto"
                          src={"/public-menu/" + code + "?image=" + d.image_id}
                          alt=""
                          width={84}
                          height={84}
                          unoptimized
                          onError={(e) => {
                            e.currentTarget.hidden = true;
                          }}
                        />
                      )}
                      <b>{ta && d.tamil ? d.tamil : d.name}</b>
                      {d.tamil && (
                        <span lang={ta ? "en" : "ta"}>
                          {ta ? d.name : d.tamil}
                        </span>
                      )}
                      {!d.available && <small>{t.sold}</small>}
                    </div>
                    <div className="dishPrice">
                      <strong>
                        ₹{(d.price / 100).toFixed(d.price % 100 ? 2 : 0)}
                      </strong>
                      {cart.controls(d)}
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </>
      ) : (
        <p role="status">
          {error
            ? t[error]
            : slowTick === tick
              ? ta
                ? "\u0b9a\u0bc7\u0bb5\u0bc8 \u0ba4\u0bca\u0b9f\u0b99\u0bcd\u0b95\u0bc1\u0b95\u0bbf\u0bb1\u0ba4\u0bc1. \u0b9a\u0bb1\u0bcd\u0bb1\u0bc1 \u0baa\u0bca\u0bb1\u0bc1\u0b99\u0bcd\u0b95\u0bb3\u0bcd."
                : "Starting the menu service. This can take about a minute."
              : t.loading}
        </p>
      )}
      {(menu || error) && (
        <button
          className="reloadMenu"
          onClick={() => {
            setError(undefined);
            refresh((v) => v + 1);
          }}
        >
          <RefreshCw size={16} />
          {t.retry}
        </button>
      )}
      {menu && cart.panel}
      {!desk && !error && menu && visible.length > 0 && cart.browsing && (
        <Sponsor key={code} code={code} ta={ta} />
      )}
    </main>
  );
}
