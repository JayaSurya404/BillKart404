import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

// A signed-out browser must remain denied after going offline and reconnecting.
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto("http://127.0.0.1:3000/kitchen?shop=" + randomUUID());
  const denied = page.getByText(/Access denied/);
  await denied.waitFor();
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
  console.log(
    "Chrome sound controls, offline warning and access denial passed",
  );
} finally {
  await browser.close();
}
