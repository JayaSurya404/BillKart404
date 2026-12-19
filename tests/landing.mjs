import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import assert from "node:assert/strict";

const baseURL = "http://127.0.0.1:3000";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [320, 390, 920, 1440]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      if (new URL(req.url()).origin !== baseURL) errors.push(req.url());
    });
    for (const route of [
      "/",
      "/ta",
      "/privacy",
      "/terms",
      "/login",
      "/operations",
      "/my-privacy",
      "/sponsorships",
    ]) {
      const response = await page.goto(route);
      assert.equal(response.status(), 200);
      await page.evaluate(() => document.fonts.ready);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
        route + " overflow " + width,
      );
      if (width === 390 || width === 1440) {
        const report = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        assert.deepEqual(
          report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
          [],
        );
      }
      if (route === "/" || route === "/ta") {
        if (process.env.BILLKART_SCREENSHOTS)
          await page.screenshot({
            path:
              process.env.BILLKART_SCREENSHOTS +
              "/billkart-" +
              width +
              (route === "/" ? "en" : "ta") +
              ".png",
          });
        await page.locator(".hero .btn").click();
        assert.equal(new URL(page.url()).hash, "#how");
        await page.locator("header .btn").click();
        assert.equal(new URL(page.url()).hash, "#plans");
        const question = page.locator("summary").first();
        await question.focus();
        await page.keyboard.press("Enter");
        assert.equal(await page.locator("details[open]").count(), 1);
        await page.locator(".lang").click();
        await page.waitForURL(baseURL + (route === "/" ? "/ta" : "/"));
      }
    }
    assert.deepEqual(errors, []);
    console.log("Passed at", width);
    await context.close();
  }
} finally {
  await browser.close();
}
