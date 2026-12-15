import { NextRequest, NextResponse } from "next/server";
import { api } from "../../auth/client";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const headers = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(code))
    return new Response(null, { status: 404, headers });
  const cookie = req.cookies.get("bk_menu")?.value;
  const session =
    cookie && /^[a-f0-9-]{36}$/.test(cookie) ? cookie : crypto.randomUUID();
  try {
    const result = await fetch(api + "/v1/public/menu/" + code, {
      headers: { "X-Menu-Session": session },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5500),
    });
    const response = new NextResponse(result.ok ? await result.text() : null, {
      status: result.status,
      headers: { ...headers, "Content-Type": "application/json" },
    });
    if (result.status === 429) response.headers.set("Retry-After", "60");
    if (session !== cookie)
      response.cookies.set("bk_menu", session, {
        path: "/public-menu",
        httpOnly: true,
        sameSite: "lax",
        maxAge: 1800,
        secure: req.nextUrl.protocol === "https:",
      });
    return response;
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
