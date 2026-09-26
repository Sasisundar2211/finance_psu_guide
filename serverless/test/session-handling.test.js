// Fix 3: the dashboard's data call must only treat CONFIRMED displacement (the database's
// PSU01) as session_conflict. A missing login session is "session ended"; network and
// server failures are errors that keep local state and never redirect.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../public/static/js/psu-auth.js", import.meta.url), "utf8");
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = () => `${b64url({ alg: "EdDSA" })}.${b64url({ exp: Math.floor(Date.now() / 1000) + 900 })}.s`;

function load({ token, data }) {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const location = { origin: "https://site.test", pathname: "/dashboard/", search: "", replaced: null, replace(u) { this.replaced = u; }, assign() {} };
  const window = {
    location, localStorage: store(), sessionStorage: store(), history: { replaceState() {} },
    PSU_CONFIG: { dataApiUrl: "https://data.test/rest/v1" }, atob: (s) => Buffer.from(s, "base64").toString("binary"),
    fetch: async (url) => {
      const u = String(url);
      if (u === "/api/auth/token") return token();
      if (u.startsWith("https://data.test")) return data();
      return new Response("{}", { status: 200 });
    },
  };
  window.localStorage.setItem("psu.session", "nonce-1"); // this browser holds a claimed session
  vm.runInContext(src, vm.createContext({ window, ...window, URLSearchParams, JSON, Headers, Promise, Date, encodeURIComponent }));
  return { PSU: window.PSU, window };
}

const ok = (body) => () => new Response(JSON.stringify(body), { status: 200 });
const status = (code, body = {}) => () => new Response(JSON.stringify(body), { status: code });
const offline = () => () => { throw new TypeError("Failed to fetch"); };

async function outcome(b) {
  try {
    const value = await b.PSU.rpc("my_profile");
    return { value };
  } catch (err) {
    return { kind: err.kind || "untyped" };
  }
}

describe("dashboard data call: what counts as displacement", () => {
  it("PSU01 from the database is confirmed displacement → session_conflict", async () => {
    const b = load({ token: ok({ token: jwt() }), data: status(400, { code: "PSU01" }) });
    await outcome(b);
    expect(b.window.location.replaced).toBe("/accounts/login/?error=session_conflict");
    expect(b.window.localStorage.getItem("psu.session")).toBeNull();
  });

  it("a network failure on the data call is an error, never displacement", async () => {
    const b = load({ token: ok({ token: jwt() }), data: offline() });
    expect(await outcome(b)).toEqual({ kind: "network" });
    expect(b.window.location.replaced).toBeNull();
    expect(b.window.localStorage.getItem("psu.session")).toBe("nonce-1");
  });

  it("a network failure fetching the JWT is an error, never displacement", async () => {
    const b = load({ token: offline(), data: ok([]) });
    expect(await outcome(b)).toEqual({ kind: "network" });
    expect(b.window.location.replaced).toBeNull();
    expect(b.window.localStorage.getItem("psu.session")).toBe("nonce-1");
  });

  it("a server error (5xx) is an error, never displacement", async () => {
    for (const [token, data] of [[status(503), ok([])], [ok({ token: jwt() }), status(500, { code: "XX000" })],
                                 [ok({ token: jwt() }), status(500, { code: "57014" })]]) {
      const b = load({ token, data });
      expect(await outcome(b)).toEqual({ kind: "server" });
      expect(b.window.location.replaced).toBeNull();
      expect(b.window.localStorage.getItem("psu.session")).toBe("nonce-1");
    }
  });

  it("no login session (JWT request 401) → 'session ended', not session_conflict", async () => {
    const b = load({ token: status(401, { code: "UNAUTHORIZED" }), data: ok([]) });
    await outcome(b);
    expect(b.window.location.replaced).toBe("/accounts/login/?error=session_ended");
    expect(b.window.localStorage.getItem("psu.session")).toBeNull();
  });

  it("success returns the rows and changes nothing", async () => {
    const b = load({ token: ok({ token: jwt() }), data: ok([{ username: "u" }]) });
    expect(await outcome(b)).toEqual({ value: [{ username: "u" }] });
    expect(b.window.location.replaced).toBeNull();
  });
});
