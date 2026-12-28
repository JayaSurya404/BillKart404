import assert from "node:assert/strict";
import test from "node:test";
import { allow, canRetry, throttle } from "../apps/web/app/server/traffic.ts";

test("retry transient GET failures only, with at most two retries", () => {
  for (const status of [502, 503, 504]) {
    assert.equal(canRetry("GET", status, 0), true);
    assert.equal(canRetry("GET", status, 1), true);
    assert.equal(canRetry("GET", status, 2), false);
    assert.equal(canRetry("POST", status, 0), false);
  }
  for (const status of [200, 400, 401, 403, 404, 409, 429, 500])
    assert.equal(canRetry("GET", status, 0), false);
});
test("login limits are separate from menu traffic and expire", () => {
  for (let i = 0; i < 3; i++) assert.ok(allow("email", "client", 1000));
  assert.equal(allow("email", "client", 59999), false);
  assert.ok(allow("email", "other", 59999));
  assert.ok(allow("menu", "client", 59999));
  assert.ok(allow("email", "client", 60000));
});
test("only the platform header identifies edge clients", () => {
  const original = process.env.VERCEL;
  process.env.VERCEL = "1";
  try {
    const req = new Request("https://example.org/", {
      headers: { "x-vercel-forwarded-for": "192.0.2.1" },
    });
    for (let i = 0; i < 3; i++) assert.equal(throttle(req, "email"), undefined);
    req.headers.set("x-forwarded-for", "192.0.2.2");
    assert.equal(throttle(req, "email")?.status, 429);
    assert.equal(throttle(req, "email")?.headers.get("retry-after"), "60");
  } finally {
    if (original === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = original;
  }
});
