import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

// Isolated local fixture. No owner credentials or changes to an existing shop.
const shop = randomUUID(),
  code = randomUUID(),
  category = randomUUID();
function fixture(sql) {
  return execFileSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "postgres",
      "psql",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-qAt",
      "-U",
      "billkart",
      "-d",
      "billkart",
    ],
    {
      input:
        "BEGIN; SET LOCAL billkart.user_id='" + shop + "';" + sql + ";COMMIT;",
      encoding: "utf8",
    },
  ).trim();
}
const origin =
  process.env.BILLKART_SPONSOR_TEST === "1"
    ? "http://127.0.0.1:3015"
    : "http://127.0.0.1:3000";
const browser = await chromium.launch({ channel: "chrome" });
let created = false;
const campaign = randomUUID();
try {
  fixture(`INSERT INTO identity.shops VALUES('${shop}','Madurai test tiffin');
INSERT INTO identity.settings(shop_id,sealed) VALUES('${shop}','test');
INSERT INTO identity.categories(shop_id,id,name,active) VALUES('${shop}','${category}','Drinks',true);
INSERT INTO identity.products(shop_id,id,category_id,name,tamil,price_paise,available,active)
VALUES('${shop}',gen_random_uuid(),'${category}','Coffee','காபி',2250,true,true);
INSERT INTO identity.public_menus(shop_id,code,hours)
SELECT '${shop}','${code}',jsonb_build_object('days',array[0,1,2,3,4,5,6],'paused',false,'language','Both',
'opens',to_char(t-interval '1 hour','HH24:MI'),'closes',to_char(t+interval '1 hour','HH24:MI'))
FROM (SELECT clock_timestamp() AT TIME ZONE 'Asia/Kolkata' AS t) local_time;
INSERT INTO identity.sponsor_agreements VALUES('${shop}',1,'625001','Ad-${shop}',now()+interval '1 hour');
INSERT INTO identity.sponsors(id,creator,reviewer,sponsor,headline,details,category,pin,starts,ends,state)
VALUES('${campaign}',gen_random_uuid(),gen_random_uuid(),'Test kitchen','Breakfast','Test details','Ad-${shop}','625001',now()-interval '1 hour',now()+interval '1 hour','approved')`);
  created = true;
  const url = origin + "/s/" + code;
  const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
  page.setDefaultTimeout(10000);
  const offer = page.waitForResponse((r) => r.url().endsWith("/sponsored"));
  await page.goto(url);
  assert.equal((await offer).status(), 200);
  await page.getByText("Sponsored · Test kitchen").waitFor();
  await page.getByRole("button", { name: "View details" }).click();
  await page.getByText("Test details").waitFor();
  assert.equal(
    fixture(
      `SELECT impressions||':'||clicks FROM identity.sponsor_totals WHERE campaign='${campaign}'`,
    ),
    "1:1",
  );
  const cookie = (await page.context().cookies(origin + "/sponsored")).find(
    (c) => c.name === "bk_sponsor",
  );
  assert.ok(
    cookie?.httpOnly &&
      cookie.path === "/sponsored" &&
      cookie.sameSite === "Strict",
  );
  assert.ok(Math.abs(((cookie.expires + 19800 + 43200) % 86400) - 43200) < 5);
  const rotated = randomUUID();
  fixture(
    `UPDATE identity.public_menus SET code='${rotated}' WHERE shop_id='${shop}'`,
  );
  const repeat = await page.request.post(origin + "/sponsored", {
    headers: { Origin: origin },
    data: { action: "offer", code: rotated },
  });
  assert.equal(repeat.status(), 200);
  assert.equal(await repeat.json(), null);
  fixture(
    `UPDATE identity.public_menus SET code='${code}' WHERE shop_id='${shop}'`,
  );
  await page.getByRole("button", { name: "Add Coffee" }).click();
  assert.equal(await page.locator(".localSponsor").count(), 0);
  await page.getByRole("button", { name: /Your cart/ }).click();
  await page.getByRole("button", { name: "Check total" }).click();
  await page.getByRole("button", { name: /Place order/ }).waitFor();
  assert.equal(await page.locator(".localSponsor").count(), 0);
  const unavailable = await browser.newPage();
  await unavailable.route("**/sponsored", (route) => route.abort());
  const failure = unavailable.waitForEvent("requestfailed", (req) =>
    req.url().endsWith("/sponsored"),
  );
  await unavailable.goto(url);
  await failure;
  await unavailable.getByRole("button", { name: "Add Coffee" }).click();
  await unavailable.getByRole("button", { name: /Your cart/ }).click();
  await unavailable.getByRole("button", { name: "Check total" }).click();
  await unavailable.getByRole("button", { name: /Place order/ }).waitFor();
  assert.equal(await unavailable.locator(".localSponsor").count(), 0);
  const second = await browser.newPage();
  await second.goto(url);
  await second.getByText("Sponsored · Test kitchen").waitFor();
  fixture(
    `UPDATE identity.sponsors SET state='stopped' WHERE id='${campaign}'`,
  );
  await second
    .locator(".localSponsor")
    .waitFor({ state: "detached", timeout: 22000 });
  await second.goto(origin + "/sponsorships");
  await second.getByRole("alert").filter({ hasText: "Sign in as" }).waitFor();
  assert.equal(await second.locator("form").count(), 0);
  console.log(
    "Sponsored label, impression and click, QR rotation cap, cart exclusion, quote, stop and admin denial passed",
  );
} finally {
  if (created)
    fixture(`DELETE FROM identity.sponsor_views WHERE shop='${shop}';
DELETE FROM identity.sponsor_totals WHERE shop='${shop}';
DELETE FROM identity.sponsors WHERE id='${campaign}';
DELETE FROM identity.public_menus WHERE shop_id='${shop}';
DELETE FROM identity.settings WHERE shop_id='${shop}';
DELETE FROM identity.products WHERE shop_id='${shop}';
DELETE FROM identity.categories WHERE shop_id='${shop}';
DELETE FROM identity.events WHERE shop_id='${shop}';
DELETE FROM identity.shops WHERE id='${shop}'`);
  await browser.close();
}
