import { backend, throttle } from "../../server/traffic";
import { api, back, client, origin, privateHeaders } from "../client";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
type Context = { params: Promise<{ action: string }> };
const fail = () => back("/login?status=failed");
export async function POST(req: NextRequest, { params }: Context) {
  if (req.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  const { action } = await params;
  if (Number(req.headers.get("content-length")) > 4096)
    return new Response(null, { status: 413, headers: privateHeaders });
  const limited = throttle(req, action === "email" ? "email" : "auth");
  if (limited) return limited;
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
    if (
      origin === "https://billkart404-test.vercel.app" &&
      (action === "google" || action === "email")
    )
      (await cookies()).set("__Host-bk-native", "", {
        secure: true,
        path: "/",
        maxAge: 0,
      });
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
    const limited = throttle(req, "auth");
    if (limited) return limited;
    const testApp = origin === "https://billkart404-test.vercel.app";
    const marker = "__Host-bk-native";
    if (testApp && action === "android") {
      const challenge = req.nextUrl.searchParams.get("challenge") ?? "";
      if (!/^[A-Za-z0-9_-]{43}$/.test(challenge))
        return new Response(null, { status: 400, headers: privateHeaders });
      const url = new URL(
        "/auth/v1/authorize",
        process.env.NEXT_PUBLIC_SUPABASE_URL,
      );
      url.search = new URLSearchParams({
        provider: "google",
        redirect_to: origin + "/auth/callback",
        code_challenge: challenge,
        code_challenge_method: "s256",
      }).toString();
      const response = NextResponse.redirect(url, {
        status: 303,
        headers: privateHeaders,
      });
      response.cookies.set(marker, "1", {
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        maxAge: 600,
      });
      return response;
    }
    if (
      testApp &&
      action === "callback" &&
      req.cookies.get(marker)?.value === "1"
    ) {
      (await cookies()).set(marker, "", { secure: true, path: "/", maxAge: 0 });
      const code = req.nextUrl.searchParams.get("code") ?? "";
      if (!/^[A-Za-z0-9_-]{20,200}$/.test(code)) return fail();
      // The Android process holds the verifier. Never put a session token in a link.
      const link =
        "intent://login/finish?code=" +
        code +
        "#Intent;scheme=billkartnative;package=in.billkart.merchant.nativeapp;end";
      return new Response(
        `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>BillKart</title><body style="font:18px system-ui;padding:10%;background:#f4faf7;color:#103b32">
        <h1>BillKart</h1><p>Finish signing in on this phone.</p>
        <a style="display:inline-block;background:#006950;color:white;padding:16px;border-radius:14px" href="${link}">Open BillKart</a>
        </body></html>`,
        {
          headers: {
            ...privateHeaders,
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy":
              "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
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
    const result = await backend(
      api + (action === "admin" ? "/v1/admin/me" : "/v1/me"),
      {
        headers: { Authorization: "Bearer " + session.access_token },
        cache: "no-store",
      },
      req.signal,
      10000,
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

export const maxDuration = 90;
