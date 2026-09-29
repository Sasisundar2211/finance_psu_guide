// Unit tests for the same-origin Neon Auth proxy (D31.1) and the session claim (D31.2).
// Upstream Neon Auth and the database are faked; live behavior is proven by the E2E run.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTH_UPSTREAM_TIMEOUT_MS, handleAuthProxy, rewriteSetCookie, validRetrySeconds } from "../lib/auth-proxy.js";
import { handleSessionClaim, neonClaimRunner } from "../lib/session-claim.js";

const SITE = "https://phase9-dev.finance-psu-guide.pages.dev";
const env = { NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth", ALLOWED_ORIGINS: "" };
const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";

function req(path, { method = "POST", origin = SITE, cookie, body, headers = {} } = {}) {
  const h = new Headers({ "content-type": "application/json", ...headers });
  if (origin) h.set("origin", origin);
  if (cookie) h.set("cookie", cookie);
  return new Request(`${SITE}${path}`, { method, headers: h, body });
}

function upstream(status = 200, body = {}, headers = {}) {
  const h = new Headers({ "content-type": "application/json", ...headers });
  return new Response(JSON.stringify(body), { status, headers: h });
}

function stubFetch(...responses) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    calls.push({ url: String(url), init });
    const next = responses.length > 1 ? responses.shift() : responses[0];
    return typeof next === "function" ? next(url, init) : next.clone();
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("auth proxy: surface", () => {
  it("refuses paths outside the allow-list", async () => {
    const calls = stubFetch(upstream());
    for (const p of ["admin/list-users", "callback/google", "update-user", "delete-user", ""]) {
      const res = await handleAuthProxy(req(`/api/auth/${p}`), env, p.split("/"));
      expect(res.status).toBe(404);
    }
    expect(calls).toHaveLength(0);
  });

  it("enforces the method per path", async () => {
    stubFetch(upstream());
    const res = await handleAuthProxy(req("/api/auth/get-session"), env, ["get-session"]);
    expect(res.status).toBe(405);
  });

  it("refuses cross-origin and origin-less writes (CSRF)", async () => {
    const calls = stubFetch(upstream());
    const body = JSON.stringify({ email: "a@example.com", password: "x" });
    for (const origin of ["https://evil.example", null]) {
      const res = await handleAuthProxy(req("/api/auth/sign-in/email", { origin, body }), env, ["sign-in", "email"]);
      expect(res.status).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it("allows only Google as a social provider (D19)", async () => {
    const calls = stubFetch(upstream(200, { url: "https://accounts.google.com/o/oauth2/v2/auth?x=1", redirect: true }));
    const bad = await handleAuthProxy(
      req("/api/auth/sign-in/social", { body: JSON.stringify({ provider: "github" }) }), env, ["sign-in", "social"]);
    expect(bad.status).toBe(400);
    expect(calls).toHaveLength(0);
    const ok = await handleAuthProxy(
      req("/api/auth/sign-in/social", { body: JSON.stringify({ provider: "google", callbackURL: `${SITE}/x/` }) }),
      env, ["sign-in", "social"]);
    expect(ok.status).toBe(200);
    expect(JSON.parse(calls[0].init.body).provider).toBe("google");
  });
});

describe("auth proxy: request forwarding (mirrors @neondatabase/auth)", () => {
  it("forwards only Neon Auth cookies, the Origin, allow-listed headers and the query", async () => {
    const calls = stubFetch(upstream());
    const cookie = "__Secure-neon-auth.session_token=abc.sig; analytics=zzz; __Secure-neon-auth.session_challenge=q";
    await handleAuthProxy(
      new Request(`${SITE}/api/auth/get-session?neon_auth_session_verifier=v1`, {
        headers: { cookie, origin: SITE, "x-forwarded-for": "1.2.3.4", "user-agent": "UA" },
      }),
      env, ["get-session"]);
    const { url, init } = calls[0];
    expect(url).toBe(`${env.NEON_AUTH_BASE_URL}/get-session?neon_auth_session_verifier=v1`);
    expect(init.headers.get("cookie")).toBe(
      "__Secure-neon-auth.session_token=abc.sig; __Secure-neon-auth.session_challenge=q");
    expect(init.headers.get("origin")).toBe(SITE);
    expect(init.headers.get("x-neon-auth-middleware")).toBe("true");
    expect(init.headers.get("user-agent")).toBe("UA");
    expect(init.headers.has("x-forwarded-for")).toBe(false);
    expect(init.redirect).toBe("manual");
  });
});

describe("auth proxy: response relay", () => {
  it("re-issues cookies first-party and drops non-allow-listed headers", async () => {
    const h = new Headers({ "content-type": "application/json", "set-auth-jwt": "jwt.value", "x-internal": "1",
      "access-control-allow-origin": "*" });
    h.append("set-cookie",
      "__Secure-neon-auth.session_token=tok; Domain=ep-x.neonauth.example.neon.tech; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=604800");
    h.append("set-cookie", "__Secure-neon-auth.session_challenge=c; Path=/; SameSite=None; Secure");
    stubFetch(new Response("{}", { status: 200, headers: h }));
    const res = await handleAuthProxy(req("/api/auth/sign-in/email", { body: "{}" }), env, ["sign-in", "email"]);
    const cookies = res.headers.getSetCookie();
    expect(cookies).toEqual([
      "__Secure-neon-auth.session_token=tok; Path=/; HttpOnly; Max-Age=604800; Secure; SameSite=Lax",
      "__Secure-neon-auth.session_challenge=c; Path=/; Secure; SameSite=Lax",
    ]);
    expect(res.headers.get("set-auth-jwt")).toBe("jwt.value");
    expect(res.headers.has("x-internal")).toBe(false);
    expect(res.headers.has("access-control-allow-origin")).toBe(false);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("a stalled Neon Auth is aborted by the upstream timeout → 502, not a hanging request", async () => {
    const expired = AbortSignal.abort(new DOMException("upstream timeout", "TimeoutError"));
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(expired);
    const fetch = vi.fn((url, init) => (init.signal.aborted ? Promise.reject(init.signal.reason) : new Promise(() => {})));
    vi.stubGlobal("fetch", fetch);
    try {
      const res = await handleAuthProxy(req("/api/auth/sign-in/email", { body: "{}" }), env, ["sign-in", "email"]);
      expect(res.status).toBe(502);
      expect(timeout).toHaveBeenCalledWith(AUTH_UPSTREAM_TIMEOUT_MS);
      expect(fetch.mock.calls[0][1].signal).toBe(expired);
    } finally {
      timeout.mockRestore();
    }
  });

  it("returns 502 when Neon Auth is unreachable, without leaking detail", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("getaddrinfo ENOTFOUND secret-host"); }));
    const res = await handleAuthProxy(req("/api/auth/get-session", { method: "GET" }), env, ["get-session"]);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("secret-host");
  });

  it("relays a valid rate-limit Retry-After with the 429 (Neon Auth sends x-retry-after)", async () => {
    stubFetch(new Response("Too Many Requests", { status: 429, headers: { "x-retry-after": "9", "retry-after": "0" } }));
    const res = await handleAuthProxy(req("/api/auth/sign-in/email", { body: "{}" }), env, ["sign-in", "email"]);
    expect(res.status).toBe(429);
    expect(res.headers.get("x-retry-after")).toBe("9");
    expect(res.headers.get("retry-after")).toBe("0");
  });

  it.each(["-1", "1e3", "3601", "99999", "9.5", "Wed, 21 Oct 2026 07:28:00 GMT", ""])(
    "drops a malformed retry header value %j", async (v) => {
      stubFetch(new Response("", { status: 429, headers: { "x-retry-after": v, "retry-after": v } }));
      const res = await handleAuthProxy(req("/api/auth/sign-in/email", { body: "{}" }), env, ["sign-in", "email"]);
      expect(res.headers.has("x-retry-after")).toBe(false);
      expect(res.headers.has("retry-after")).toBe(false);
    });

  it("validRetrySeconds accepts only whole seconds 0..3600", () => {
    expect([" 9 ", "0", "3600"].map(validRetrySeconds)).toEqual([9, 0, 3600]);
    expect(["3601", "abc", null, undefined, "12345"].map(validRetrySeconds)).toEqual([null, null, null, null, null]);
  });

  it("rewriteSetCookie never keeps Domain, SameSite=None or Partitioned", () => {
    const out = rewriteSetCookie("a=b; domain=.neon.tech; samesite=none; partitioned; secure; path=/");
    expect(out).toBe("a=b; path=/; Secure; SameSite=Lax");
  });
});

describe("session claim (D20 via D31.2)", () => {
  const session = { session: { id: SESSION, userId: USER }, user: { id: USER, name: "Asha" } };
  const claimReq = (origin = SITE) =>
    req("/api/session/claim", { origin, cookie: "__Secure-neon-auth.session_token=t", body: "{}" });

  it("issues the nonce for a validated session and revokes other sessions", async () => {
    const calls = stubFetch(upstream(200, session), upstream(200, { status: true }));
    const runClaim = vi.fn(async () => ({ status: "ok", nonce: "n-1" }));
    const pending = [];
    const res = await handleSessionClaim(claimReq(), env, { runClaim, waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", nonce: "n-1" });
    expect(runClaim).toHaveBeenCalledWith(USER, SESSION, "Asha");
    expect(calls[0].url).toBe(`${env.NEON_AUTH_BASE_URL}/get-session`);
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.body).toBeUndefined();
    expect(calls[1].url).toBe(`${env.NEON_AUTH_BASE_URL}/revoke-other-sessions`);
  });

  it("returns Neon's set-auth-jwt with the nonce, and never on a conflict", async () => {
    stubFetch(upstream(200, session, { "set-auth-jwt": "h.p.s" }), upstream(200, {}));
    const ok = await handleSessionClaim(claimReq(), env, {
      runClaim: async () => ({ status: "ok", nonce: "n-2" }), waitUntil: () => {} });
    expect(await ok.json()).toEqual({ status: "ok", nonce: "n-2", token: "h.p.s" });
    stubFetch(upstream(200, session, { "set-auth-jwt": "h.p.s" }));
    const conflict = await handleSessionClaim(claimReq(), env, {
      runClaim: async () => ({ status: "session_conflict" }), waitUntil: () => {} });
    expect(await conflict.text()).not.toContain("h.p.s");
  });

  it("maps a displaced session to 409 session_conflict and revokes nothing", async () => {
    const calls = stubFetch(upstream(200, session));
    const res = await handleSessionClaim(claimReq(), env, {
      runClaim: async () => ({ status: "session_conflict", nonce: null }), waitUntil: () => {} });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "session_conflict" });
    expect(calls).toHaveLength(1);
  });

  it("refuses when Neon Auth has no session, without touching the database", async () => {
    stubFetch(upstream(200, null));
    const runClaim = vi.fn();
    const res = await handleSessionClaim(claimReq(), env, { runClaim });
    expect(res.status).toBe(401);
    expect(runClaim).not.toHaveBeenCalled();
  });

  it("refuses a session whose user does not match", async () => {
    stubFetch(upstream(200, { session: { id: SESSION, userId: "33333333-3333-4333-8333-333333333333" },
      user: { id: USER } }));
    const runClaim = vi.fn();
    expect((await handleSessionClaim(claimReq(), env, { runClaim })).status).toBe(401);
    expect(runClaim).not.toHaveBeenCalled();
  });

  it("fails closed when the database is unavailable", async () => {
    stubFetch(upstream(200, session));
    const res = await handleSessionClaim(claimReq(), env, { runClaim: async () => { throw new Error("db down"); } });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("nonce");
  });

  it("fails closed (503, no stack) when the worker database secret is missing", async () => {
    stubFetch(upstream(200, session));
    const neon = vi.fn();
    const res = await handleSessionClaim(claimReq(), env, { runClaim: neonClaimRunner({}, neon) });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "claim_unavailable" });
    expect(neon).not.toHaveBeenCalled();
  });

  it("maps unverified to 403 and rejects cross-origin and GET", async () => {
    stubFetch(upstream(200, session));
    expect((await handleSessionClaim(claimReq(), env, {
      runClaim: async () => ({ status: "unverified" }) })).status).toBe(403);
    expect((await handleSessionClaim(claimReq("https://evil.example"), env, { runClaim: vi.fn() })).status).toBe(403);
    expect((await handleSessionClaim(req("/api/session/claim", { method: "GET" }), env, { runClaim: vi.fn() }))
      .status).toBe(405);
  });
});
