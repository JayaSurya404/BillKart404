import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";

// Compile the production Paper component as documented in phase-09-billing.md.
const web = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { scanMatch } = web("./node_modules/.cache/billkart-print/scanner.js");
const item = { barcode: "00123", sku: "TEA", active: true, available: true };
assert.equal(scanMatch([item], "00123\r\n"), item);
assert.equal(scanMatch([item], "tea"), item);
assert.equal(scanMatch([item], "123"), undefined);
assert.equal(scanMatch([{ ...item, available: false }], "00123"), undefined);
assert.equal(
  scanMatch(
    [item, { ...item, barcode: null, sku: "00123", active: false }],
    "00123",
  ),
  undefined,
);
const { Paper } = web("./node_modules/.cache/billkart-print/paper.js");
const { createElement } = web("react");
const { renderToStaticMarkup } = web("react-dom/server");
const docs = JSON.parse(
  execFileSync(
    "uv",
    [
      "run",
      "--frozen",
      "python",
      "-c",
      "import sys,asyncio,json;sys.path.insert(0,'apps/api');from test_billing import print_examples;print(json.dumps(asyncio.run(print_examples())))",
    ],
    { encoding: "utf8" },
  ),
);
const out = "apps/web/node_modules/.cache/billkart-print";
mkdirSync(out, { recursive: true });
const css = readFileSync("apps/web/app/billing/billing.css", "utf8");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  for (const bill of docs) {
    const kind = bill.original ? "credit" : "invoice";
    const html = renderToStaticMarkup(createElement(Paper, { bill }));
    await page.setContent(
      '<!doctype html><meta charset="utf-8"><style>body{font-family:Arial}*{box-sizing:border-box}' +
        css +
        '</style><main class="billing">' +
        html +
        "</main>",
    );
    assert.equal(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      true,
    );
    const text = await page.locator(".paper").innerText();
    assert.ok(
      text.includes(bill.number) &&
        text.includes((bill.total / 100).toFixed(2)),
    );
    assert.ok(text.includes("5% GST") && text.includes("18% GST"));
    if (bill.original)
      assert.ok(
        text.includes(docs[0].number) && text.includes("Partial credit"),
      );
    const pdf = await page.pdf({
      format: "A4",
      path: out + "/" + kind + ".pdf",
    });
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    console.log(kind, "mobile layout and A4 PDF generated");
  }
} finally {
  await browser.close();
}
