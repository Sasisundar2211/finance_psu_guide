// D53-4: staged run with a hard request budget. TEST TOOLING ONLY. Run one ladder per invocation (LADDER=static|api|readers):
// k6 reuses VUs across scenarios, which would make readers share accounts and displace each other (D20) and look like a limit.
// The ladders: static pages (no Workers quota), public API (Pages Functions), signed-in readers
// (sign-in once per VU, library, dashboard, PDF open, token). No numeric pass mark is asserted (D7): the thresholds below only
// expose per-stage numbers and stop the run at the budget or on a collapse. config.js refuses production before any request.
import http from "k6/http";
import exec from "k6/execution";
import { sleep } from "k6";
import { Counter } from "k6/metrics";
import { SharedArray } from "k6/data";
import { APP, DATA_API } from "./lib/config.js";
import { apiGet, catalog, login, openPdf, refreshToken, rpc } from "./lib/client.js";

const users = new SharedArray("users", () => JSON.parse(open(__ENV.USERS_FILE)));
const functions = new Counter("worker_requests");
const BUDGET = Number(__ENV.WORKER_BUDGET || 5000);
const HOLD = Number(__ENV.HOLD_S || 90);

const steps = (list, rampPerVu) => { let at = 0, prev = 0; return list.flatMap((vus) => { const ramp = Math.max(5, (vus - prev) * rampPerVu); const out = [{ duration: `${ramp}s`, target: vus }, { duration: `${HOLD}s`, target: vus }]; prev = vus; at += ramp + HOLD; return out; }); };
const STATIC = [20, 50, 100], API = [5, 10, 20], READERS = (__ENV.READERS || "5,10,25,50").split(",").map(Number);
const seconds = (s) => s.reduce((n, x) => n + parseInt(x.duration, 10), 0) + 5;
const staticSteps = steps(STATIC, 0.2), apiSteps = steps(API, 0.5), readerSteps = steps(READERS, 4);
const LADDER = __ENV.LADDER || "readers";
if (LADDER === "readers" && users.length < Math.max(...READERS)) throw new Error("readers needs one account per VU");

const tagged = {};
for (const [name, list] of [[LADDER, { static: STATIC, api: API, readers: READERS }[LADDER]]]) for (const v of list) for (const m of ["http_req_duration", "http_req_failed", "http_reqs"]) tagged[`${m}{stage:${name}${v}}`] = [m === "http_req_duration" ? "p(95)<120000" : m === "http_req_failed" ? "rate<=1" : "count>=0"];

export const options = {
  scenarios: { [LADDER]: { executor: "ramping-vus", exec: { static: "staticPages", api: "publicApi", readers: "reader" }[LADDER], startVUs: 0, stages: { static: staticSteps, api: apiSteps, readers: readerSteps }[LADDER], gracefulRampDown: "10s" } },
  // Stops at the budget, or on a collapse. Not a pass mark: no numeric target exists (D7).
  thresholds: { ...tagged, worker_requests: [{ threshold: `count<${BUDGET}`, abortOnFail: true }], http_req_failed: [{ threshold: "rate<0.5", abortOnFail: true, delayAbortEval: "45s" }] },
  noCookiesReset: true,
  summaryTrendStats: ["avg", "p(50)", "p(95)", "p(99)", "max"],
};

// Label a request with its stage only while the VU count is holding, so ramps do not blur the numbers.
function label(name, list, stageList) {
  const elapsed = (Date.now() - exec.scenario.startTime) / 1000;
  let t = 0; let tag = `${name}-ramp`;
  stageList.forEach((s, i) => { const d = parseInt(s.duration, 10); if (i % 2 === 1 && elapsed >= t && elapsed < t + d) tag = `${name}${list[(i - 1) / 2]}`; t += d; });
  exec.vu.tags.stage = tag;
}

const PAGES = ["/", "/courses/", "/library/", "/static/css/site.css", "/static/js/ux.js"];
export function staticPages() { label("static", STATIC, staticSteps); http.get(`${APP}${PAGES[Math.floor(Math.random() * PAGES.length)]}`, { tags: { name: "static" } }); sleep(1); }

const PUBLIC = ["/api/catalog", "/api/courses", "/api/home", "/api/blog"];
export function publicApi() { label("api", API, apiSteps); functions.add(1); http.get(`${APP}${PUBLIC[Math.floor(Math.random() * PUBLIC.length)]}`, { tags: { name: "public-api" } }); sleep(2); }

let session = null; let assets = null;
export function reader() {
  label("readers", READERS, readerSteps);
  // One sign-in per VU: every request is made once and never retried (README). A VU that could not sign in stays idle.
  if (session === null) { functions.add(2); session = login(users[exec.vu.idInTest - 1]) || false; }
  if (session === false) return sleep(30);
  if (!assets) { functions.add(1); const c = catalog(); assets = c.status === 200 ? c.json().map((a) => a.id) : []; }
  const pick = Math.random();
  // DIAG=1, development only. After a protected route fails, one follow-up through the same proxy shows what Neon Auth answers:
  // its status, its retry hints and request id. Never a cookie, a token, or the body of a successful session.
  const seen = (r) => {
    if (__ENV.DIAG && r && r.status >= 500) {
      const f = http.get(`${APP}/api/auth/get-session`, { tags: { name: "diag-get-session" } });
      const body = f.status === 200 ? "" : String(f.body).slice(0, 120);
      console.error(`${Math.round((Date.now() - exec.scenario.startTime) / 1000)}s vu${exec.vu.idInTest} route ${r.status} upstream ${f.status} retry=${f.headers["X-Retry-After"] || f.headers["Retry-After"] || "-"} id=${f.headers["X-Neon-Ret-Request-Id"] || "-"} ${body}`);
    }
    return r;
  };
  if (pick < .4 && assets.length) { functions.add(1); seen(openPdf(session, assets[Math.floor(Math.random() * assets.length)])); }
  else if (pick < .6) { functions.add(1); seen(apiGet(session, "/api/assets/readable", "readable")); }
  else if (pick < .8) { seen(rpc(session, "my_profile")); seen(rpc(session, "my_courses")); }
  else { functions.add(1); session.token = refreshToken() || session.token; }
  sleep(4 + Math.random() * 4);
}

export function handleSummary(data) {
  const out = {};
  for (const [k, v] of Object.entries(data.metrics)) if (k.includes("stage:") || ["worker_requests", "rate_limited_429", "server_errors_5xx", "auth_failures", "http_reqs", "http_req_failed", "vus_max"].includes(k)) out[k] = v.values;
  return { stdout: JSON.stringify(out, null, 1) + "\n" };
}
