import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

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
const size = process.argv[2] ?? "50";
assert(["50", "1000", "1250"].includes(size));
let created = false;
try {
  fixture(`INSERT INTO identity.shops VALUES('${shop}','Madurai Load Tiffin');
INSERT INTO identity.settings(shop_id,sealed) VALUES('${shop}','test');
INSERT INTO identity.categories(shop_id,id,name,active) VALUES('${shop}','${category}','Drinks',true);
INSERT INTO identity.products(shop_id,id,category_id,name,tamil,price_paise,available,active)
VALUES('${shop}',gen_random_uuid(),'${category}','Coffee','காபி',2250,true,true);
INSERT INTO identity.public_menus(shop_id,code,hours)
SELECT '${shop}','${code}',jsonb_build_object('days',array[0,1,2,3,4,5,6],'paused',false,'language','Both',
'opens',to_char(t-interval '1 hour','HH24:MI'),'closes',to_char(t+interval '1 hour','HH24:MI'))
FROM (SELECT clock_timestamp() AT TIME ZONE 'Asia/Kolkata' AS t) local_time;
`);
  created = true;
  execFileSync(
    "k6",
    [
      "run",
      "--no-usage-report",
      "--quiet",
      "--no-color",
      "-e",
      "BK_MENU=" + code,
      "-e",
      "BK_VUS=" + size,
      "tests/menu-load.js",
    ],
    { stdio: "inherit", timeout: 210000 },
  );
} finally {
  if (created)
    fixture(`DELETE FROM identity.public_menus WHERE shop_id='${shop}';
DELETE FROM identity.settings WHERE shop_id='${shop}';
DELETE FROM identity.products WHERE shop_id='${shop}';
DELETE FROM identity.categories WHERE shop_id='${shop}';
DELETE FROM identity.events WHERE shop_id='${shop}';
DELETE FROM identity.shops WHERE id='${shop}'`);
}
