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
      "/signup",
      "/login?lang=ta",
      "/signup?lang=ta",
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
      if (route.startsWith("/login") || route.startsWith("/signup")) {
        const signup = route.startsWith("/signup");
        const ta = route.includes("lang=ta");
        const form = page.locator(".accessForm");
        for (const [index, method] of ["google", "email"].entries()) {
          const target = new URL(
            await form.locator("form").nth(index).getAttribute("action"),
            baseURL,
          );
          assert.equal(target.pathname, "/auth/" + method);
          assert.equal(
            target.searchParams.get("flow"),
            signup ? "signup" : null,
          );
          assert.equal(target.searchParams.get("lang"), ta ? "ta" : null);
        }
        if (process.env.BILLKART_SCREENSHOTS)
          await page.screenshot({
            path:
              process.env.BILLKART_SCREENSHOTS +
              "/bk-" +
              width +
              (signup ? "signup" : "login") +
              (ta ? "ta" : "en") +
              ".png",
          });
        await form.locator("#email").fill("invalid");
        await form.locator(".emailAction").click();
        assert.equal(page.url(), baseURL + route);
        assert.equal(await form.locator("input:invalid").count(), 1);
        await form.locator(".accessSwitch a").click();
        await page.waitForURL(
          baseURL + (signup ? "/login" : "/signup") + (ta ? "?lang=ta" : ""),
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
        const language = route === "/ta" ? "?lang=ta" : "";
        await page.locator(".hero .learn").click();
        await page.waitForURL(baseURL + route + "#how");
        for (const selector of [
          "header .signin",
          "header .btn",
          ".hero .btn",
          "#start .btn",
        ]) {
          const path = selector === "header .signin" ? "/login" : "/signup";
          await page.locator(selector).click();
          await page.waitForURL(baseURL + path + language);
          await page.locator(".accessForm").waitFor();
          await page.goBack();
          await page.waitForURL(baseURL + route + "#how");
        }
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
