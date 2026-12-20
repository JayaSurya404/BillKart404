import { api, back, client, origin, privateHeaders } from "../client";
import { NextRequest, NextResponse } from "next/server";
type Context = { params: Promise<{ action: string }> };
const fail = () => back("/login?status=failed");
export async function POST(req: NextRequest, { params }: Context) {
  if (req.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  const { action } = await params;
  const entry =
    (action === "google" || action === "email") &&
    req.nextUrl.searchParams.get("flow") === "signup"
      ? "/signup"
      : "/login";
  const language =
    req.nextUrl.searchParams.get("lang") === "ta" ? "&lang=ta" : "";
  const notice = (status: string) =>
    back(entry + "?status=" + status + language);
  const supabase = await client();
  if (!supabase) return notice("unavailable");
  const auth = supabase.auth;
  try {
    if (action === "refresh") {
      const { error } = await auth.refreshSession();
      return error ? fail() : back("/account");
    }
    if (action === "factor") {
      const respond = (body: unknown, status = 200) =>
        NextResponse.json(body, { status, headers: privateHeaders });
      const { data, error } = await auth.mfa.listFactors();
      if (error) return respond(null, 401);
      const current = data.totp[0];
      if (current) return respond({ id: current.id });
      const enrolled = await auth.mfa.enroll({
        factorType: "totp",
        issuer: "BillKart Dev",
      });
      if (enrolled.error) return respond(null, 400);
      return respond({ id: enrolled.data.id, qr: enrolled.data.totp.qr_code });
    }
    if (action === "verify") {
      const form = await req.formData();
      const factorId = String(form.get("id"));
      const code = String(form.get("code"));
      if (!/^[a-f0-9-]{36}$/.test(factorId) || !/^\d{6}$/.test(code))
        return new Response(null, { status: 400 });
      const { error } = await auth.mfa.challengeAndVerify({ factorId, code });
      return new Response(null, {
        status: error ? 400 : 204,
        headers: privateHeaders,
      });
    }
    if (action === "logout") {
      const { error } = await auth.signOut({ scope: "local" });
      return error ? fail() : back("/login?status=signed-out");
    }
    const redirectTo = origin + "/auth/callback";
    if (action === "google") {
      const { data, error } = await auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo, skipBrowserRedirect: true },
      });
      if (error || !data.url) return notice("failed");
      return NextResponse.redirect(data.url, {
        status: 303,
        headers: privateHeaders,
      });
    }
    if (action === "email") {
      const email = (await req.formData()).get("email");
      if (
        typeof email !== "string" ||
        email.length > 254 ||
        !/^\S+@\S+\.\S+$/.test(email)
      )
        return notice("failed");
      const { error } = await auth.signInWithOtp({
        email,
        options: { emailRedirectTo: redirectTo },
      });
      return error ? notice("failed") : notice("sent");
    }
    return new Response(null, { status: 404 });
  } catch {
    return notice("failed");
  }
}
export async function GET(req: NextRequest, { params }: Context) {
  const { action } = await params;
  const supabase = await client();
  if (!supabase) return back("/login?status=unavailable");
  try {
    if (action === "callback") {
      const code = req.nextUrl.searchParams.get("code");
      if (!code) return fail();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      return error ? fail() : back("/account");
    }
    if (action !== "session" && action !== "admin")
      return new Response(null, { status: 404 });
    // Session storage is only a transport. FastAPI validates the token with Supabase.
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session)
      return NextResponse.json(null, { status: 401, headers: privateHeaders });
    const result = await fetch(
      api + (action === "admin" ? "/v1/admin/me" : "/v1/me"),
      {
        headers: { Authorization: "Bearer " + session.access_token },
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      },
    );
    return NextResponse.json(result.ok ? await result.json() : null, {
      status: result.status,
      headers: privateHeaders,
    });
  } catch {
    return action === "callback"
      ? fail()
      : NextResponse.json(null, { status: 503, headers: privateHeaders });
  }
}
