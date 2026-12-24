import { readFileSync, appendFileSync } from "node:fs";
import { randomBytes, createDecipheriv } from "node:crypto";
import { parseEnv } from "node:util";
import { spawnSync } from "node:child_process";
const env = parseEnv(readFileSync(".env", "utf8"));
let password = env.IDENTITY_PASSWORD;
if (!password) {
  password = randomBytes(32).toString("hex");
  appendFileSync(".env", "\nIDENTITY_PASSWORD=" + password + "\n");
}
if (!/^[0-9a-f]{64}$/.test(password))
  throw Error("Invalid local identity configuration");
if (!env.SHOP_KEY)
  appendFileSync(
    ".env",
    "\nSHOP_KEY=" + randomBytes(32).toString("hex") + "\n",
  );
let gateway = env.GATEWAY_PASSWORD;
if (!gateway) {
  gateway = randomBytes(32).toString("hex");
  appendFileSync(".env", "\nGATEWAY_PASSWORD=" + gateway + "\n");
}
if (!/^[0-9a-f]{64}$/.test(gateway))
  throw Error("Invalid gateway role configuration");
let messaging = env.MESSAGING_PASSWORD;
if (!messaging) {
  messaging = randomBytes(32).toString("hex");
  appendFileSync(".env", "\nMESSAGING_PASSWORD=" + messaging + "\n");
}
if (!/^[0-9a-f]{64}$/.test(messaging))
  throw Error("Invalid local messaging role configuration");
const sql = [
  "001_identity",
  "002_shops",
  "003_menu",
  "004_public_menu",
  "005_cart",
  "006_cash",
  "007_kitchen",
  "008_variants",
  "009_modifiers",
  "010_weight_units",
  "011_product_images",
  "012_scheduled_menus",
  "013_counter_qr",
  "014_guest_checkout",
  "015_lifecycle",
  "016_gateway",
  "017_finance",
  "018_realtime",
  "019_billing",
  "020_crm",
  "021_subscriptions",
  "022_whatsapp",
  "023_staff_access",
  "024_payment_coverage",
  "027_campaigns",
  "028_operations",
  "029_sponsorships",
  "030_pilot",
  "031_launch",
  "032_gateway_recovery",
  "033_settlement_checks",
  "034_bill_credits",
  "035_crm_scope",
  "036_subscription_balance",
  "037_campaign_consent",
  "038_operations_reporting",
  "039_sponsor_reporting",
  "040_pilot_monitor",
  "041_release_readiness",
  "042_operations_pages",
]
  .map((name) => readFileSync("database/migrations/" + name + ".sql", "utf8"))
  .join("\n");
const result = spawnSync(
  "docker",
  [
    "compose",
    "exec",
    "-T",
    "postgres",
    "psql",
    "-X",
    "-U",
    "billkart",
    "-d",
    "billkart",
  ],
  {
    input:
      "\\set runtime_password " +
      password +
      "\n\\set gateway_password " +
      gateway +
      "\n\\set messaging_password " +
      messaging +
      "\n" +
      sql +
      "\nINSERT INTO identity.pilot_policy(mode) VALUES('local') ON CONFLICT DO NOTHING;",
    stdio: ["pipe", "inherit", "inherit"],
  },
);
process.exitCode = result.status ?? 1;
// Local migration only. Keep existing encrypted profiles and their reset preferences.
if (result.status === 0) {
  const psql = (input) => {
    const run = spawnSync(
      "docker",
      [
        "compose",
        "exec",
        "-T",
        "postgres",
        "psql",
        "-XqAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "billkart",
        "-d",
        "billkart",
      ],
      { input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    if (run.status !== 0) throw Error("Could not migrate local token resets");
    return run.stdout.trim();
  };
  const pending = psql(
    "SELECT shop_id,revision,encode(sealed,'hex') FROM identity.settings WHERE token_reset IS NULL;",
  );
  if (pending) {
    const key = Buffer.from(
      parseEnv(readFileSync(".env", "utf8")).SHOP_KEY,
      "hex",
    );
    const statements = pending.split(/\r?\n/).map((row) => {
      const [id, revision, hex] = row.split("|");
      const data = Buffer.from(hex, "hex");
      const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      cipher.setAAD(Buffer.from(id.replaceAll("-", ""), "hex"));
      cipher.setAuthTag(data.subarray(-16));
      const { reset } = JSON.parse(
        Buffer.concat([
          cipher.update(data.subarray(12, -16)),
          cipher.final(),
        ]).toString(),
      );
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(reset))
        throw Error("Invalid reset preference");
      return (
        "UPDATE identity.settings SET token_reset='" +
        reset +
        "' WHERE shop_id='" +
        id +
        "' AND revision=" +
        revision +
        " AND token_reset IS NULL;"
      );
    });
    psql("BEGIN;" + statements.join("\n") + "COMMIT;");
  }
}
