import { NextRequest } from "next/server";
import { api, client, origin, privateHeaders } from "../auth/client";

async function handle(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const post = req.method === "POST";
  const shop = params.get("shop") ?? "";
  const id = params.get("id") ?? "";
  const revision = params.get("revision") ?? "";
  const remove = params.get("remove") === "1";
  const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const fail = (status: number) =>
    new Response(null, { status, headers: privateHeaders });
  if (
    !uuid.test(shop) ||
    !uuid.test(id) ||
    (post && !/^[1-9][0-9]{0,9}$/.test(revision))
  )
    return fail(400);
  if (post && req.headers.get("origin") !== origin) return fail(403);
  const type = req.headers.get("content-type") ?? "";
  const length = Number(req.headers.get("content-length"));
  if (post && !remove) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(type))
      return fail(415);
    if (!Number.isInteger(length) || length < 1 || length > 5242880)
      return fail(413);
  }
  try {
    const auth = await client();
    const session = (await auth?.auth.getSession())?.data.session;
    if (!session) return fail(401);
    const query = post
      ? "&product_id=" + id + "&revision=" + revision + "&remove=" + remove
      : "&image_id=" + id;
    const result = await fetch(
      api + "/v1/shops/photo?shop_id=" + shop + query,
      {
        method: req.method,
        headers: {
          Authorization: "Bearer " + session.access_token,
          "Content-Type": type || "application/octet-stream",
        },
        body: post && !remove ? await req.arrayBuffer() : undefined,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(18000),
      },
    );
    if (!result.ok) return fail(result.status);
    return new Response(result.body, {
      headers: {
        ...privateHeaders,
        "X-Content-Type-Options": "nosniff",
        "Content-Type": post ? "application/json" : "image/webp",
      },
    });
  } catch {
    return fail(503);
  }
}
export { handle as GET, handle as POST };
