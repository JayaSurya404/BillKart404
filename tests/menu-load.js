import http from "k6/http";
import { check, sleep } from "k6";

// Single loopback menu, no writes, redirects or credentials.
const size = Number(__ENV.BK_VUS);
const code = __ENV.BK_MENU;
if (![50, 1000, 1250].includes(size) || !/^[-0-9a-f]{36}$/.test(code))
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
    http_reqs: ["count==" + size],
  },
  summaryTrendStats: ["avg", "p(95)", "p(99)", "max"],
};
export default function () {
  sleep((__VU - 1) * (size === 1250 ? 0.08 : 0.04));
  const r = http.get("http://127.0.0.1:3000/public-menu/" + code, {
    redirects: 0,
    timeout: "6s",
    tags: { name: "guest-menu" },
  });
  check(r, {
    "menu belongs to fixture and price matches": (res) =>
      res.status === 200 &&
      res.json("shop") === "Madurai Load Tiffin" &&
      res.json("items.0.price") === 2250,
  });
}
