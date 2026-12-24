import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

import { retryDelay } from "../apps/web/app/kitchen/retry.ts";

for (const failure of [new Error("503"), new TypeError("connection reset")]) {
  for (const [index, base] of [
    1000, 2000, 4000, 8000, 15000, 15000,
  ].entries()) {
    const delay = retryDelay(failure, index);
    assert.ok(delay >= base && delay <= Math.min(base + 500, 15000));
  }
}
assert.ok(retryDelay(new Error("429"), 0) >= 60000);
assert.equal(retryDelay(new Error("422"), 0), 15000);

// A signed-out browser must remain denied after going offline and reconnecting.
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  let reads = 0;
  let writes = 0;
  await page.route("**/merchant?action=*", async (route) => {
    const request = route.request();
    const action = new URL(request.url()).searchParams.get("action");
    if (action === "socket" || action === "kitchen") {
      if (request.method() === "POST") writes++;
      else if (++reads === 1) return route.abort("connectionreset");
    }
    return route.continue();
  });
  await page.goto("http://127.0.0.1:3000/kitchen?shop=" + randomUUID());
  const denied = page.getByText(/Access denied/);
  await page.getByText(/Queue refresh failed/).waitFor();
  await page.getByText("Awaiting sync").waitFor();
  await denied.waitFor({ timeout: 5000 });
  assert.equal(reads, 2);
  assert.equal(writes, 0);
  await page.getByRole("button", { name: "Sound off" }).click();
  await page.getByRole("button", { name: "Test sound" }).click();
  await page.getByRole("button", { name: "Sound on" }).click();
  assert.equal(
    await page.getByRole("button", { name: "Test sound" }).count(),
    0,
  );
  await page.getByRole("button", { name: "Sound off" }).waitFor();
  await context.setOffline(true);
  await page.getByText(/Connection lost|Queue refresh failed/).waitFor();
  await page.getByText("Awaiting sync").waitFor();
  await context.setOffline(false);
  await denied.waitFor();
  assert.equal(await page.locator(".lanes").count(), 0);
  assert.equal(writes, 0);
  console.log(
    "Bounded GET retry, Chrome sound controls, offline warning and access denial passed",
  );
} finally {
  await browser.close();
}
