import { cookies } from "next/headers";

const web = process.env.NEXT_PUBLIC_WEB_ORIGIN ?? "http://127.0.0.1:3000";

export async function GET() {
  // The two local applications share a loopback hostname. Forward only the
  // Supabase session chunks. Return refreshed cookies to the same browser.
  const session = (await cookies())
    .getAll()
    .filter(({ name }) => /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/.test(name));
  if (!session.length) return reply(401);
  try {
    const res = await fetch(web + "/auth/admin", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        Cookie: session
          .map(({ name, value }) => name + "=" + encodeURIComponent(value))
          .join("; "),
      },
    });
    if (res.status === 200) {
      const body = await res.json();
      return reply(typeof body?.email === "string" ? 200 : 503, res);
    }
    return reply(res.status, res);
  } catch {
    return reply(503);
  }
}
function reply(status: number, upstream?: Response) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  for (const value of upstream?.headers.getSetCookie() ?? []) {
    if (/^sb-[a-z0-9]+-auth-token(?:\.\d+)?=/.test(value))
      headers.append("Set-Cookie", value);
  }
  return new Response(null, { headers, status });
}
