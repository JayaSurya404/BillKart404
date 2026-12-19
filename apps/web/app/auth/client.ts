import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

// Only route handlers create clients. Browser JS never needs the session.
export const origin =
  process.env.NEXT_PUBLIC_WEB_ORIGIN ?? "http://127.0.0.1:3000";
export const api =
  process.env.NEXT_PUBLIC_API_ORIGIN ?? "http://127.0.0.1:8000";
export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
export function back(path: string) {
  return NextResponse.redirect(new URL(path, origin), {
    status: 303,
    headers: privateHeaders,
  });
}
export async function client() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key?.startsWith("sb_publishable_")) return null;
  const jar = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (items) => {
        for (const { name, value, options } of items)
          jar.set(name, value, {
            ...options,
            httpOnly: true,
            sameSite: "lax",
            path: "/",
            secure: new URL(origin).protocol === "https:",
          });
      },
    },
  });
}
