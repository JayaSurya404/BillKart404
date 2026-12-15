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
const sql = readFileSync("database/migrations/001_identity.sql", "utf8");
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
