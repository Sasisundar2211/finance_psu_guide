// P3: psu-auth.js turns a 429 into a trusted wait in seconds (header value, else 10 s)
// and passes it to the page with the sign-in error. It never retries by itself.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const src = readFileSync(new URL("../public/static/js/psu-auth.js", import.meta.url), "utf8");

function load(respond) {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const fetch = vi.fn(async () => respond());
  const window = {
    location: { origin: "https://site.test", pathname: "/accounts/login/", search: "", replace() {}, assign() {} },
    localStorage: store(), sessionStorage: store(), history: { replaceState() {} }, PSU_CONFIG: {}, fetch,
  };
  vm.runInContext(src, vm.createContext({ window, ...window, URLSearchParams, JSON, Headers, Promise, Date, encodeURIComponent }));
  return { PSU: window.PSU, fetch };
}

const tooMany = (headers) => () => new Response("Too Many Requests", { status: 429, headers });

describe("429 → retryAfter", () => {
  it.each([
    [{ "x-retry-after": "9" }, 9],
    [{ "retry-after": "30", "x-retry-after": "9" }, 30],
    [{ "retry-after": "0" }, 1],
    [{}, 10],
    [{ "x-retry-after": "abc" }, 10],
    [{ "x-retry-after": "99999" }, 10],
    // D32 A3: the Worker's own e-mail 429 carries the exact wait, up to a day
    [{ "retry-after": "3601" }, 3601],
    [{ "retry-after": "79200" }, 79200],
    [{ "retry-after": "86400" }, 86400],
    [{ "retry-after": "86401" }, 10],
    [{ "retry-after": "1e5" }, 10],
  ])("headers %j → %i s", async (headers, expected) => {
    const { PSU, fetch } = load(tooMany(headers));
    const r = await PSU.signIn({ email: "a@example.com", password: "pw" });
    expect(r).toMatchObject({ ok: false, status: 429, retryAfter: expected });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("e-mail endpoints report retryAfter on the raw response too", async () => {
    const { PSU, fetch } = load(tooMany({ "x-retry-after": "7" }));
    const r = await PSU.requestPasswordReset("a@example.com");
    expect(r).toMatchObject({ ok: false, status: 429, retryAfter: 7 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("non-429 failures carry no retryAfter", async () => {
    const { PSU } = load(() => new Response(JSON.stringify({ code: "INVALID_EMAIL_OR_PASSWORD" }), { status: 401 }));
    const r = await PSU.signIn({ email: "a@example.com", password: "pw" });
    expect(r).toMatchObject({ ok: false, error: "INVALID_EMAIL_OR_PASSWORD", status: 401 });
    expect(r.retryAfter).toBeUndefined();
  });
});
