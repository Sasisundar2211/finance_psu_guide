// Measures Cloudflare Workers Free quota consumption of the auth slice (D31.1/D31.2).
//
// Runs the REAL browser client (public/static/js/psu-auth.js) in a vm sandbox with
// a cookie jar, and routes its same-origin fetches to the REAL Pages Function
// handlers (lib/auth-proxy.js, lib/session-claim.js). Only Neon Auth, the database
// and the Data API are faked. Every Pages Function invocation = 1 request against
// the shared 100,000/day Workers Free quota (Cloudflare Pages Functions pricing);
// static pages are free because public/_routes.json limits Functions to /api/*.
//
//   node scripts/measure-quota.mjs                      # current client
//   node scripts/measure-quota.mjs --client <file.js>   # e.g. an older client, for comparison
//   node scripts/measure-quota.mjs --json out.json
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { handleAuthProxy } from "../lib/auth-proxy.js";
import { handleSessionClaim } from "../lib/session-claim.js";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const clientPath = arg("--client") || fileURLToPath(new URL("../public/static/js/psu-auth.js", import.meta.url));
const JWT_LIFETIME_S = Number(arg("--jwt-lifetime") || 900); // Neon's real value: measure live (D20 target 15 min)

const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const DATA_API = "https://ep-x.apirest.example.neon.tech/neondb/rest/v1";
const env = { NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth", ALLOWED_ORIGINS: "",
  D32_KEY_SECRET: "quota-key-local-only", D32_DEVICE_SECRET: "quota-device-local-only" };
// D32's limiter is a database round-trip inside the same Worker request (Neon CU, not Workers quota):
// an allow-all stand-in keeps the journeys flowing without changing any Worker-request count.
const d32 = {
  hit: async () => ({ allowed: true, retry_after: 0, device_valid: false }),
  success: async () => 0,
  emailHit: async () => ({ allowed: true, retry_after: 0 }),
  resetIdentity: async () => null,
  afterReset: async () => 1,
};
const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";

// ------------------------------------------------------------------ fake clock + counters
let now = Date.UTC(2026, 8, 26, 6, 0, 0);
const tally = { functions: {}, upstream: 0, dataApi: 0 };
const bump = (k) => { tally.functions[k] = (tally.functions[k] || 0) + 1; };

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = () => `${b64url({ alg: "EdDSA" })}.${b64url({ sub: USER, exp: Math.floor(now / 1000) + JWT_LIFETIME_S })}.sig`;

// ------------------------------------------------------------------ fake Neon Auth (upstream of the Worker)
globalThis.fetch = async (url) => {
  tally.upstream += 1;
  const path = new URL(String(url)).pathname.split("/auth/")[1];
  const h = new Headers({ "content-type": "application/json" });
  const cookie = (name, v) => h.append("set-cookie", `__Secure-neon-auth.${name}=${v}; Path=/; HttpOnly; Secure; SameSite=None; Domain=ep-x.neonauth.example.neon.tech`);
  let body = {};
  switch (path) {
    case "sign-in/email": cookie("session_token", "tok.sig"); body = { redirect: false, token: "tok" }; break;
    case "sign-in/social": cookie("session_challenge", "c"); body = { url: "https://accounts.google.com/o/oauth2/v2/auth?x", redirect: true }; break;
    case "get-session": cookie("session_token", "tok.sig"); h.set("set-auth-jwt", jwt());
      body = { session: { id: SESSION, userId: USER }, user: { id: USER, name: "asha" } }; break;
    case "token": body = { token: jwt() }; break;
    default: body = { status: true };
  }
  return new Response(JSON.stringify(body), { status: 200, headers: h });
};

// ------------------------------------------------------------------ browser sandbox running the real client
function makeBrowser() {
  const jar = new Map();
  const store = () => { const m = new Map(); return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k), _m: m }; };
  const localStorage = store();
  const location = { origin: ORIGIN, pathname: "/", search: "", replace() {}, assign() {} };

  async function browserFetch(url, init = {}) {
    const u = new URL(String(url), ORIGIN);
    if (u.origin !== ORIGIN) { // Neon Data API: not a Worker request
      tally.dataApi += 1;
      return new Response(JSON.stringify([{ username: "asha" }]), { status: 200 });
    }
    const headers = new Headers(init.headers || {});
    if ((init.method || "GET") !== "GET") headers.set("origin", ORIGIN); // browsers send Origin on same-origin POST
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const req = new Request(u, { method: init.method || "GET", headers, body: init.body });
    let res;
    if (u.pathname.startsWith("/api/auth/")) {
      const path = u.pathname.slice("/api/auth/".length);
      bump(`/api/auth/${path}`);
      res = await handleAuthProxy(req, env, path.split("/"), { d32 });
    } else if (u.pathname === "/api/session/claim") {
      bump("/api/session/claim");
      const pending = [];
      res = await handleSessionClaim(req, env, {
        runClaim: async () => ({ status: "ok", nonce: "n-1" }), waitUntil: (p) => pending.push(p) });
      await Promise.all(pending);
    } else {
      throw new Error(`unexpected same-origin request ${u.pathname} (would be static and free)`);
    }
    for (const c of res.headers.getSetCookie()) { const [nv] = c.split(";"); const i = nv.indexOf("="); jar.set(nv.slice(0, i), nv.slice(i + 1)); }
    return res;
  }

  function newTab() {
    const window = {
      location, localStorage, sessionStorage: store(), history: { replaceState() {} },
      PSU_CONFIG: { dataApiUrl: DATA_API }, fetch: browserFetch, atob: (s) => Buffer.from(s, "base64").toString("binary"),
    };
    const ctx = vm.createContext({
      window, ...window, URLSearchParams, JSON, Headers, Promise, encodeURIComponent, console,
      Date: class extends Date { static now() { return now; } },
    });
    vm.runInContext(readFileSync(clientPath, "utf8"), ctx);
    return { PSU: window.PSU, location };
  }
  return { newTab };
}

// ------------------------------------------------------------------ journeys
async function measure(label, fn) {
  const before = { f: { ...tally.functions }, up: tally.upstream, d: tally.dataApi };
  await fn();
  const functions = {};
  for (const [k, v] of Object.entries(tally.functions)) if (v - (before.f[k] || 0)) functions[k] = v - (before.f[k] || 0);
  const invocations = Object.values(functions).reduce((a, b) => a + b, 0);
  return { journey: label, workerRequests: invocations, upstreamSubrequests: tally.upstream - before.up,
    dataApiRequests: tally.dataApi - before.d, functions };
}

const browser = makeBrowser();
let tab = browser.newTab();
const results = [];
results.push(await measure("sign up", () => tab.PSU.signUp({ username: "asha", email: "a@example.com", password: "pw-123456789" })));  // gitleaks:allow (fake test account, dev-only measurement)
results.push(await measure("resend verification email", () => tab.PSU.resendVerification("a@example.com")));
results.push(await measure("log in (email + password, incl. session claim)", () => tab.PSU.signIn({ email: "a@example.com", password: "x" })));
results.push(await measure("protected page view #1 after login", () => tab.PSU.rpc("my_profile")));
results.push(await measure("protected page views #2-#10 (same tab, JWT valid)", async () => { for (let i = 0; i < 9; i++) await tab.PSU.rpc("my_profile"); }));
tab = browser.newTab(); // new tab: fresh sessionStorage, same login
results.push(await measure("protected page view in a NEW tab", () => tab.PSU.rpc("my_profile")));
now += (JWT_LIFETIME_S + 5) * 1000;
results.push(await measure("protected page view after JWT expiry", () => tab.PSU.rpc("my_profile")));
results.push(await measure("Google sign-in: start", () => tab.PSU.signInWithGoogle()));
tab.location.search = "?neon_auth_session_verifier=v1";
results.push(await measure("Google sign-in: complete (incl. session claim)", () => tab.PSU.completeGoogle()));
tab.location.search = "";
results.push(await measure("password reset: request", () => tab.PSU.requestPasswordReset("a@example.com")));
results.push(await measure("password reset: set new password", () => tab.PSU.resetPassword("t", "new-pw-123456")));
results.push(await measure("sign out", () => tab.PSU.signOut()));

const pad = (s, n) => String(s).padEnd(n);
console.log(`client: ${clientPath}\nJWT lifetime assumed: ${JWT_LIFETIME_S}s\n`);
console.log(`${pad("journey", 52)}${pad("Worker req", 12)}${pad("upstream", 10)}Data API`);
for (const r of results) console.log(`${pad(r.journey, 52)}${pad(r.workerRequests, 12)}${pad(r.upstreamSubrequests, 10)}${r.dataApiRequests}`);
const out = arg("--json");
if (out) writeFileSync(out, JSON.stringify({ clientPath, JWT_LIFETIME_S, results }, null, 2));
