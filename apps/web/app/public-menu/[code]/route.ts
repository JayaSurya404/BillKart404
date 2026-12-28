import { backend, throttle } from "../../server/traffic";
import { NextRequest, NextResponse } from "next/server";
import { api, origin } from "../../auth/client";

async function handle(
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
    const post = req.method === "POST";
    const action = req.nextUrl.searchParams.get("action");
    const image = req.nextUrl.searchParams.get("image");
    if (
      image !== null &&
      (post || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(image))
    )
      return new Response(null, { status: 404, headers });
    if (
      post &&
      (req.headers.get("origin") !== origin ||
        req.headers.get("content-type") !== "application/json")
    )
      return new Response(null, { status: 403, headers });
    if (
      post &&
      ["cash", "upi", "confirm", "watch"].includes(action ?? "") &&
      session !== cookie
    )
      return new Response(null, { status: 403, headers });
    const limited = throttle(req, image ? "images" : "menu");
    if (limited) return limited;
    if (post && Number(req.headers.get("content-length")) > 20480)
      return new Response(null, { status: 413, headers });
    const body = post ? await req.text() : undefined;
    if (body && body.length > 20480)
      return new Response(null, { status: 413, headers });
    const result = await backend(
      post && action === "confirm"
        ? api + "/v1/gateway/confirm"
        : api +
            "/v1/public/menu/" +
            code +
            (image
              ? "/photo/" + image
              : post
                ? action === "watch"
                  ? "/watch"
                  : action === "upi"
                    ? "/upi"
                    : action === "cash"
                      ? "/cash"
                      : "/quote"
                : ""),
      {
        method: req.method,
        body,
        headers: {
          "X-Menu-Session": session,
          "Content-Type": "application/json",
        },
        cache: "no-store",
        redirect: "error",
      },
      req.signal,
      5500,
    );
    if (image)
      return new Response(result.ok ? result.body : null, {
        status: result.status,
        headers: {
          ...headers,
          "Content-Type": "image/webp",
          "X-Content-Type-Options": "nosniff",
        },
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
        maxAge: 86400,
        secure: req.nextUrl.protocol === "https:",
      });
    return response;
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
export { handle as GET, handle as POST };

export const maxDuration = 90;
