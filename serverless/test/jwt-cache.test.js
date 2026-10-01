// The browser JWT cache must never outlive or cross a session (D20 via D31.2).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../public/static/js/psu-auth.js", import.meta.url), "utf8");
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (tag, exp = Math.floor(Date.now() / 1000) + 900) => `${b64url({ alg: "EdDSA" })}.${b64url({ exp, tag })}.s`;

function load({ claimToken, tokenEndpoint = () => jwt("fetched"), dataApi = () => ({ status: 200, body: [] }) }) {
  const calls = [];
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const location = { origin: "https://site.test", pathname: "/", search: "", replaced: null, replace(u) { this.replaced = u; }, assign() {} };
  const window = {
    location, localStorage: store(), sessionStorage: store(), history: { replaceState() {} },
    PSU_CONFIG: { dataApiUrl: "https://data.test/rest/v1" }, atob: (s) => Buffer.from(s, "base64").toString("binary"),
    fetch: async (url, init = {}) => {
      const u = String(url);
      calls.push({ url: u, auth: new Headers(init.headers || {}).get("authorization") });
      if (u === "/api/session/claim") return new Response(JSON.stringify({ status: "ok", nonce: `n-${calls.length}`, token: claimToken }), { status: 200 });
      if (u === "/api/auth/token") return new Response(JSON.stringify({ token: tokenEndpoint() }), { status: 200 });
      if (u.startsWith("/api/auth/")) return new Response("{}", { status: 200 });
      const r = dataApi(); return new Response(JSON.stringify(r.body), { status: r.status });
    },
  };
  vm.runInContext(src, vm.createContext({ window, ...window, URLSearchParams, JSON, Headers, Promise, Date, encodeURIComponent }));
  return { PSU: window.PSU, calls, window };
}

const dataCalls = (calls) => calls.filter((c) => c.url.startsWith("https://data.test"));

describe("JWT cache", () => {
  it("uses the JWT returned by the claim, without a token request", async () => {
    // One token: jwt() stamps `exp` from the current second, so building it twice could differ.
    const token = jwt("from-claim");
    const b = load({ claimToken: token });
    await b.PSU.signIn({ email: "a@x", password: "p" });
    await b.PSU.rpc("my_profile");
    expect(b.calls.some((c) => c.url === "/api/auth/token")).toBe(false);
    expect(dataCalls(b.calls)[0].auth).toContain(token.split(".")[1]);
  });

  it("never reuses a cached JWT after the session nonce changes", async () => {
    const old = jwt("old-session");
    const b = load({ claimToken: old });
    await b.PSU.signIn({ email: "a@x", password: "p" });
    b.window.localStorage.setItem("psu.session", "a-different-nonce"); // newer login in another tab
    await b.PSU.rpc("my_profile");
    expect(b.calls.filter((c) => c.url === "/api/auth/token")).toHaveLength(1);
    expect(dataCalls(b.calls)[0].auth).not.toContain(old.split(".")[1]);
  });

  it("refetches an expired JWT and clears everything on sign-out and session conflict", async () => {
    const b = load({ claimToken: jwt("expired", Math.floor(Date.now() / 1000) - 1),
      dataApi: () => ({ status: 400, body: { code: "PSU01" } }) });
    await b.PSU.signIn({ email: "a@x", password: "p" });
    await b.PSU.rpc("my_profile");
    expect(b.calls.filter((c) => c.url === "/api/auth/token")).toHaveLength(1); // expired → refetched
    expect(b.window.location.replaced).toBe("/accounts/login/?error=session_conflict");
    expect(b.window.sessionStorage.getItem("psu.jwt")).toBeNull();
    expect(b.window.localStorage.getItem("psu.session")).toBeNull();
    const c = load({ claimToken: jwt("x") });
    await c.PSU.signIn({ email: "a@x", password: "p" });
    await c.PSU.signOut();
    expect(c.window.sessionStorage.getItem("psu.jwt")).toBeNull();
  });
});
