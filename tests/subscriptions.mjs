import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 760 } });
  for (const route of ["plans", "subscription?shop=" + randomUUID()]) {
    const denied = page.waitForResponse((r) =>
      r.url().includes("/merchant?action="),
    );
    await page.goto("http://127.0.0.1:3000/" + route);
    const response = await denied;
    assert.equal(response.status(), 401);
    assert.match(response.headers()["cache-control"] ?? "", /no-store/);
    await page.getByText("Sign in and refresh.").waitFor({ timeout: 5000 });
    assert.equal(await page.locator("form").count(), 0);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  console.log("Signed-out mobile plan and subscription checks passed");
} finally {
  await browser.close();
}
