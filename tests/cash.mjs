import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

// Isolated local fixture. No owner credentials or changes to an existing shop.
const shop = randomUUID(),
  root = randomUUID(),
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
const browser = await chromium.launch({ channel: "chrome" });
let created = false;
try {
  const photo = randomUUID();
  const hex = execFileSync(
    "uv",
    [
      "run",
      "--frozen",
      "python",
      "-c",
      "import sys; sys.path.insert(0,'apps/api'); from test_photos import sample,thumbnail; print(thumbnail(sample(),'image/png').hex())",
    ],
    { encoding: "utf8" },
  ).trim();
  assert.match(hex, /^[0-9a-f]+$/);
  fixture(`INSERT INTO identity.shops VALUES('${shop}','Disposable cash test');
 INSERT INTO identity.categories(shop_id,id,name,active) VALUES('${shop}','${category}','Drinks',true);
 INSERT INTO identity.products(shop_id,id,category_id,name,tamil,price_paise,available,active)
 VALUES('${shop}',gen_random_uuid(),'${category}','Coffee','காபி',2250,true,true);
 INSERT INTO identity.products(shop_id,id,category_id,parent_id,name,tamil,price_paise,available,active)
 SELECT shop_id,gen_random_uuid(),category_id,id,'Large','பெரியது',3500,true,true
 FROM identity.products WHERE shop_id='${shop}';
 INSERT INTO identity.modifiers(shop_id,id,product_id,name,tamil,price_paise,available,active)
 SELECT shop_id,gen_random_uuid(),id,'Extra milk','கூடுதல் பால்',500,true,true FROM identity.products WHERE shop_id='${shop}' AND parent_id IS NOT NULL;
 INSERT INTO identity.modifiers(shop_id,id,product_id,name,tamil,price_paise,available,active)
 SELECT shop_id,gen_random_uuid(),id,'No sugar','சர்க்கரை வேண்டாம்',0,true,true FROM identity.products WHERE shop_id='${shop}' AND parent_id IS NOT NULL;
 INSERT INTO identity.products(shop_id,id,category_id,name,tamil,price_paise,available,active,weight_grams)
 VALUES('${shop}',gen_random_uuid(),'${category}','Mysore Pak','மைசூர் பாகு',12550,true,true,500);
 UPDATE identity.products SET image_id='${photo}',thumbnail=decode('${hex}','hex')
 WHERE shop_id='${shop}' AND parent_id IS NOT NULL;
 INSERT INTO identity.stock(shop_id,id,units)
 SELECT shop_id,id,2 FROM identity.products WHERE shop_id='${shop}' AND name='Large';
 INSERT INTO identity.public_menus(shop_id,code,hours)
 SELECT '${shop}','${root}',jsonb_build_object('days',array[0,1,2,3,4,5,6],'paused',false,'language','Both',
 'opens',to_char(local_time-interval '1 hour','HH24:MI'),'closes',to_char(local_time+interval '1 hour','HH24:MI'))
 FROM (SELECT clock_timestamp() AT TIME ZONE 'Asia/Kolkata' AS local_time) t;
 INSERT INTO identity.checkout_rules(shop_id,fee,percent,minimum,cap,daily) VALUES('${shop}',500,10,10000,2000,1);
 INSERT INTO identity.counter_links(shop_id,code,label) VALUES('${shop}','${code}','Parcel')`);
  created = true;
  const context = await browser.newContext({
    viewport: { width: 320, height: 820 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const click = (name) => page.getByRole("button", { name }).click();
  await page.goto("http://127.0.0.1:3000/s/" + code);
  await page.getByText("Counter · Parcel").waitFor();
  const picture = page.locator(".foodPhoto");
  await picture.waitFor();
  await picture.evaluate((img) => img.decode());
  assert.equal(await picture.evaluate((img) => img.naturalWidth), 480);
  const url = "/public-menu/" + code + "?image=" + photo;
  const loaded = await page.evaluate(
    async (path) =>
      Promise.all(
        Array.from({ length: 16 }, async () => {
          const response = await fetch(path);
          return (
            response.ok &&
            response.headers.get("content-type") === "image/webp" &&
            (await response.blob()).size > 0
          );
        }),
      ),
    url,
  );
  assert.ok(loaded.every(Boolean));
  fixture(`UPDATE identity.categories SET schedule=jsonb_build_array(jsonb_build_object(
    'days',array[(extract(isodow FROM clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::int+1)%7],
    'opens','07:00','closes','11:00')), revision=revision+1 WHERE shop_id='${shop}'`);
  await page.reload();
  await page.getByText("No items listed yet").waitFor();
  assert.equal(await picture.count(), 0);
  assert.equal(
    await page.evaluate(async (path) => (await fetch(path)).status, url),
    404,
  );
  fixture(`UPDATE identity.categories c SET schedule=jsonb_build_array(
    m.hours-'paused'-'language'),revision=revision+1 FROM identity.public_menus m
    WHERE c.shop_id=m.shop_id AND c.shop_id='${shop}'`);
  await page.reload();
  await picture.waitFor();
  await click("Add Mysore Pak · 500 g");
  fixture(
    `UPDATE identity.products SET weight_grams=250,revision=revision+1 WHERE shop_id='${shop}' AND name='Mysore Pak'`,
  );
  await page.reload();
  await click(/Your cart.*Review/);
  assert.ok(
    await page.getByRole("button", { name: "Check total" }).isDisabled(),
  );
  await click("Remove");
  await click("Add Mysore Pak · 250 g");
  await click("Increase Mysore Pak · 250 g");
  await click(/^Add Coffee$/);
  await click("Customize Coffee · Large");
  await click(/Add to cart/);
  await click("Customize Coffee · Large");
  await page.getByLabel(/Extra milk/).check();
  await page.getByLabel(/No sugar/).check();
  await click(/Add to cart.*40/);
  await page.reload();
  await page.getByRole("button", { name: /Your cart.*348.50/ }).waitFor();
  await click(/Your cart/);
  await page.getByText(/500 g total/).waitFor();
  await page.getByLabel("Pack as parcel").check();
  await page.getByLabel("Pickup nickname").fill("TestGuest");
  await click("Check total");
  await page.getByText("Verified total ₹333.50").waitFor();
  assert.ok(
    await page.getByRole("button", { name: /Place order/ }).isDisabled(),
  );
  await page.getByLabel(/I allow counter staff/).check();
  await page.route(
    "**/public-menu/*?action=cash",
    async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await click(/Place order/);
  await page
    .getByText(/Could not verify the order/)
    .first()
    .waitFor();
  assert.ok(
    await page.evaluate(
      () => !JSON.stringify(localStorage).includes("TestGuest"),
    ),
  );
  await page.reload();
  await page.getByText(/Unpaid · pay at counter/).waitFor();
  assert.equal(
    fixture(
      `SELECT count(*) FROM identity.cash_orders WHERE shop_id='${shop}' AND pickup IS NOT NULL AND consent_version='pickup-v1-en' AND request::text NOT LIKE '%TestGuest%'`,
    ),
    "1",
  );
  await page.getByText("Sold out", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Razorpay/ }).count(), 0);
  assert.equal(
    await page.locator('script[src*="checkout.razorpay.com"]').count(),
    0,
  );
  await click("Remove pickup nickname");
  await page
    .getByRole("button", { name: "Remove pickup nickname" })
    .waitFor({ state: "hidden" });
  await page.getByText(/Extra milk.*No sugar|No sugar.*Extra milk/).waitFor();
  await page.getByText(/Unpaid · pay at counter/).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  await page.reload();
  await click("Check order status");
  await page.getByText(/Unpaid · pay at counter/).waitFor();
  assert.equal(
    fixture(
      `SELECT count(*) FROM identity.cash_orders WHERE shop_id='${shop}' AND counter_label='Parcel' AND total=33350 AND saving=2000 AND fee=500 AND parcel AND pickup IS NULL AND withdrawn_at IS NOT NULL AND jsonb_array_length(items)=4 AND items @> '[{"weight_grams":250,"quantity":2}]' AND items @> '[{"name":"Coffee · Large"}]' AND tender IS NULL`,
    ),
    "1",
  );
  if (process.env.BILLKART_CANCEL_TEST === "1") {
    fixture(`INSERT INTO identity.memberships VALUES('${shop}','${shop}','owner');
      SELECT identity.cancel_cash(shop_id,reference,'pending','customer') FROM identity.cash_orders WHERE shop_id='${shop}'`);
    await page.reload();
    await page.getByText("Cancelled · no payment due").waitFor();
    assert.equal(
      fixture(
        `SELECT count(*) FROM identity.cash_orders WHERE shop_id='${shop}' AND fulfilment='cancelled' AND token IS NULL AND received_at IS NULL`,
      ),
      "1",
    );
  } else if (process.env.BILLKART_LIVE_TEST === "1") {
    // Test only this disposable shop. Drive the actual counter and kitchen functions.
    const wake = page.waitForEvent("websocket").then((ws) =>
      ws.waitForEvent("framereceived", {
        predicate: (f) => f.payload === "refresh",
      }),
    );
    await page.reload();
    await wake;
    const fallback = await context.newPage();
    await fallback.route("**/*?action=watch", (route) => route.abort());
    await fallback.goto(page.url());
    await fallback.getByText(/Unpaid · pay at counter/).waitFor();
    const upi = process.env.BILLKART_EXTERNAL_TEST === "upi";
    const external = upi || process.env.BILLKART_EXTERNAL_TEST === "1";
    const settle = external
      ? `identity.external_counter(shop_id,reference,'${upi ? "external_upi" : "external_card"}',total)`
      : "identity.cash_counter(shop_id,reference,total)";
    fixture(`INSERT INTO identity.settings(shop_id,sealed,token_reset) VALUES('${shop}',''::bytea,'00:00');
      INSERT INTO identity.memberships VALUES('${shop}','${shop}','owner');
      SELECT ${settle} IS NOT NULL FROM identity.cash_orders WHERE shop_id='${shop}'`);
    const stage = (value) =>
      fixture(
        `SELECT identity.kitchen(shop_id,reference,'${value}') IS NOT NULL FROM identity.cash_orders WHERE shop_id='${shop}'`,
      );
    const token = (p, label, timeout = 4500) =>
      p.locator(".paidToken").filter({ hasText: label }).waitFor({ timeout });
    await token(page, "In queue");
    await page
      .getByText("WhatsApp order updates (optional)", { exact: true })
      .click();
    await page
      .getByText("WhatsApp is unavailable. Your receipt stays here.")
      .waitFor();
    assert.equal(await page.getByText("I agree · Get code").count(), 0);
    if (external) {
      await page
        .getByText((upi ? "UPI" : "Card") + " · Recorded at counter", {
          exact: true,
        })
        .waitFor();
      assert.equal(await page.getByText(/Tender|Change|Verified/).count(), 0);
    }
    await page
      .getByText("Save this visit? (optional)", { exact: true })
      .click();
    await click("I agree · Save this visit");
    await page.getByText("Sign in in a new tab, then retry here").waitFor();
    assert.equal(
      fixture(
        `SELECT count(*) FROM identity.customers WHERE shop_id='${shop}'`,
      ),
      "0",
    );
    await token(fallback, "In queue", 10000);
    stage("preparing");
    await token(page, "Preparing");
    await context.setOffline(true);
    stage("ready");
    await context.setOffline(false);
    await token(page, "Ready for pickup", 10000);
    await token(fallback, "Ready for pickup", 10000);
    stage("collected");
    await token(page, "Collected", 10000);
    await token(fallback, "Collected", 10000);
    if (!external) {
      await page.getByText("Check refund status").waitFor();
      await context.setOffline(true);
      assert.equal(
        fixture(
          `SELECT identity.reserve_refund(shop_id,reference,gen_random_uuid(),total,total,'return','cash') FROM identity.cash_orders WHERE shop_id='${shop}'`,
        ),
        "processed",
      );
      await context.setOffline(false);
      await page.getByText("Refunded · ₹333.50").waitFor();
      await token(page, "Collected");
      assert.equal(await page.getByText("Check refund status").count(), 0);
    }
    await fallback.close();
    console.log(
      "Guest socket, polling-only tab, offline recovery and collection passed",
    );
  } else {
    fixture(
      `UPDATE identity.cash_orders SET created_at=clock_timestamp()-interval '16 minutes', expires_at=clock_timestamp()-interval '1 minute' WHERE shop_id='${shop}'`,
    );
    await click("Check order status");
    await page.getByText(/Expired · unpaid/).waitFor();
  }
  await click("Done");
  await page.reload();
  if (process.env.BILLKART_LIVE_TEST === "1")
    await page.getByText("Sold out", { exact: true }).waitFor();
  else
    await page
      .getByRole("button", { name: "Customize Coffee · Large" })
      .waitFor();
  await page.goto("http://127.0.0.1:3000/counter/" + shop);
  await page.getByText(/Check your staff access/).waitFor();
  await page.goto("http://127.0.0.1:3000/s/" + code);
  await picture.waitFor();
  fixture(`DELETE FROM identity.counter_links WHERE code='${code}'`);
  assert.equal(
    await page.evaluate(
      async (path) => (await fetch(path)).status,
      "/public-menu/" + root,
    ),
    200,
  );
  await page.reload();
  await page.getByText("This menu link is unavailable.").waitFor();
  assert.equal(
    await page.evaluate(async (path) => (await fetch(path)).status, url),
    404,
  );
  console.log(
    "Photo delivery, revocation, cash submission, reload and receipt status passed",
  );
} finally {
  if (created)
    fixture(`DELETE FROM identity.queue_events WHERE shop_id='${shop}';
 DELETE FROM identity.token_sequences WHERE shop_id='${shop}';
 DELETE FROM identity.memberships WHERE shop_id='${shop}';
 DELETE FROM identity.settings WHERE shop_id='${shop}';
 DELETE FROM identity.cash_orders WHERE shop_id='${shop}';
 DELETE FROM identity.public_menus WHERE shop_id='${shop}';
 DELETE FROM identity.modifiers WHERE shop_id='${shop}';
 DELETE FROM identity.products WHERE shop_id='${shop}';
 DELETE FROM identity.categories WHERE shop_id='${shop}';
 DELETE FROM identity.events WHERE shop_id='${shop}';
 DELETE FROM identity.shops WHERE id='${shop}'`);
  await browser.close();
}
