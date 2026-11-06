// D62 proof of concept: Auth0 phone-only sign-up/sign-in and Google, the site-kept session, and the MSG91 Action.
// MOCKED PROVIDER: Auth0 and MSG91 are fetch stubs here. These tests prove our side of the contract only; they are not
// evidence that a real SMS was delivered or that a real Auth0 tenant behaves this way.
import { createRequire } from "node:module";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetJwksCache, auth0Config, b64url, verifyIdToken } from "../lib/auth0.js";
import { A0_COOKIE, A0_OAUTH_COOKIE, handleAuth0, withAuth0Session } from "../lib/auth0-poc.js";

const require = createRequire(import.meta.url);
const action = require("../auth0/actions/custom-phone-provider-msg91.cjs");

const SITE = "https://d62-poc.finance-psu-guide.pages.dev";
const DOMAIN = "psu-dev.in.auth0.com";
const env = {
  AUTH0_POC: "on", AUTH0_POC_HOST: "d62-poc.finance-psu-guide.pages.dev", AUTH0_DOMAIN: DOMAIN, AUTH0_CLIENT_ID: "client-123", AUTH0_CLIENT_SECRET: "secret-test-only",
  D32_KEY_SECRET: "d32-key-secret-test-only", ALLOWED_ORIGINS: "",
};
const PHONE = "+919812345678";
const enc = new TextEncoder();
let keys, jwk;

beforeAll(async () => {
  keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  jwk = { ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "k1", use: "sig", alg: "RS256" };
});
beforeEach(() => _resetJwksCache());
afterEach(() => vi.restoreAllMocks());

const now = () => Math.floor(Date.now() / 1000);
async function token(claims = {}, header = {}, key = keys?.privateKey) {
  const h = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1", ...header })));
  const p = b64url(enc.encode(JSON.stringify({ iss: `https://${DOMAIN}/`, aud: "client-123", iat: now(), exp: now() + 600,
    sub: "sms|abc123", phone_number: PHONE, phone_number_verified: true, ...claims })));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${b64url(sig)}`;
}
const cfg = () => auth0Config(env, new Request(SITE));
const fetchJwks = async () => [jwk];

const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function auth0Stub(routes) {
  const calls = [];
  const fetchImpl = vi.fn(async (url, init) => {
    const u = new URL(String(url));
    const b = init?.body ? JSON.parse(init.body) : null;
    calls.push({ path: u.pathname, body: b });
    const r = routes[u.pathname];
    return typeof r === "function" ? r(b) : r ?? jsonRes(404, {});
  });
  return { fetchImpl, calls };
}
const d32 = (over = {}) => ({ smsHit: vi.fn(async () => ({ allowed: true, retry_after: 0 })), ...over });
const sqlStub = (row) => vi.fn(async () => [row]);
const post = (path, body, cookie) => new Request(`${SITE}/api/auth0/${path}`, {
  method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", origin: SITE, "cf-connecting-ip": "203.0.113.7", ...(cookie ? { cookie } : {}) },
});
const run = (req, path, deps) => handleAuth0(req, env, path, { fetchJwks, ...deps });

describe("auth0Config: the PoC is off unless explicitly on, and never on production", () => {
  it("off without AUTH0_POC=on, with a bad domain, or missing the secret", () => {
    const r = new Request(SITE);
    expect(auth0Config({ ...env, AUTH0_POC: "" }, r)).toBeNull();
    expect(auth0Config({ ...env, AUTH0_DOMAIN: "https://x" }, r)).toBeNull();
    expect(auth0Config({ ...env, AUTH0_CLIENT_SECRET: "" }, r)).toBeNull();
    expect(auth0Config(env, r)).toMatchObject({ issuer: `https://${DOMAIN}/`, clientId: "client-123" });
  });
  it("off on every other preview alias that shares the Preview environment (cms-dev, d61-rc, deployment hashes)", () => {
    for (const h of ["cms-dev.finance-psu-guide.pages.dev", "d61-rc.finance-psu-guide.pages.dev", "07ae4159.finance-psu-guide.pages.dev"]) {
      expect(auth0Config(env, new Request(`https://${h}/api/auth0/phone/start`))).toBeNull();
    }
    expect(auth0Config({ ...env, AUTH0_POC_HOST: "" }, new Request(SITE))).toBeNull();
  });
  it("off on financepsuguide.com even when every variable is set", () => {
    expect(auth0Config(env, new Request("https://financepsuguide.com/api/auth0/phone/start"))).toBeNull();
    expect(auth0Config(env, new Request("https://www.financepsuguide.com/"))).toBeNull();
  });
  it("every route answers 404 when off", async () => {
    const res = await handleAuth0(post("phone/start", { phoneNumber: PHONE }), { ...env, AUTH0_POC: "off" }, "phone/start", {});
    expect(res.status).toBe(404);
  });
});

describe("verifyIdToken (RS256 against the tenant JWKS)", () => {
  it("accepts a genuine token and returns its claims", async () => {
    expect((await verifyIdToken(cfg(), await token(), { fetchJwks })).sub).toBe("sms|abc123");
  });
  it.each([
    ["wrong issuer", { iss: "https://evil.example/" }],
    ["wrong audience", { aud: "other-client" }],
    ["audience list without azp", { aud: ["client-123", "api"] }],
    ["expired", { exp: now() - 3600 }],
    ["issued in the future", { iat: now() + 3600 }],
  ])("refuses %s", async (_, claims) => {
    await expect(verifyIdToken(cfg(), await token(claims), { fetchJwks })).rejects.toMatchObject({ kind: "bad_token" });
  });
  it("refuses a nonce mismatch, alg none/HS256, an unknown kid and a forged signature", async () => {
    await expect(verifyIdToken(cfg(), await token({ nonce: "a" }), { fetchJwks, nonce: "b" })).rejects.toMatchObject({ kind: "bad_token" });
    const t = await token();
    const [h, p] = t.split(".");
    const none = `${b64url(enc.encode(JSON.stringify({ alg: "none", kid: "k1" })))}.${p}.`;
    const hs = `${b64url(enc.encode(JSON.stringify({ alg: "HS256", kid: "k1" })))}.${p}.${t.split(".")[2]}`;
    for (const bad of [none, hs, await token({}, { kid: "k9" })]) {
      await expect(verifyIdToken(cfg(), bad, { fetchJwks })).rejects.toMatchObject({ kind: "bad_token" });
    }
    const tampered = `${h}.${b64url(enc.encode(JSON.stringify({ ...JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/"))), sub: "sms|someoneelse" })))}.${t.split(".")[2]}`;
    await expect(verifyIdToken(cfg(), tampered, { fetchJwks })).rejects.toMatchObject({ kind: "bad_token" });
    const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign"]);
    await expect(verifyIdToken(cfg(), await token({}, {}, other.privateKey), { fetchJwks })).rejects.toMatchObject({ kind: "bad_token" });
  });
});

describe("POST phone/start", () => {
  it("limits per IP then per number (D61) and only then asks Auth0 to send a code", async () => {
    const { fetchImpl, calls } = auth0Stub({ "/passwordless/start": jsonRes(200, {}) });
    const dd = d32();
    const res = await run(post("phone/start", { phoneNumber: PHONE }), "phone/start", { d32: dd, fetchImpl });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(dd.smsHit).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([{ path: "/passwordless/start", body: { client_id: "client-123", client_secret: "secret-test-only", connection: "sms", phone_number: PHONE, send: "code" } }]);
  });
  it("refuses non-Indian or malformed numbers, cross-origin calls and limited clients without calling Auth0", async () => {
    const { fetchImpl, calls } = auth0Stub({});
    for (const n of ["+14155550100", "9812345678", "+915812345678", null]) {
      expect((await run(post("phone/start", { phoneNumber: n }), "phone/start", { d32: d32(), fetchImpl })).status).toBe(400);
    }
    const cross = new Request(`${SITE}/api/auth0/phone/start`, { method: "POST", body: "{}", headers: { origin: "https://evil.example" } });
    expect((await run(cross, "phone/start", { d32: d32(), fetchImpl })).status).toBe(403);
    const limited = d32({ smsHit: vi.fn(async () => ({ allowed: false, retry_after: 600 })) });
    const res = await run(post("phone/start", { phoneNumber: PHONE }), "phone/start", { d32: limited, fetchImpl });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("600");
    expect(calls).toHaveLength(0);
  });
});

describe("POST phone/verify", () => {
  const ok = { status: "ok", user_id: "11111111-1111-4111-8111-111111111111", session_id: "22222222-2222-4222-8222-222222222222", nonce: "33333333-3333-4333-8333-333333333333", created: true };
  const verifyWith = async (idToken, sql = sqlStub(ok), body = { phoneNumber: PHONE, code: "123456" }) => {
    const { fetchImpl, calls } = auth0Stub({ "/oauth/token": jsonRes(200, { id_token: idToken }) });
    return { res: await run(post("phone/verify", body), "phone/verify", { sql, fetchImpl }), sql, calls };
  };

  it("phone-only sign-up: Auth0's verified token → account + session cookie + nonce; no e-mail anywhere", async () => {
    const { res, sql, calls } = await verifyWith(await token());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ nonce: ok.nonce, created: true });
    expect(calls[0].body).toMatchObject({ grant_type: "http://auth0.com/oauth/grant-type/passwordless/otp", realm: "sms", username: PHONE, otp: "123456" });
    const [text, args] = sql.mock.calls[0];
    expect(text).toContain("app_private.a0_sign_in");
    expect(args.slice(0, 4)).toEqual(["sms|abc123", PHONE, null, null]);
    expect(args[4]).toMatch(/^\\x[0-9a-f]{64}$/);
    const cookie = res.headers.get("set-cookie");
    expect(cookie).toMatch(new RegExp(`^${A0_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800$`));
    expect(args[4]).not.toContain(cookie.split(";")[0].split("=")[1]); // only the hash reaches the database
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("every login gets a fresh session token (no fixation)", async () => {
    const a = (await verifyWith(await token())).res.headers.get("set-cookie");
    const b = (await verifyWith(await token())).res.headers.get("set-cookie");
    expect(a).not.toBe(b);
  });

  it("wrong, expired or reused code (Auth0 invalid_grant) → 400 INVALID_OTP, no account touched", async () => {
    const sql = sqlStub(ok);
    const { fetchImpl } = auth0Stub({ "/oauth/token": jsonRes(403, { error: "invalid_grant", error_description: "Wrong phone number or verification code." }) });
    const res = await run(post("phone/verify", { phoneNumber: PHONE, code: "000000" }), "phone/verify", { sql, fetchImpl });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: "INVALID_OTP" }); // Auth0's own text (it names the number) is not passed on
    expect(sql).not.toHaveBeenCalled();
  });

  it("a malformed code never reaches Auth0", async () => {
    const { fetchImpl, calls } = auth0Stub({});
    for (const code of ["12345", "1234567", "abcdef", ""]) {
      expect((await run(post("phone/verify", { phoneNumber: PHONE, code }), "phone/verify", { sql: sqlStub(ok), fetchImpl })).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("a token for another number or a non-SMS identity is refused", async () => {
    for (const claims of [{ phone_number: "+919800000000" }, { phone_number: undefined }, { sub: "google-oauth2|g1" }]) {
      const { res, sql } = await verifyWith(await token(claims));
      expect(res.status).toBe(400);
      expect(sql).not.toHaveBeenCalled();
    }
  });

  it("an identity that would collide with another account → 409, no cookie", async () => {
    const { res } = await verifyWith(await token(), sqlStub({ status: "conflict" }));
    expect(res.status).toBe(409);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("logs outcomes only: never the number, the code or a token", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { res } = await verifyWith(await token());
    const cookie = res.headers.get("set-cookie").split(";")[0].split("=")[1];
    const out = spy.mock.calls.flat().join(" ");
    for (const secret of [PHONE, PHONE.slice(3), "123456", cookie]) expect(out).not.toContain(secret);
  });
});

describe("Google through Auth0", () => {
  it("google/start redirects to /authorize with PKCE S256, state, nonce and the Google connection", async () => {
    const res = await run(new Request(`${SITE}/api/auth0/google/start`), "google/start", {});
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location"));
    expect(loc.origin + loc.pathname).toBe(`https://${DOMAIN}/authorize`);
    expect(Object.fromEntries(loc.searchParams)).toMatchObject({ response_type: "code", client_id: "client-123", connection: "google-oauth2",
      code_challenge_method: "S256", redirect_uri: `${SITE}/api/auth0/callback` });
    const cookie = res.headers.get("set-cookie");
    expect(cookie).toMatch(new RegExp(`^${A0_OAUTH_COOKIE}=[^;]+; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$`));
    const [state, nonce] = cookie.split(";")[0].split("=")[1].split(".");
    expect(loc.searchParams.get("state")).toBe(state);
    expect(loc.searchParams.get("nonce")).toBe(nonce);
  });

  async function callback({ state = "s1", cookieState = "s1", nonce = "n1", claims = {}, row } = {}) {
    const idToken = await token({ sub: "google-oauth2|g1", email: "Student@Gmail.example", email_verified: true, nonce, phone_number: undefined, ...claims });
    const { fetchImpl, calls } = auth0Stub({ "/oauth/token": jsonRes(200, { id_token: idToken }) });
    const sql = sqlStub(row || { status: "ok", user_id: "u", session_id: "s", nonce: "n", created: false });
    const req = new Request(`${SITE}/api/auth0/callback?code=abc&state=${state}`, { headers: { cookie: `${A0_OAUTH_COOKIE}=${cookieState}.n1.verifier123` } });
    return { res: await run(req, "callback", { sql, fetchImpl }), sql, calls };
  }

  it("a valid callback signs in with the verified e-mail flag and sets the session cookie", async () => {
    const { res, sql, calls } = await callback();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/accounts/mobile/?signed-in=google");
    expect(calls[0].body).toMatchObject({ grant_type: "authorization_code", code: "abc", code_verifier: "verifier123" });
    expect(sql.mock.calls[0][1].slice(0, 4)).toEqual(["google-oauth2|g1", null, "Student@Gmail.example", true]);
    expect(res.headers.get("set-cookie")).toContain(`${A0_COOKIE}=`);
  });

  it("a state mismatch is refused before any code exchange (CSRF / login fixation)", async () => {
    const { res, calls, sql } = await callback({ state: "attacker" });
    expect(res.headers.get("location")).toBe("/accounts/mobile/?error=google");
    expect(calls).toHaveLength(0);
    expect(sql).not.toHaveBeenCalled();
  });

  it("a nonce mismatch or an unverified-e-mail collision never signs in", async () => {
    expect((await callback({ nonce: "replayed" })).res.headers.get("location")).toBe("/accounts/mobile/?error=google");
    const conflict = await callback({ claims: { email_verified: false }, row: { status: "conflict" } });
    expect(conflict.sql.mock.calls[0][1][3]).toBe(false);
    expect(conflict.res.headers.get("location")).toBe("/accounts/mobile/?error=conflict");
    expect(conflict.res.headers.get("set-cookie")).not.toContain(`${A0_COOKIE}=`);
  });
});

describe("session and logout", () => {
  const cookie = `${A0_COOKIE}=${"a".repeat(43)}`;
  it("session: no cookie → 401; displaced → 409; active → its nonce", async () => {
    expect((await run(post("session", {}), "session", { sql: sqlStub(undefined) })).status).toBe(401);
    expect((await run(post("session", {}, cookie), "session", { sql: vi.fn(async () => []) })).status).toBe(401);
    expect((await run(post("session", {}, cookie), "session", { sql: sqlStub({ user_id: "u", session_id: "s", nonce: null }) })).status).toBe(409);
    const res = await run(post("session", {}, cookie), "session", { sql: sqlStub({ user_id: "u", session_id: "s", nonce: "n" }) });
    expect(await res.json()).toEqual({ nonce: "n" });
  });
  it("logout revokes the session in the database and clears the cookie", async () => {
    const sql = sqlStub({ r: true });
    const res = await run(post("logout", {}, cookie), "logout", { sql });
    expect(sql.mock.calls[0][0]).toContain("app_private.a0_sign_out");
    expect(res.headers.get("set-cookie")).toBe(`${A0_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
  });
});

describe("withAuth0Session (CMS adapters)", () => {
  const cookie = `${A0_COOKIE}=${"b".repeat(43)}`;
  const req = (c) => new Request(`${SITE}/api/catalog`, { headers: c ? { cookie: c } : {} });
  it("off, or no Auth0 cookie: Neon Auth answers exactly as before", async () => {
    const neon = vi.fn(async () => ({ user: { id: "neon" } }));
    const sql = vi.fn();
    const f = withAuth0Session(neon, () => sql);
    expect(await f(req(cookie), { ...env, AUTH0_POC: "" })).toEqual({ user: { id: "neon" } });
    expect(await f(req(), env)).toEqual({ user: { id: "neon" } });
    expect(sql).not.toHaveBeenCalled();
  });
  it("on, with a live Auth0 session: Neon Auth's shape, so cms_actor runs unchanged", async () => {
    const f = withAuth0Session(vi.fn(), () => sqlStub({ user_id: "p1", session_id: "s1" }));
    expect(await f(req(cookie), env)).toEqual({ user: { id: "p1" }, session: { id: "s1", userId: "p1" } });
    expect(await withAuth0Session(vi.fn(), () => vi.fn(async () => []))(req(cookie), env)).toBeNull();
  });
});

describe("Auth0 custom-phone-provider Action → MSG91", () => {
  const secrets = { MSG91_AUTH_KEY: "msg91-key-test-only", MSG91_TEMPLATE_ID: "tmpl-1", MSG91_OTP_VAR: "otp" };
  const api = () => ({ notification: { drop: vi.fn(), retry: vi.fn() } });
  const ev = (n = {}) => ({ secrets, notification: { message_type: "otp_verify", delivery_method: "text", recipient: PHONE, code: "482913", as_text: "Your code is 482913", ...n } });

  it("delivers Auth0's code through the DLT template (Flow API), unchanged", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonRes(200, { type: "success" }));
    const a = api();
    await action.onExecuteCustomPhoneProvider(ev(), a);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://control.msg91.com/api/v5/flow");
    expect(init.headers.authkey).toBe("msg91-key-test-only");
    expect(JSON.parse(init.body)).toEqual({ template_id: "tmpl-1", short_url: "0", recipients: [{ mobiles: "919812345678", otp: "482913" }] });
    expect(a.notification.drop).not.toHaveBeenCalled();
    expect(a.notification.retry).not.toHaveBeenCalled();
  });
  it.each([
    ["non-OTP messages", { message_type: "blocked_account" }],
    ["voice", { delivery_method: "voice" }],
    ["numbers outside India", { recipient: "+14155550100" }],
    ["a missing code", { code: undefined }],
  ])("drops %s without calling MSG91", async (_, n) => {
    const f = vi.spyOn(globalThis, "fetch");
    const a = api();
    await action.onExecuteCustomPhoneProvider(ev(n), a);
    expect(a.notification.drop).toHaveBeenCalledTimes(1);
    expect(f).not.toHaveBeenCalled();
  });
  it("missing secrets → drop; MSG91 5xx/429 → retry; MSG91 refusal → drop; nothing secret in the reasons", async () => {
    let a = api();
    await action.onExecuteCustomPhoneProvider({ ...ev(), secrets: {} }, a);
    expect(a.notification.drop).toHaveBeenCalled();
    for (const [status, body, verb] of [[503, {}, "retry"], [429, {}, "retry"], [200, { type: "error" }, "drop"], [401, {}, "drop"]]) {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonRes(status, body));
      a = api();
      await action.onExecuteCustomPhoneProvider(ev(), a);
      expect(a.notification[verb]).toHaveBeenCalledTimes(1);
      const reason = a.notification[verb].mock.calls[0][0];
      for (const s of [PHONE, "482913", "msg91-key-test-only"]) expect(reason).not.toContain(s);
    }
  });
});
