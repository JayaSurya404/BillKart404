import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:3000";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [path, denial, restricted] of [
      [
        "/customers?shop=" + randomUUID(),
        "Check shop ownership and sign-in, then refresh.",
        ".crStats, .crRow, select",
      ],
      [
        "/my-privacy",
        "Sign in or refresh to load your visits.",
        ".crRow, input[type=tel]",
      ],
    ]) {
      await page.goto(origin + path);
      await page.getByText(denial, { exact: true }).waitFor();
      assert.equal(await page.locator(restricted).count(), 0);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
    }
  }
  for (const [path, action] of [
    ["/public-menu/privacy", "mine"],
    ["/public-menu/privacy", "access"],
    ["/merchant?action=crm&shop=" + randomUUID(), "export"],
  ]) {
    const result = await page.request.post(origin + path, {
      headers: { origin },
      data: { action },
    });
    assert.equal(result.status(), 401);
    assert.match(result.headers()["cache-control"], /no-store/);
    assert.equal((await result.body()).length, 0);
  }
  console.log(
    "Signed-out customer and owner screens, report and counts denial passed",
  );
} finally {
  await browser.close();
}
