import assert from "node:assert/strict";
import { chromium } from "playwright";
const context = await chromium.launchPersistentContext("", {
  channel: "chrome",
  viewport: { width: 390, height: 800 },
});
try {
  const page = await context.newPage();
  const url = "http://127.0.0.1:3000";
  await page.goto(url);
  await page.waitForFunction(
    () => !!navigator.serviceWorker.controller,
    undefined,
    { timeout: 45000 },
  );
  const cdp = await context.newCDPSession(page);
  await cdp.send("Page.enable");
  const manifest = await cdp.send("Page.getAppManifest");
  assert.deepEqual(manifest.errors, []);
  assert.equal(JSON.parse(manifest.data).start_url, "/shops");
  const { installabilityErrors } = await cdp.send(
    "Page.getInstallabilityErrors",
  );
  assert.deepEqual(installabilityErrors, []);
  await page.goto(url + "/account");
  await page.waitForURL("**/login*");
  await context.setOffline(true);
  await page.goto(url + "/shops");
  await page.getByText("Connection lost").waitFor();
  assert.equal(
    await page.evaluate(async () => {
      try {
        await fetch("/merchant?action=operations", { method: "POST" });
        return false;
      } catch {
        return true;
      }
    }),
    true,
  );
  assert.deepEqual(
    await page.evaluate(async () => {
      const cache = await caches.open("billkart-shell-1");
      return (await cache.keys()).map((r) => new URL(r.url).pathname).sort();
    }),
    ["/merchant-192.png", "/merchant-512.png", "/offline.html"],
  );
  await context.setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await page.waitForFunction(
    () => !document.body.innerText.includes("Connection lost"),
  );
  console.log(
    "Chrome installability, offline fallback, private cache exclusion, blocked offline POST and recovery passed",
  );
} finally {
  await context.close();
}
