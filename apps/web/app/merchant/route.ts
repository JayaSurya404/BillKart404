import { backend, throttle } from "../server/traffic";
import { api, client, origin, privateHeaders as headers } from "../auth/client";
import { NextRequest, NextResponse } from "next/server";
async function handle(req: NextRequest) {
  const post = req.method === "POST";
  const action = req.nextUrl.searchParams.get("action") ?? "";
  if (
    post &&
    (req.headers.get("origin") !== origin ||
      req.headers.get("content-type") !== "application/json")
  )
    return new Response(null, { status: 403 });
  const limited = throttle(req, "merchant");
  if (limited) return limited;
  const menu = [
    "menu",
    "qr",
    "counter-qr",
    "checkout",
    "counter",
    "switch-cash",
    "assisted",
    "upi",
    "crm",
    "subscription",
    "whatsapp",
    "campaigns",
    "billing",
    "finance",
    "refund",
    "stock",
    "cancel",
    "kitchen",
    "socket",
  ].includes(action);
  const shop = req.nextUrl.searchParams.get("shop") ?? "";
  if (menu && !/^[a-f0-9-]{36}$/i.test(shop))
    return new Response(null, { status: 400, headers });
  if (
    (!menu &&
      ![
        "",
        "invite",
        "join",
        "plans",
        "staff",
        "campaign-review",
        "operations",
        "sponsorships",
      ].includes(action)) ||
    (!post &&
      action &&
      action !== "menu" &&
      action !== "kitchen" &&
      action !== "finance")
  )
    return new Response(null, { status: 404 });
  try {
    const auth = await client();
    const session = (await auth?.auth.getSession())?.data.session;
    if (!session) return new Response(null, { status: 401, headers });
    const body = post ? await req.text() : undefined;
    if (body && body.length > (action === "assisted" ? 24576 : 4096))
      return new Response(null, { status: 413, headers });
    const offset = req.nextUrl.searchParams.get("offset") ?? "0";
    if (action === "finance" && !/^\d{1,9}$/.test(offset))
      return new Response(null, { status: 400, headers });
    const lanes = new URLSearchParams();
    if (action === "kitchen" && !post) {
      for (const stage of ["paid", "preparing", "ready"]) {
        const page = req.nextUrl.searchParams.get(stage) ?? "0";
        if (!/^\d{1,6}$/.test(page))
          return new Response(null, { status: 400, headers });
        lanes.set(stage, page);
      }
    }
    const result = await backend(
      api +
        "/v1/shops" +
        (menu
          ? "/" +
            action +
            "?shop_id=" +
            shop +
            (action === "finance"
              ? "&offset=" + offset
              : lanes.size
                ? "&" + lanes.toString()
                : "")
          : action
            ? "/" + action
            : ""),
      {
        method: req.method,
        headers: {
          Authorization: "Bearer " + session.access_token,
          "Content-Type": "application/json",
        },
        body,
        redirect: "error",
        cache: "no-store",
      },
      req.signal,
      12000,
    );
    if (!result.ok)
      return new Response(null, { status: result.status, headers });
    return NextResponse.json(await result.json(), { headers });
  } catch {
    if (action === "kitchen" || action === "socket")
      console.warn(
        "Kitchen proxy could not complete request",
        action,
        post ? "POST" : "GET",
      );
    return new Response(null, { status: 503, headers });
  }
}
export { handle as GET, handle as POST };

export const maxDuration = 90;
