import http from "k6/http";
import { check, sleep } from "k6";

// Paired loopback menus, no writes, redirects or credentials.
const size = Number(__ENV.BK_VUS);
const codes = (__ENV.BK_MENU || "").split(",");
if (
  ![50, 1000, 1250].includes(size) ||
  codes.length !== 2 ||
  codes[0] === codes[1] ||
  codes.some((code) => !/^[-0-9a-f]{36}$/.test(code))
)
  throw Error("Use the disposable fixture runner");
export const options = {
  scenarios: {
    menu: {
      executor: "per-vu-iterations",
      vus: size,
      iterations: 1,
      maxDuration: "150s",
    },
  },
  thresholds: {
    checks: ["rate==1"],
    http_req_failed: ["rate==0"],
    http_req_duration: ["p(95)<1500"],
    "http_reqs{fixture:0}": ["count==" + size / 2],
    "http_reqs{fixture:1}": ["count==" + size / 2],
    http_reqs: ["count==" + size],
  },
  summaryTrendStats: ["avg", "p(95)", "p(99)", "max"],
};
export default function () {
  const index = (__VU - 1) % 2;
  const code = codes[index];
  sleep(Math.floor((__VU - 1) / 2) * (size === 1250 ? 0.16 : 0.08));
  const r = http.get("http://127.0.0.1:3000/public-menu/" + code, {
    redirects: 0,
    timeout: "6s",
    tags: { name: "guest-menu", fixture: String(index) },
  });
  check(r, {
    "menu belongs to fixture and price matches": (res) =>
      res.status === 200 &&
      res.json("shop") ===
        ["Madurai Load Tiffin", "Trichy Load Tiffin"][index] &&
      res.json("items.0.price") === [2250, 3750][index],
  });
}
