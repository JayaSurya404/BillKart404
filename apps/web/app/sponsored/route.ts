import { NextRequest, NextResponse } from "next/server";
import { api, origin, privateHeaders } from "../auth/client";
export async function POST(req: NextRequest) {
  const headers = privateHeaders;
  if (
    req.headers.get("origin") !== origin ||
    req.headers.get("content-type") !== "application/json"
  )
    return new Response(null, { status: 403, headers });
  try {
    const body = await req.text();
    if (body.length > 240) return new Response(null, { status: 413, headers });
    const { action, code, id } = JSON.parse(body);
    const cookie = req.cookies.get("bk_sponsor")?.value;
    if (!cookie && action !== "offer")
      return new Response(null, { status: 403, headers });
    const visitor = cookie || crypto.randomUUID();
    const r = await fetch(api + "/v1/public/sponsor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, code, id, visitor }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(1800),
    });
    const data = r.ok ? await r.json() : null;
    const reply = NextResponse.json(data, { headers });
    if (data && !cookie)
      reply.cookies.set("bk_sponsor", visitor, {
        httpOnly: true,
        sameSite: "strict",
        secure: req.nextUrl.protocol === "https:",
        // Expire at the IST day boundary, never midway through tomorrow's cap.
        maxAge: 86400 - ((Math.floor(Date.now() / 1000) + 19800) % 86400),
        path: "/sponsored",
      });
    return reply;
  } catch {
    return NextResponse.json(null, { headers });
  }
}
