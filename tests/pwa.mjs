import assert from "node:assert/strict";
import { chromium } from "playwright";
const context = await chromium.launchPersistentContext("", {
  channel: "chrome",
  headless: process.env.BILLKART_INSTALL_TEST !== "1",
  viewport:
    process.env.BILLKART_INSTALL_TEST === "1"
      ? null
      : { width: 390, height: 800 },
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
  await page.evaluate(async () => {
    const cache = await caches.open("billkart-shell-3");
    for (const req of await cache.keys()) {
      const response = await cache.match(req);
      if (!response || !response.ok) throw Error("Missing offline asset");
    }
  });
  if (process.env.BILLKART_INSTALL_TEST === "1") {
    const manifestId = new URL(JSON.parse(manifest.data).id, url).href;
    assert.equal(manifestId, url + "/shops");
    const session = await context.browser().newBrowserCDPSession();
    await session.send("PWA.install", {
      manifestId,
      installUrlOrBundleUrl: url + "/",
    });
    try {
      await session.send("PWA.changeAppUserSettings", {
        manifestId,
        displayMode: "standalone",
      });
      const [installed] = await Promise.all([
        context.waitForEvent("page", { timeout: 15000 }),
        session.send("PWA.launch", { manifestId }),
      ]);
      await installed.waitForURL(url + "/shops*", { timeout: 15000 });
      assert.ok(
        await installed.evaluate(
          () => matchMedia("(display-mode: standalone)").matches,
        ),
      );
      console.log("PWA installed and launched in a temporary Chrome profile");
    } finally {
      await session.send("PWA.uninstall", { manifestId });
    }
  }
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
      const cache = await caches.open("billkart-shell-3");
      return (await cache.keys()).map((r) => new URL(r.url).pathname).sort();
    }),
    ["/merchant-192.png", "/merchant-512.png", "/offline.html"],
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("Connection lost").waitFor();
  assert.equal(new URL(page.url()).pathname, "/shops");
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
