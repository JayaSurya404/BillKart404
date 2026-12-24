import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

// Separate signed-out browser. Never pass an owner cookie to this test.
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
  const id = randomUUID();
  const base = "http://127.0.0.1:3000";
  await page.goto(base + "/kitchen?shop=" + id);
  await page.getByText(/Access denied/).waitFor({ timeout: 10000 });
  assert.equal(await page.locator(".lanes article").count(), 0);
  for (const [suffix, status] of [
    ["paid=-1", 401],
    ["ready=1000000", 401],
    ["preparing=2&paid=1&ready=0", 401],
  ]) {
    const response = await page.request.get(
      base + "/merchant?action=kitchen&shop=" + id + "&" + suffix,
    );
    assert.equal(response.status(), status);
    assert.match(response.headers()["cache-control"], /no-store/);
  }
  await page.goto(base + "/billing?shop=" + id);
  await page.getByText(/Sign in as the owner/).waitFor({ timeout: 10000 });
  assert.equal(await page.locator(".drawerPanel").count(), 0);
  console.log(
    "Mobile kitchen authentication before page validation and register privacy passed",
  );
} finally {
  await browser.close();
}
