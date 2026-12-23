import assert from "node:assert/strict";

import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 760 } });
  for (const route of ["operations"]) {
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
    assert.equal(
      await page
        .getByRole("button", {
          name: /Activate pilot|Pause pilot sales|View pilot report/,
        })
        .count(),
      0,
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  const deniedReport = await page.request.post(
    "http://127.0.0.1:3000/merchant?action=operations",
    {
      headers: { Origin: "http://127.0.0.1:3000" },
      data: { action: "pilot_monitor" },
    },
  );
  assert.equal(deniedReport.status(), 401);
  const invalid = await page.request.post(
    "http://127.0.0.1:3000/merchant?action=operations",
    {
      headers: { Origin: "https://invalid.example" },
      data: { action: "export" },
    },
  );
  assert.equal(invalid.status(), 403);
  console.log("Signed-out platform dashboard and origin checks passed");
} finally {
  await browser.close();
}
