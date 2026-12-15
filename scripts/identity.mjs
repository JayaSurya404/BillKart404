import { readFileSync, appendFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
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
const sql = [
  "001_identity",
  "002_shops",
  "003_menu",
  "004_public_menu",
  "005_cart",
  "006_cash",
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
    input: "\\set runtime_password " + password + "\n" + sql,
    stdio: ["pipe", "inherit", "inherit"],
  },
);
process.exitCode = result.status ?? 1;
