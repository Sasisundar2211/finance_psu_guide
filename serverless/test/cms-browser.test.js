// Browser side of the owner CMS: PSU.apiFetch (the bridge the supplied admin UI needs)
// attaches the CURRENT session nonce, and leaves the page exactly as rpc() does when
// the login is gone or displaced. Runs the real public/static/js/psu-auth.js.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../public/static/js/psu-auth.js", import.meta.url), "utf8");

function load(respond, { nonce = "nonce-1" } = {}) {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const location = { origin: "https://site.test", pathname: "/admin/", search: "", replaced: null, replace(u) { this.replaced = u; }, assign() {} };
  const calls = [];
  const window = {
    location, localStorage: store(), sessionStorage: store(), history: { replaceState() {} },
    PSU_CONFIG: { dataApiUrl: "https://data.test/rest/v1" },
    fetch: async (url, init) => { calls.push({ url: String(url), init }); return respond(); },
  };
  if (nonce) window.localStorage.setItem("psu.session", nonce);
  vm.runInContext(src, vm.createContext({ window, ...window, URLSearchParams, JSON, Headers, Response, Promise, Date, encodeURIComponent }));
  return { PSU: window.PSU, window, calls };
}
const reply = (status, body = {}) => () => new Response(JSON.stringify(body), { status });

describe("PSU.apiFetch", () => {
  it("sends the current nonce, same-origin credentials, no caching", async () => {
    const b = load(reply(200, { ok: true }));
    const res = await b.PSU.apiFetch("/api/admin/catalog");
    expect(res.status).toBe(200);
    const { init } = b.calls[0];
    expect(init.headers.get("x-psu-session")).toBe("nonce-1");
    expect([init.credentials, init.cache]).toEqual(["same-origin", "no-store"]);
  });

  it("keeps caller headers (multipart uploads set none; JSON writes set content-type)", async () => {
    const b = load(reply(201));
    await b.PSU.apiFetch("/api/admin/subjects", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(b.calls[0].init.headers.get("content-type")).toBe("application/json");
  });

  it("no local session → login page, no request made", async () => {
    const b = load(reply(200), { nonce: null });
    expect(await b.PSU.apiFetch("/api/admin/catalog")).toBeNull();
    expect(b.calls).toHaveLength(0);
    expect(b.window.location.replaced).toBe("/accounts/login/");
  });

  it("displaced session (409 SESSION_CONFLICT) → session_conflict page, nonce cleared", async () => {
    const b = load(reply(409, { error: "SESSION_CONFLICT" }));
    expect(await b.PSU.apiFetch("/api/assets/x/pdf")).toBeNull();
    expect(b.window.location.replaced).toBe("/accounts/login/?error=session_conflict");
    expect(b.window.localStorage.getItem("psu.session")).toBeNull();
  });

  it("login gone (401) → session_ended page", async () => {
    const b = load(reply(401, { error: "UNAUTHORIZED" }));
    expect(await b.PSU.apiFetch("/api/admin/catalog")).toBeNull();
    expect(b.window.location.replaced).toBe("/accounts/login/?error=session_ended");
  });

  it("other refusals (403 owner-only, 404, 409 CONFLICT) are returned for the page to explain", async () => {
    for (const [code, body] of [[403, { error: "FORBIDDEN" }], [404, {}], [409, { error: "CONFLICT" }]]) {
      const b = load(reply(code, body));
      const res = await b.PSU.apiFetch("/api/admin/catalog");
      expect(res.status).toBe(code);
      expect(b.window.location.replaced).toBeNull();
    }
  });
});
