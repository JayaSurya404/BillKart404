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
  if (!["", "invite", "join"].includes(action) || (!post && action))
    return new Response(null, { status: 404 });
  try {
    const auth = await client();
    const session = (await auth?.auth.getSession())?.data.session;
    if (!session) return new Response(null, { status: 401, headers });
    const body = post ? await req.text() : undefined;
    if (body && body.length > 4096)
      return new Response(null, { status: 413, headers });
    const result = await fetch(
      api + "/v1/shops" + (action ? "/" + action : ""),
      {
        method: req.method,
        headers: {
          Authorization: "Bearer " + session.access_token,
          "Content-Type": "application/json",
        },
        body,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      },
    );
    if (!result.ok)
      return new Response(null, { status: result.status, headers });
    return NextResponse.json(await result.json(), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
export { handle as GET, handle as POST };
