// RC5 (client acceptance 2026-10-07): the browser asks the SERVER whether this login is an owner. Owner = the owner
// API (/api/admin/catalog, the call /admin/ itself makes) answered 200 for the current session; anything else is
// "not an owner". The answer only routes and shows a link; every admin read stays authorised server-side.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), "utf8");
const src = read("static/js/psu-auth.js");

function load(adminStatus, { nonce = "nonce-1" } = {}) {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const calls = [];
  const location = { origin: "https://site.test", pathname: "/accounts/login/", search: "", replaced: null, replace(u) { this.replaced = u; }, assign() {} };
  const window = {
    location, localStorage: store(), sessionStorage: store(), history: { replaceState() {} },
    PSU_CONFIG: { dataApiUrl: "https://data.test/rest/v1" }, atob: (s) => Buffer.from(s, "base64").toString("binary"),
    fetch: async (url, init = {}) => {
      calls.push({ url: String(url), session: new Headers(init.headers || {}).get("x-psu-session"), credentials: init.credentials });
      if (String(url) === "/api/admin/catalog") {
        if (adminStatus === "offline") throw new TypeError("Failed to fetch");
        return new Response("{}", { status: adminStatus });
      }
      return new Response("{}", { status: 200 });
    },
  };
  if (nonce) window.localStorage.setItem("psu.session", nonce);
  vm.runInContext(src, vm.createContext({ window, ...window, URLSearchParams, JSON, Headers, Promise, Date, encodeURIComponent }));
  return { PSU: window.PSU, window, calls };
}

describe("PSU.isOwner / homeAfterSignIn (server-decided, UX only)", () => {
  it("owner API 200 for this session -> owner, remembered for this nonce, home is /admin/", async () => {
    const b = load(200);
    expect(await b.PSU.isOwner()).toBe(true);
    expect(b.window.localStorage.getItem("psu.owner")).toBe("nonce-1");
    expect(await b.PSU.homeAfterSignIn()).toBe("/admin/");
    const probe = b.calls.find((c) => c.url === "/api/admin/catalog");
    expect(probe.session).toBe("nonce-1");
    expect(probe.credentials).toBe("same-origin");
  });

  it("ordinary student (403) -> not an owner, home is /dashboard/, any stale owner marker removed", async () => {
    const b = load(403);
    b.window.localStorage.setItem("psu.owner", "nonce-1");
    expect(await b.PSU.homeAfterSignIn()).toBe("/dashboard/");
    expect(b.window.localStorage.getItem("psu.owner")).toBeNull();
  });

  it("401, 5xx or a network failure -> not an owner and no redirect away (the student journey continues)", async () => {
    for (const s of [401, 500, 503, "offline"]) {
      const b = load(s);
      expect(await b.PSU.homeAfterSignIn()).toBe("/dashboard/");
      expect(b.window.location.replaced).toBeNull();
      expect(b.window.localStorage.getItem("psu.owner")).toBeNull();
    }
  });

  it("no session -> not an owner without asking the server", async () => {
    const b = load(200, { nonce: null });
    expect(await b.PSU.isOwner()).toBe(false);
    expect(b.calls.filter((c) => c.url === "/api/admin/catalog")).toEqual([]);
  });

  it("sign-out clears the owner marker", async () => {
    const b = load(200);
    await b.PSU.isOwner();
    await b.PSU.signOut();
    expect(b.window.localStorage.getItem("psu.owner")).toBeNull();
  });

  it("RC6 A: login offers Google sign-in and signup offers Google sign-up; both keep the local email/password form", () => {
    const login = read("accounts/login/index.html");
    const signup = read("accounts/signup/index.html");
    expect(login).toMatch(/<button id="google"[^>]*>(Continue|Sign in) with Google<\/button>/);
    expect(signup).toMatch(/<button id="google"[^>]*>Sign up with Google<\/button>/);
    expect(login).toMatch(/<form id="login-form"[\s\S]*name="password"[\s\S]*<\/form>/);
    expect(signup).toMatch(/<form id="signup-form"[\s\S]*name="password1"[\s\S]*<\/form>/);
    // One provider, one flow: no client id, scope or provider URL in the pages (all server/provider-side).
    for (const html of [login, signup]) expect(html).not.toMatch(/apps\.googleusercontent\.com|accounts\.google\.com|scope=/);
  });

  it("no owner identity is hard-coded in any browser script", () => {
    for (const f of ["static/js/psu-auth.js", "static/js/pages.js", "static/js/nav.js"]) {
      expect(read(f), f).not.toMatch(/financepsuguide@gmail\.com|47b67eae|@gmail\.com/i);
    }
  });
});
