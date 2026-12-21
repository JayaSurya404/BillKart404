import { NextRequest, NextResponse } from "next/server";
import { api, origin, privateHeaders as headers } from "../../auth/client";
export async function POST(req: NextRequest) {
  if (
    req.headers.get("origin") !== origin ||
    req.headers.get("content-type") !== "application/json"
  )
    return new Response(null, { status: 403, headers });
  if (Number(req.headers.get("content-length")) > 1024)
    return new Response(null, { status: 413, headers });
  try {
    const body = await req.text();
    if (body.length > 1024) return new Response(null, { status: 413, headers });
    const result = await fetch(api + "/v1/whatsapp/order", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(9000),
      headers: {
        "Content-Type": "application/json",
        "X-Menu-Session": req.cookies.get("bk_menu")?.value ?? "",
      },
      body,
    });
    if (!result.ok)
      return new Response(null, { status: result.status, headers });
    return NextResponse.json(await result.json(), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
