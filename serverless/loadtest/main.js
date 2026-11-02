// k6 load tests for the 5,000-active-user capacity plan (tasks/reviews/capacity-plan-5000.md).
// TEST TOOLING ONLY. Nothing here authorizes a run against staging, which needs the client's
// approvals (accounts, budget, Neon clearance). See serverless/loadtest/README.md.
//
//   SCENARIO=smoke        L0: one virtual student, every journey once
//   SCENARIO=readers      L1/L2/L3 and the 60-min 5,000 hold (VUS, DURATION, PROFILE=light|heavy)
//   SCENARIO=auth         A1: sign-in + claim arrival-rate ladder (RATES="1,3,6,12,17", STEP="2m")
//   SCENARIO=mixed-auth   A2: readers + a steady sign-in rate (AUTH_RATE)
//   SCENARIO=shared-ip    SH: N students on ONE runner (one IP), per-student offsets from SCHEDULE_FILE
//   SCENARIO=mock-mixed   M1: readers + a share of students in timed mocks (checkpoints every CHECKPOINT_S)
//   SCENARIO=mock-submit  M2: N simultaneous final submissions inside SUBMIT_WINDOW_S
//
// Thresholds are the capacity plan §5 / audit §3.4 PROPOSALS; they become acceptance criteria only
// after the client approves them. Practice MCQs are not in any workload (feature not built): the
// report must list them as not covered.
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import { SCENARIO, num } from "./lib/config.js";
import { apiGet, catalog, login, openPdf, refreshToken, rpc } from "./lib/client.js";
import { checkpointAttempt, scoreOf, startAttempt, submitAttempt } from "./lib/mock-contract.js";

// No budget logic here, so this script never runs on the client's Cloudflare account (D53-4); stages.js does, with a cap.
if (/\.finance-psu-guide\.pages\.dev$/i.test(String(__ENV.APP_URL || "").replace(/\/+$/, ""))) throw new Error("main.js refuses the client's Pages project; use a separate test account");
const users = new SharedArray("users", () => JSON.parse(open(__ENV.USERS_FILE))); // [{email,password}], never committed
const loginTime = new Trend("login_duration", true);
const scoreMismatch = new Counter("mock_score_mismatch");
const duplicateMismatch = new Counter("mock_duplicate_submit_mismatch");
const lostAcknowledged = new Counter("mock_lost_acknowledged_answers");
const submitTime = new Trend("mock_submit_duration", true);
const checkpointTime = new Trend("mock_checkpoint_duration", true);

// ---------------------------------------------------------------- workload (audit §3.2, per student-hour)
const PROFILES = {
  light: { pdf: 3, library: 2, dashboard: 2, token: 4 },
  heavy: { pdf: 6, library: 6, dashboard: 2, token: 4 },
};
const PROFILE = PROFILES[__ENV.PROFILE || "heavy"];
const THINK_SCALE = num("THINK_SCALE", 1); // <1 only for local validation; staging runs use 1

// ---------------------------------------------------------------- mock test (API.md §10.4; CONTRACT-PENDING)
// The engine is not built. Names and arguments follow API.md §10.4 and must be updated to the
// implemented functions. The oracle uses the approved marking scheme (CL-06, undecided):
// MARKS_CORRECT / MARKS_WRONG are placeholders.
const MOCK = __ENV.MOCK_FIXTURE ? JSON.parse(open(__ENV.MOCK_FIXTURE)) : null; // synthetic staging fixture incl. key
// SH: per-student offsets in seconds, from the burst model's seeded p99 window (open() is init-only in k6).
const SCHEDULE = __ENV.SCHEDULE_FILE ? JSON.parse(open(__ENV.SCHEDULE_FILE)) : null;
const MARKS_CORRECT = num("MARKS_CORRECT", 1);
const MARKS_WRONG = num("MARKS_WRONG", 0);

const rates = String(__ENV.RATES || "1,3,6,12,17").split(",").map(Number);
const step = __ENV.STEP || "2m";

const readersScenario = (vus, duration) => ({ executor: "constant-vus", exec: "reader", vus, duration });
const SCENARIOS = {
  smoke: { smoke: { executor: "per-vu-iterations", exec: "smoke", vus: 1, iterations: 1 } },
  readers: { readers: readersScenario(num("VUS", 50), __ENV.DURATION || "10m") },
  auth: { auth: { executor: "ramping-arrival-rate", exec: "signIn", startRate: rates[0], timeUnit: "1s",
    preAllocatedVUs: num("PREALLOCATED", 200), stages: rates.map((r) => ({ target: r, duration: step })) } },
  "mixed-auth": {
    readers: readersScenario(num("VUS", 5000), __ENV.DURATION || "15m"),
    auth: { executor: "constant-arrival-rate", exec: "signIn", rate: num("AUTH_RATE", 6), timeUnit: "1s",
      duration: __ENV.DURATION || "15m", preAllocatedVUs: num("PREALLOCATED", 200) },
  },
  "shared-ip": { classroom: { executor: "per-vu-iterations", exec: "classroom", vus: num("STUDENTS", 100), iterations: 1,
    maxDuration: "5m" } },
  "mock-mixed": {
    readers: readersScenario(Math.round(num("VUS", 5000) * (1 - num("MOCK_SHARE", 0.2))), __ENV.DURATION || "15m"),
    mocks: { executor: "per-vu-iterations", exec: "mockAttempt", vus: Math.round(num("VUS", 5000) * num("MOCK_SHARE", 0.2)),
      iterations: 1, maxDuration: __ENV.DURATION || "15m" },
  },
  "mock-submit": { submit: { executor: "per-vu-iterations", exec: "mockBurst", vus: num("STUDENTS", 500), iterations: 1,
    maxDuration: "10m" } },
};

// Proposed thresholds (capacity plan §5, audit §3.4). abortOnFail = the plan's stop conditions (§7).
const stop = (threshold) => ({ threshold, abortOnFail: true, delayAbortEval: "1m" });
const THRESHOLDS = {
  common: {
    http_req_failed: [stop("rate<0.01"), "rate<0.001"],
    server_errors_5xx: ["count==0"],
    "http_req_duration{name:rpc:my_profile}": ["p(95)<500"],
    "http_req_duration{name:rpc:my_courses}": ["p(95)<500"],
  },
  auth: { login_duration: ["p(95)<2500"], rate_limited_429: [stop("count<1")], auth_failures: ["count==0"] },
  sharedIp: { login_duration: ["p(95)<2500", "p(99)<5000"], rate_limited_429: ["count==0"], auth_failures: ["count==0"] },
  mock: {
    mock_submit_duration: ["p(95)<3000"], mock_checkpoint_duration: ["p(95)<1000"],
    mock_score_mismatch: ["count==0"], mock_duplicate_submit_mismatch: ["count==0"], mock_lost_acknowledged_answers: ["count==0"],
  },
};
function thresholdsFor(s) {
  const t = { ...THRESHOLDS.common };
  if (["auth", "mixed-auth"].includes(s)) Object.assign(t, THRESHOLDS.auth);
  if (s === "shared-ip") Object.assign(t, THRESHOLDS.sharedIp);
  if (["mock-mixed", "mock-submit"].includes(s)) Object.assign(t, THRESHOLDS.mock);
  return t;
}

if (!SCENARIOS[SCENARIO]) throw new Error(`unknown SCENARIO ${SCENARIO}`);
if (SCENARIO.startsWith("mock") && !MOCK) throw new Error("mock scenarios need MOCK_FIXTURE");

export const options = {
  scenarios: SCENARIOS[SCENARIO],
  thresholds: thresholdsFor(SCENARIO),
  noConnectionReuse: false,
  // Keep each virtual student's cookie jar across iterations, like one browser session (the Neon Auth
  // session cookie set at sign-in must survive the claim; k6 resets jars per iteration by default, which
  // produced the 401s on /api/auth/token and /api/assets/readable in the 2026-09-30 local run).
  noCookiesReset: true,
  discardResponseBodies: false,
  summaryTrendStats: ["avg", "p(50)", "p(95)", "p(99)", "max"],
};

// ---------------------------------------------------------------- shared setup
export function setup() {
  const c = catalog();
  const assets = c.status === 200 ? c.json().map((a) => a.id) : [];
  const schedule = SCHEDULE;
  // M2: one common instant for every submission, far enough ahead for all VUs to start and answer.
  const submitAt = Date.now() + num("SUBMIT_LEAD_S", 60) * 1000;
  return { assets, schedule, submitAt };
}

// ---------------------------------------------------------------- per-VU session
let session = null;
function user(index) {
  return users[index % users.length];
}
function timedLogin(u) {
  const t0 = Date.now();
  const s = login(u);
  if (s) loginTime.add(Date.now() - t0);
  return s;
}
function ensureSession() {
  if (!session) session = timedLogin(user(exec.vu.idInTest - 1));
  return session;
}

const think = (perHour) => sleep((-Math.log(1 - Math.random()) * 3600) / perHour * THINK_SCALE);

// ---------------------------------------------------------------- journeys
function library(s) {
  catalog();
  apiGet(s, "/api/assets/readable", "readable");
}
function dashboard(s) {
  rpc(s, "my_profile");
  rpc(s, "my_courses");
}
function pdf(s, data) {
  if (!data.assets.length) return;
  const r = openPdf(s, data.assets[Math.floor(Math.random() * data.assets.length)]);
  check(r, { "pdf 200 or 404 (not entitled)": (x) => x.status === 200 || x.status === 404 });
}

export function smoke(data) {
  const s = ensureSession();
  if (!check(s, { "smoke: logged in": (x) => x !== null })) return;
  library(s);
  dashboard(s);
  pdf(s, data);
  s.token = refreshToken() || s.token;
}

export function reader(data) {
  const s = ensureSession();
  if (!s) return sleep(5);
  const total = PROFILE.pdf + PROFILE.library + PROFILE.dashboard + PROFILE.token;
  let pick = Math.random() * total;
  if ((pick -= PROFILE.pdf) < 0) pdf(s, data);
  else if ((pick -= PROFILE.library) < 0) library(s);
  else if ((pick -= PROFILE.dashboard) < 0) dashboard(s);
  else s.token = refreshToken() || s.token;
  think(total);
}

export function signIn() {
  const s = timedLogin(user(exec.scenario.iterationInTest));
  check(s, { "auth: signed in and claimed": (x) => x !== null });
}

export function classroom(data) {
  const offset = data.schedule ? data.schedule[(exec.vu.idInTest - 1) % data.schedule.length] : 0;
  sleep(offset);
  const s = timedLogin(user(exec.vu.idInTest - 1));
  check(s, { "classroom: first correct attempt succeeded": (x) => x !== null });
}

// ---------------------------------------------------------------- mock tests
function choose(q, vu) {
  return q.options[(vu + q.index) % q.options.length];
}
function oracle(answers) {
  let score = 0;
  for (const q of MOCK.questions) {
    const a = answers[q.id];
    if (a === undefined) continue;
    score += a === q.correct ? MARKS_CORRECT : MARKS_WRONG;
  }
  return score;
}

export function mockAttempt() {
  const s = ensureSession();
  if (!s) return;
  const attempt = startAttempt(s, MOCK.mockTestId);
  if (!check(attempt, { "mock: attempt started": (a) => a !== null })) return;
  const vu = exec.vu.idInTest;
  const answers = {};
  let acknowledged = {};
  let seq = 0;
  const every = num("CHECKPOINT_S", 120) * THINK_SCALE;
  for (const [i, q] of MOCK.questions.map((x, index) => [index, { ...x, index }])) {
    answers[q.id] = choose(q, vu);
    if ((i + 1) % num("ANSWERS_PER_CHECKPOINT", 5) === 0) {
      seq += 1;
      const t0 = Date.now();
      const r = checkpointAttempt(s, attempt.id, answers, seq);
      checkpointTime.add(Date.now() - t0);
      if (r.status === 200) acknowledged = { ...answers };
      sleep(every);
    }
  }
  // Submit with NO snapshot: the score must equal the oracle over what the server acknowledged.
  const t0 = Date.now();
  const r = submitAttempt(s, attempt.id, {});
  submitTime.add(Date.now() - t0);
  if (scoreOf(r) !== oracle(acknowledged)) lostAcknowledged.add(1);
}

export function mockBurst(data) {
  const s = ensureSession();
  if (!s) return;
  const attempt = startAttempt(s, MOCK.mockTestId);
  if (!check(attempt, { "mock: attempt started": (a) => a !== null })) return;
  const vu = exec.vu.idInTest;
  const answers = {};
  MOCK.questions.forEach((q, index) => { answers[q.id] = choose({ ...q, index }, vu); });
  // Everyone submits at the same instant (spread only by SUBMIT_WINDOW_S): the M2 burst.
  const wait = (data.submitAt - Date.now()) / 1000 + Math.random() * num("SUBMIT_WINDOW_S", 1);
  if (wait > 0) sleep(wait);
  const t0 = Date.now();
  const first = submitAttempt(s, attempt.id, answers);
  submitTime.add(Date.now() - t0);
  const expected = oracle(answers);
  if (scoreOf(first) !== expected) scoreMismatch.add(1);
  // Duplicate submit (double click / retry by a student): must return the stored result, unchanged.
  const again = submitAttempt(s, attempt.id, {});
  if (scoreOf(again) === null || scoreOf(again) !== scoreOf(first)) duplicateMismatch.add(1);
}

// Aggregate summary only (public-repo rule, capacity plan §4A item 6): no URLs, tokens or e-mails.
export function handleSummary(data) {
  const keep = {};
  for (const [k, v] of Object.entries(data.metrics)) keep[k] = { values: v.values, thresholds: v.thresholds };
  return { stdout: JSON.stringify({ scenario: SCENARIO, metrics: keep }, null, 1) + "\n" };
}
