import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 760 } });
  for (const route of ["campaign-review", "campaigns?shop=" + randomUUID()]) {
    const denied = page.waitForResponse((r) =>
      r.url().includes("/merchant?action="),
    );
    await page.goto("http://127.0.0.1:3000/" + route);
    assert.equal((await denied).status(), 401);
    await page
      .getByRole("alert")
      .filter({ hasText: "Sign in as" })
      .waitFor({ timeout: 5000 });
    assert.equal(await page.locator("form").count(), 0);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  const invalid = await page.request.post(
    "http://127.0.0.1:3000/merchant?action=campaign-review",
    {
      headers: { Origin: "https://invalid.example" },
      data: { action: "halt" },
    },
  );
  assert.equal(invalid.status(), 403);
  console.log("Signed-out campaign pages and origin checks passed");
} finally {
  await browser.close();
}
