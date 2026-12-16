import { chromium } from "playwright";
import assert from "node:assert/strict";

// Run against the local Kaveri test menu only. No owner cookies or fixture writes.
const code = process.env.BILLKART_TEST_MENU;
assert.match(code ?? "", /^[a-f0-9-]{36}$/);
const baseURL = "http://127.0.0.1:3000";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 850 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const button = (name) =>
      page.getByRole("button", { name, exact: typeof name === "string" });
    await page.goto("/s/" + code);
    await page
      .getByRole("heading", { name: "Kaveri Tiffin Kadai (Test)" })
      .waitFor();
    async function plain(name, count) {
      const customize = button("Customize " + name);
      if (await customize.count()) {
        for (let i = 0; i < count; i++) {
          await customize.click();
          await button(/Add to cart/).click();
        }
      } else {
        await button("Add " + name).click();
        if (count === 2) await button("Increase " + name).click();
      }
    }
    await plain("Filter Coffee", 2);
    await plain("Ginger Tea", 1);
    await button(/Your cart.*60/).waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    await page.reload();
    await button(/Your cart.*60/).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: "Decrease Filter Coffee" })
      .click();
    await dialog.getByText("₹37.50", { exact: true }).waitFor();
    await button("Check total").click();
    await dialog
      .getByText(/Orders paused|Shop closed|Verified total ₹37.50/)
      .waitFor();
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await button("Close cart").click();
    await button("தமிழ்").click();
    await button(/கூடை.*37.50/).waitFor();
    await button("English").click();
    await button(/Your cart/).click();
    await dialog
      .getByRole("button", { name: "Decrease Filter Coffee", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Decrease Ginger Tea", exact: true })
      .click();
    assert.equal(await button(/Your cart/).count(), 0);
    await context.close();
    console.log("Guest cart passed at", width);
  }
} finally {
  await browser.close();
}
