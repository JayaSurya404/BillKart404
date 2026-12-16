"use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import { GuestMenu } from "../../s/[code]/guest";
import "../../shops/shops.css";

export default function Page({
  params,
}: {
  params: Promise<{ shop: string }>;
}) {
  const { shop } = use(params);
  const [desk, setDesk] = useState<{
    code: string;
    role: string;
    name: string;
    shop: string;
  }>();
  const [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch(
          "/merchant?action=assisted&shop=" + encodeURIComponent(shop),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
            cache: "no-store",
          },
        );
        if (!response.ok) throw Error();
        const result = await response.json();
        if (active) setDesk({ ...result, shop });
      } catch {
        if (active) fail(true);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [shop]);
  return (
    <>
      <nav className="deskBar">
        <Link href="/shops">← Shops</Link> · Counter billing · Cash
      </nav>
      {desk?.shop === shop ? (
        <GuestMenu key={shop + desk.code} code={desk.code} desk={desk} />
      ) : (
        <p className="deskBar" role="status">
          {error
            ? "Check your staff access and confirm that the shop menu is published."
            : "Opening counter…"}
        </p>
      )}
    </>
  );
}
