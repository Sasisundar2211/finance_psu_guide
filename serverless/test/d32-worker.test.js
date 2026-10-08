// D32 rev 4 Worker integration (DECISIONS.md D32, clarification C1; spec tasks/reviews/D32-security-spec-rev4.md
// §4, §5, §8, §1B; rev 1 §5.1 key derivation, §6 enumeration, §8 failure modes). The database functions are
// faked here (their behaviour is proven by db/tests/test_d32_*.py); every HMAC construction is pinned against
// an independent node:crypto implementation.
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleAuthProxy } from "../lib/auth-proxy.js";
import { handleSessionClaim } from "../lib/session-claim.js";
import { neon } from "../lib/neon-http.js";
import {
  D32_COOKIE, D32_HANDOFF_COOKIE, accountKey, deviceCookie, deviceKey, handoffCookie, neonD32, normaliseEmail,
  verifyDeviceCookie, verifyHandoff,
} from "../lib/d32.js";

const SITE = "https://phase9-dev.finance-psu-guide.pages.dev";
const KEY_SECRET = "d32-key-secret-test-only";
const DEVICE_SECRET = "d32-device-secret-test-only";
const env = {
  NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth", ALLOWED_ORIGINS: "",
  D32_KEY_SECRET: KEY_SECRET, D32_DEVICE_SECRET: DEVICE_SECRET,
};
const USER = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "33333333-3333-4333-8333-333333333333";
const SESSION = "22222222-2222-4222-8222-222222222222";
const EMAIL = "asha@example.com";

// ---------------------------------------------------------------- independent reference implementation
const ref = {
  account: (email) => createHmac("sha256", KEY_SECRET).update(`d32:v1:${email}`).digest(),
  device: (acct, deviceId) => createHmac("sha256", KEY_SECRET)
    .update(Buffer.concat([Buffer.from("d32:dev:v1"), acct, Buffer.from(deviceId)])).digest(),
  tdMac: (acct, deviceId, iat, epoch) => createHmac("sha256", DEVICE_SECRET)
    .update(Buffer.concat([Buffer.from("td:v1"), acct, Buffer.from(`${deviceId}.${iat}.${epoch}`)])).digest("base64url"),
};
const hex = (u8) => Buffer.from(u8).toString("hex");
const DEVICE_ID = "AAAAAAAAAAAAAAAAAAAAAA";   // 22 base64url chars = 16 bytes

// ---------------------------------------------------------------- fixtures
function req(path, { method = "POST", origin = SITE, cookie, body, headers = {} } = {}) {
  const h = new Headers({ "content-type": "application/json", ...headers });
  if (origin) h.set("origin", origin);
  if (cookie) h.set("cookie", cookie);
  return new Request(`${SITE}${path}`, { method, headers: h, body });
}
const upstream = (status = 200, body = {}, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: new Headers({ "content-type": "application/json", ...headers }) });

function stubFetch(...responses) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    calls.push({ url: String(url), init });
    const next = responses.length > 1 ? responses.shift() : responses[0];
    return typeof next === "function" ? next(url, init) : next.clone();
  }));
  return calls;
}

function fakeD32(over = {}) {
  return {
    hit: vi.fn(async () => ({ allowed: true, retry_after: 0, device_valid: false })),
    success: vi.fn(async () => 0),
    emailHit: vi.fn(async () => ({ allowed: true, retry_after: 0 })),
    resetIdentity: vi.fn(async () => null),
    afterReset: vi.fn(async () => 1),
    ...over,
  };
}

const signIn = (email = EMAIL, cookie) =>
  req("/api/auth/sign-in/email", { body: JSON.stringify({ email, password: "pw" }), cookie });
const proxy = (request, d32, e = env) => handleAuthProxy(request, e, new URL(request.url).pathname.replace("/api/auth/", "").split("/"), { d32 });
const okSignIn = (user = USER) => upstream(200, { redirect: false, token: "t", user: { id: user, email: EMAIL } },
  { "set-cookie": "__Secure-neon-auth.session_token=abc.sig; Path=/; HttpOnly; Secure; SameSite=None" });
const setCookies = (res) => res.headers.getSetCookie();
const cookieNamed = (res, name) => setCookies(res).find((c) => c.startsWith(`${name}=`));
const cookieValue = (setCookie) => setCookie.split(";")[0].split("=").slice(1).join("=");

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

// =================================================================== keys and cookies (lib/d32.js)
describe("D32 keys (rev 1 §5.1)", () => {
  it("normalises e-mails and rejects malformed ones", () => {
    expect(normaliseEmail("  Asha@Example.COM ")).toBe("asha@example.com");
    for (const bad of [undefined, null, 42, {}, ["a@b.c"], "", "   ", `${"a".repeat(250)}@b.cd`]) {
      expect(normaliseEmail(bad)).toBeNull();
    }
  });

  it("account key = HMAC-SHA256(D32_KEY_SECRET, 'd32:v1:' ‖ norm), 32 bytes", async () => {
    const k = await accountKey(env, EMAIL);
    expect(k).toBeInstanceOf(Uint8Array);
    expect(k.byteLength).toBe(32);
    expect(hex(k)).toBe(ref.account(EMAIL).toString("hex"));
  });

  it("device key = HMAC(D32_KEY_SECRET, 'd32:dev:v1' ‖ account_key ‖ device_id), separate from the account key", async () => {
    const acct = await accountKey(env, EMAIL);
    const dev = await deviceKey(env, acct, DEVICE_ID);
    expect(hex(dev)).toBe(ref.device(ref.account(EMAIL), DEVICE_ID).toString("hex"));
    expect(hex(dev)).not.toBe(hex(acct));
  });
});

describe("trusted-device cookie (§4)", () => {
  const now = Math.floor(Date.now() / 1000);

  it("has the fixed attributes and the v1.<device>.<iat>.<epoch>.<mac> value", async () => {
    const acct = await accountKey(env, EMAIL);
    const c = await deviceCookie(env, acct, { deviceId: DEVICE_ID, issuedAt: now, epoch: 3 });
    expect(c).toBe(`${D32_COOKIE}=v1.${DEVICE_ID}.${now}.3.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, now, 3)}; ` +
      "Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7776000");
    expect(D32_COOKIE).toBe("__Host-psu-td");
  });

  it("verifies only an intact, unexpired cookie for the same account", async () => {
    const acct = await accountKey(env, EMAIL);
    const other = await accountKey(env, "eve@example.com");
    const value = (iat = now, epoch = 0) => `v1.${DEVICE_ID}.${iat}.${epoch}.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, iat, epoch)}`;
    expect(await verifyDeviceCookie(env, value(), acct)).toEqual({ deviceId: DEVICE_ID, issuedAt: now, epoch: 0 });
    const v = value();
    const forged = v.slice(0, -2) + (v.endsWith("AA") ? "BB" : "AA");
    const bad = {
      forged,
      "other account": null,
      "over 90 days": value(now - 7776001),
      "issued in the future": value(now + 3600),
      "wrong version": v.replace(/^v1\./, "v2."),
      "bad device id": `v1.short.${now}.0.${ref.tdMac(ref.account(EMAIL), "short", now, 0)}`,
      "negative epoch": `v1.${DEVICE_ID}.${now}.-1.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, now, -1)}`,
      "missing part": `v1.${DEVICE_ID}.${now}.0`,
      empty: "",
      garbage: "%%%.;;",
    };
    for (const [name, raw] of Object.entries(bad)) {
      const got = name === "other account" ? await verifyDeviceCookie(env, value(), other) : await verifyDeviceCookie(env, raw, acct);
      expect(got, name).toBeNull();
    }
  });

  it("a missing D32_DEVICE_SECRET never validates anything", async () => {
    const acct = await accountKey(env, EMAIL);
    const v = `v1.${DEVICE_ID}.${now}.0.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, now, 0)}`;
    expect(await verifyDeviceCookie({ ...env, D32_DEVICE_SECRET: "" }, v, acct)).toBeNull();
  });
});

// =================================================================== sign-in (§4, §7, D32-2, D32-4)
describe("sign-in through D32", () => {
  it("counts before forwarding with the account key only, then forwards", async () => {
    const calls = stubFetch(upstream(401, { code: "INVALID_EMAIL_OR_PASSWORD" }));
    const d32 = fakeD32();
    const res = await proxy(signIn("  Asha@Example.com "), d32);
    expect(res.status).toBe(401);
    expect(d32.hit).toHaveBeenCalledTimes(1);
    const [acct, dev, epoch] = d32.hit.mock.calls[0];
    expect(hex(acct)).toBe(ref.account(EMAIL).toString("hex"));
    expect([dev, epoch]).toEqual([null, null]);
    expect(calls).toHaveLength(1);
    expect(d32.success).not.toHaveBeenCalled();
    expect(cookieNamed(res, D32_HANDOFF_COOKIE)).toBeUndefined();
  });

  it("denied → 429 TOO_MANY_ATTEMPTS + exact Retry-After, nothing forwarded", async () => {
    const calls = stubFetch(upstream());
    const d32 = fakeD32({ hit: vi.fn(async () => ({ allowed: false, retry_after: 240, device_valid: false })) });
    const res = await proxy(signIn(), d32);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ code: "TOO_MANY_ATTEMPTS" });
    expect(res.headers.get("retry-after")).toBe("240");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(calls).toHaveLength(0);
    expect(d32.success).not.toHaveBeenCalled();
  });

  it("the 429 is identical for known and unknown e-mails (no enumeration)", async () => {
    stubFetch(upstream());
    const deny = () => fakeD32({ hit: vi.fn(async () => ({ allowed: false, retry_after: 60, device_valid: false })) });
    const a = await proxy(signIn("known@example.com"), deny());
    const b = await proxy(signIn("nobody-at-all@example.com"), deny());
    expect([a.status, await a.text(), [...a.headers]]).toEqual([b.status, await b.text(), [...b.headers]]);
  });

  it.each([
    ["a database error", () => { throw new Error("db down"); }],
    ["a timeout", () => { throw new Error("Database request timed out"); }],
    ["PSU32 storage exhausted (A2)", () => { throw Object.assign(new Error("D32_STORAGE_EXHAUSTED"), { code: "PSU32" }); }],
  ])("fails closed with 503 on %s, never forwards and never retries d32_hit", async (_, boom) => {
    const calls = stubFetch(upstream());
    const d32 = fakeD32({ hit: vi.fn(async () => boom()) });
    const res = await proxy(signIn(), d32);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "limiter_unavailable" });
    expect(res.headers.get("retry-after")).toBeNull();
    expect(calls).toHaveLength(0);
    expect(d32.hit).toHaveBeenCalledTimes(1);
  });

  it("fails closed with 503 when a D32 secret or the limiter runner is missing", async () => {
    const calls = stubFetch(upstream());
    for (const [e, d32] of [[{ ...env, D32_KEY_SECRET: "" }, fakeD32()], [{ ...env, D32_DEVICE_SECRET: "" }, fakeD32()], [env, undefined]]) {
      const res = await proxy(signIn(), d32, e);
      expect(res.status).toBe(503);
      if (d32) expect(d32.hit).not.toHaveBeenCalled();
    }
    expect(calls).toHaveLength(0);
  });

  it("a malformed e-mail is not counted and goes to Neon unchanged", async () => {
    const calls = stubFetch(upstream(400, { code: "INVALID_EMAIL" }));
    const d32 = fakeD32();
    for (const body of ["{}", "not json", JSON.stringify({ email: 42, password: "x" }), JSON.stringify({ email: "x".repeat(300) })]) {
      const res = await proxy(req("/api/auth/sign-in/email", { body }), d32);
      expect(res.status).toBe(400);
    }
    expect(d32.hit).not.toHaveBeenCalled();
    expect(calls.map((c) => c.init.body)).toEqual(["{}", "not json", JSON.stringify({ email: 42, password: "x" }),
      JSON.stringify({ email: "x".repeat(300) })]);
  });

  it("the forwarded body is byte-for-byte the original", async () => {
    const calls = stubFetch(upstream(401));
    const body = '{"email":"  Asha@Example.com ","password":"p w","rememberMe":true}';
    await proxy(req("/api/auth/sign-in/email", { body }), fakeD32());
    expect(calls[0].init.body).toBe(body);
  });

  it("2xx → d32_success exactly once (account only), a handoff cookie and NO trusted-device cookie (C1)", async () => {
    stubFetch(okSignIn());
    const d32 = fakeD32({ success: vi.fn(async () => 4) });
    const res = await proxy(signIn(), d32);
    expect(res.status).toBe(200);
    expect(d32.success).toHaveBeenCalledTimes(1);
    expect(hex(d32.success.mock.calls[0][0])).toBe(ref.account(EMAIL).toString("hex"));
    expect(d32.success.mock.calls[0][1]).toBeNull();
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
    const h = cookieNamed(res, D32_HANDOFF_COOKIE);
    expect(h).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=120$/);
    expect(cookieValue(h)).not.toContain(EMAIL);
    expect(cookieValue(h)).not.toContain(USER);
    expect(cookieNamed(res, "__Secure-neon-auth.session_token")).toBeDefined();
  });

  it("2xx without a user id in Neon's answer → no handoff (fail safe)", async () => {
    stubFetch(upstream(200, { redirect: false }));
    const d32 = fakeD32();
    const res = await proxy(signIn(), d32);
    expect(res.status).toBe(200);
    expect(d32.success).toHaveBeenCalledTimes(1);
    expect(cookieNamed(res, D32_HANDOFF_COOKIE)).toBeUndefined();
  });

  it("a d32_success error after 2xx still signs the student in, without a handoff", async () => {
    stubFetch(okSignIn());
    const res = await proxy(signIn(), fakeD32({ success: vi.fn(async () => { throw new Error("db"); }) }));
    expect(res.status).toBe(200);
    expect(cookieNamed(res, D32_HANDOFF_COOKIE)).toBeUndefined();
  });

  it("a valid trusted-device cookie passes the device key and its epoch; success clears that device only when valid", async () => {
    const now = Math.floor(Date.now() / 1000);
    const cookie = `${D32_COOKIE}=v1.${DEVICE_ID}.${now}.2.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, now, 2)}`;
    for (const valid of [true, false]) {
      const calls = stubFetch(okSignIn());
      const d32 = fakeD32({ hit: vi.fn(async () => ({ allowed: true, retry_after: 0, device_valid: valid })) });
      await proxy(signIn(EMAIL, `${cookie}; __Secure-neon-auth.session_token=x`), d32);
      const [, dev, epoch] = d32.hit.mock.calls[0];
      expect(hex(dev)).toBe(ref.device(ref.account(EMAIL), DEVICE_ID).toString("hex"));
      expect(epoch).toBe(2);
      const passed = d32.success.mock.calls[0][1];
      expect(passed === null ? null : hex(passed)).toBe(valid ? hex(dev) : null);
      expect(calls[0].init.headers.get("cookie")).toBe("__Secure-neon-auth.session_token=x"); // never forwarded
    }
  });

  it.each([
    ["forged", (v) => v.slice(0, -3) + "xyz"],
    ["another account's", () => {
      const now = Math.floor(Date.now() / 1000);
      return `v1.${DEVICE_ID}.${now}.0.${ref.tdMac(ref.account("eve@example.com"), DEVICE_ID, now, 0)}`;
    }],
    ["expired", () => {
      const iat = Math.floor(Date.now() / 1000) - 7776001;
      return `v1.${DEVICE_ID}.${iat}.0.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, iat, 0)}`;
    }],
    ["malformed", () => "v1.x"],
  ])("an %s cookie is ignored: shared bucket, never an error", async (_, mk) => {
    stubFetch(upstream(401));
    const now = Math.floor(Date.now() / 1000);
    const good = `v1.${DEVICE_ID}.${now}.0.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, now, 0)}`;
    const d32 = fakeD32();
    const res = await proxy(signIn(EMAIL, `${D32_COOKIE}=${mk(good)}`), d32);
    expect(res.status).toBe(401);
    expect(d32.hit.mock.calls[0].slice(1)).toEqual([null, null]);
  });

  it("the handoff cookie is never treated as a trusted-device cookie", async () => {
    stubFetch(okSignIn());
    const first = await proxy(signIn(), fakeD32());
    const h = cookieValue(cookieNamed(first, D32_HANDOFF_COOKIE));
    stubFetch(upstream(401));
    const d32 = fakeD32();
    await proxy(signIn(EMAIL, `${D32_COOKIE}=${h}; ${D32_HANDOFF_COOKIE}=${h}`), d32);
    expect(d32.hit.mock.calls[0].slice(1)).toEqual([null, null]);
  });

  it("Google sign-in is never counted and never gets a handoff", async () => {
    stubFetch(upstream(200, { url: "https://accounts.google.com/o/oauth2/v2/auth", redirect: true }));
    const d32 = fakeD32();
    const res = await proxy(req("/api/auth/sign-in/social", { body: JSON.stringify({ provider: "google" }) }), d32);
    expect(res.status).toBe(200);
    for (const fn of Object.values(d32)) expect(fn).not.toHaveBeenCalled();
    expect(cookieNamed(res, D32_HANDOFF_COOKIE)).toBeUndefined();
  });

  it("logs only the action, the verdict and the wait — never the e-mail or a key", async () => {
    stubFetch(upstream());
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await proxy(signIn(), fakeD32({ hit: vi.fn(async () => ({ allowed: false, retry_after: 60, device_valid: false })) }));
    const text = log.mock.calls.flat().join(" ");
    log.mockRestore();
    expect(text).toContain("d32");
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain(ref.account(EMAIL).toString("hex"));
    expect(text).not.toContain(KEY_SECRET);
  });
});

// =================================================================== e-mail actions (§6.5, A3)
describe("e-mail actions through D32", () => {
  it.each([
    ["sign-up/email", "signup"],
    ["send-verification-email", "verification"],
    ["request-password-reset", "reset"],
  ])("%s → d32_email_hit(recipient key, %s) before forwarding", async (path, kind) => {
    const calls = stubFetch(upstream(200, { status: true }));
    const d32 = fakeD32();
    const res = await proxy(req(`/api/auth/${path}`, { body: JSON.stringify({ email: " Asha@example.com", name: "A", password: "pw12345678" }) }), d32);
    expect(res.status).toBe(200);
    expect(d32.emailHit).toHaveBeenCalledTimes(1);
    expect(hex(d32.emailHit.mock.calls[0][0])).toBe(ref.account(EMAIL).toString("hex"));
    expect(d32.emailHit.mock.calls[0][1]).toBe(kind);
    expect(d32.hit).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("A3: the e-mail Retry-After is the exact wait, unclamped beyond 3600", async () => {
    const calls = stubFetch(upstream());
    for (const wait of [1800, 7200, 79200]) {
      const d32 = fakeD32({ emailHit: vi.fn(async () => ({ allowed: false, retry_after: wait })) });
      const res = await proxy(req("/api/auth/request-password-reset", { body: JSON.stringify({ email: EMAIL }) }), d32);
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({ code: "TOO_MANY_ATTEMPTS" });
      expect(res.headers.get("retry-after")).toBe(String(wait));
    }
    expect(calls).toHaveLength(0);
  });

  it("fails closed with 503: no e-mail is sent when the limiter is down", async () => {
    const calls = stubFetch(upstream());
    const res = await proxy(req("/api/auth/sign-up/email", { body: JSON.stringify({ email: EMAIL }) }),
      fakeD32({ emailHit: vi.fn(async () => { throw new Error("db"); }) }));
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("relayed Neon Retry-After headers keep the 0..3600 validation", async () => {
    stubFetch(upstream(429, {}, { "x-retry-after": "99999" }));
    const res = await proxy(req("/api/auth/request-password-reset", { body: JSON.stringify({ email: EMAIL }) }), fakeD32());
    expect(res.status).toBe(429);
    expect(res.headers.get("x-retry-after")).toBeNull();
  });
});

// =================================================================== verified reset (§5, T-9)
describe("password reset recovery", () => {
  const reset = (token = "tok123", email) =>
    req("/api/auth/reset-password", { body: JSON.stringify({ token, newPassword: "new-password-1", ...(email ? { email } : {}) }) });

  it("identity before forwarding; after a 2xx, d32_after_reset for the SERVER-derived account", async () => {
    const calls = stubFetch(upstream(200, { status: true }));
    const order = [];
    const d32 = fakeD32({
      resetIdentity: vi.fn(async () => { order.push("identity"); return EMAIL; }),
      afterReset: vi.fn(async () => { order.push("after"); return 1; }),
    });
    const original = JSON.stringify({ token: "tok123", newPassword: "new-password-1" });
    const res = await proxy(req("/api/auth/reset-password", { body: original }), d32);
    expect(res.status).toBe(200);
    expect(d32.resetIdentity).toHaveBeenCalledWith("tok123");
    expect(hex(d32.afterReset.mock.calls[0][0])).toBe(ref.account(EMAIL).toString("hex"));
    expect(order).toEqual(["identity", "after"]);
    expect(calls[0].init.body).toBe(original);
  });

  it("an attacker's own token plus a victim's e-mail never clears the victim", async () => {
    stubFetch(upstream(200, { status: true }));
    const d32 = fakeD32({ resetIdentity: vi.fn(async () => "attacker@example.com") });
    await proxy(reset("attacker-token", "victim@example.com"), d32);
    expect(hex(d32.afterReset.mock.calls[0][0])).toBe(ref.account("attacker@example.com").toString("hex"));
  });

  it("no clearing on a non-2xx reset, an unknown token, or an identity error (fails safe, still forwarded)", async () => {
    for (const [status, identity] of [[400, async () => EMAIL], [200, async () => null], [200, async () => { throw new Error("db"); }]]) {
      const calls = stubFetch(upstream(status, {}));
      const d32 = fakeD32({ resetIdentity: vi.fn(identity) });
      const res = await proxy(reset(), d32);
      expect(res.status).toBe(status);
      expect(calls).toHaveLength(1);
      expect(d32.afterReset).not.toHaveBeenCalled();
    }
  });

  it("a missing or oversized token is forwarded without an identity lookup", async () => {
    stubFetch(upstream(400, {}));
    const d32 = fakeD32();
    await proxy(req("/api/auth/reset-password", { body: JSON.stringify({ newPassword: "x" }) }), d32);
    await proxy(reset("t".repeat(513)), d32);
    expect(d32.resetIdentity).not.toHaveBeenCalled();
  });

  it("an after-reset error never fails the student's reset", async () => {
    stubFetch(upstream(200, { status: true }));
    const res = await proxy(reset(), fakeD32({ resetIdentity: vi.fn(async () => EMAIL), afterReset: vi.fn(async () => { throw new Error("db"); }) }));
    expect(res.status).toBe(200);
  });
});

// =================================================================== claim issues the cookie (C1)
describe("trusted-device issuance at claim (clarification C1)", () => {
  const session = (email = EMAIL, user = USER) => ({ session: { id: SESSION, userId: user }, user: { id: user, name: "Asha", email } });
  const claimReq = (cookie) => req("/api/session/claim", { body: "{}", cookie: `__Secure-neon-auth.session_token=t${cookie ? `; ${cookie}` : ""}` });
  const claimOk = vi.fn(async () => ({ status: "ok", nonce: "n-1" }));
  const claim = (cookie, { status = "ok", sess = session(), d32 } = {}) => {
    stubFetch(upstream(200, sess), upstream(200, { status: true }));
    return handleSessionClaim(claimReq(cookie), env, { runClaim: vi.fn(async () => ({ status, nonce: "n-1" })), waitUntil: () => {}, d32 });
  };

  async function handoffFrom({ epoch = 5, deviceValid = false, deviceCookieValue, user = USER } = {}) {
    stubFetch(okSignIn(user));
    const d32 = fakeD32({ success: vi.fn(async () => epoch),
      hit: vi.fn(async () => ({ allowed: true, retry_after: 0, device_valid: deviceValid })) });
    const res = await proxy(signIn(EMAIL, deviceCookieValue ? `${D32_COOKIE}=${deviceCookieValue}` : undefined), d32);
    return { handoff: cookieValue(cookieNamed(res, D32_HANDOFF_COOKIE)), d32 };
  }

  it("sign-in 2xx + claim success → __Host-psu-td with the ORIGINAL d32_success epoch; handoff expired", async () => {
    const { handoff } = await handoffFrom({ epoch: 5 });
    const res = await claim(`${D32_HANDOFF_COOKIE}=${handoff}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", nonce: "n-1" });
    const td = cookieNamed(res, D32_COOKIE);
    expect(td).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=7776000$/);
    const parsed = await verifyDeviceCookie(env, cookieValue(td), await accountKey(env, EMAIL));
    expect(parsed.epoch).toBe(5);
    expect(cookieNamed(res, D32_HANDOFF_COOKIE)).toMatch(/^__Host-psu-tdh=; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=0$/);
  });

  it("a valid-device sign-in rotates the SAME device's cookie", async () => {
    const old = Math.floor(Date.now() / 1000) - 86400;
    const tdOld = `v1.${DEVICE_ID}.${old}.2.${ref.tdMac(ref.account(EMAIL), DEVICE_ID, old, 2)}`;
    const { handoff } = await handoffFrom({ epoch: 2, deviceValid: true, deviceCookieValue: tdOld });
    const res = await claim(`${D32_COOKIE}=${tdOld}; ${D32_HANDOFF_COOKIE}=${handoff}`);
    const parsed = await verifyDeviceCookie(env, cookieValue(cookieNamed(res, D32_COOKIE)), await accountKey(env, EMAIL));
    expect(parsed.deviceId).toBe(DEVICE_ID);
    expect(parsed.epoch).toBe(2);
    expect(parsed.issuedAt).toBeGreaterThan(old);
  });

  it("a new device (no valid cookie at sign-in) gets a fresh random device id", async () => {
    const a = await handoffFrom();
    const b = await handoffFrom();
    const ra = await claim(`${D32_HANDOFF_COOKIE}=${a.handoff}`);
    const rb = await claim(`${D32_HANDOFF_COOKIE}=${b.handoff}`);
    const acct = await accountKey(env, EMAIL);
    const da = (await verifyDeviceCookie(env, cookieValue(cookieNamed(ra, D32_COOKIE)), acct)).deviceId;
    const db = (await verifyDeviceCookie(env, cookieValue(cookieNamed(rb, D32_COOKIE)), acct)).deviceId;
    expect(da).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(da).not.toBe(db);
  });

  it.each([["409 session_conflict", "session_conflict"], ["403 unverified", "unverified"], ["401", "nope"]])(
    "claim failure (%s) → no trusted-device cookie, handoff discarded", async (_, status) => {
      const { handoff } = await handoffFrom();
      const res = await claim(`${D32_HANDOFF_COOKIE}=${handoff}`, { status });
      expect(res.status).not.toBe(200);
      expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
      expect(cookieNamed(res, D32_HANDOFF_COOKIE)).toMatch(/Max-Age=0$/);
    });

  it("claim database failure (503) → no trusted-device cookie", async () => {
    const { handoff } = await handoffFrom();
    stubFetch(upstream(200, session()));
    const res = await handleSessionClaim(claimReq(`${D32_HANDOFF_COOKIE}=${handoff}`), env,
      { runClaim: async () => { throw new Error("db"); }, waitUntil: () => {} });
    expect(res.status).toBe(503);
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
  });

  it("no handoff → the claim succeeds normally without a trusted-device cookie", async () => {
    const res = await claim();
    expect(res.status).toBe(200);
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
  });

  it("an expired handoff (> 120 s) → no trusted-device cookie", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-04T10:00:00Z"));
    const { handoff } = await handoffFrom();
    vi.setSystemTime(new Date("2026-10-04T10:02:01Z"));
    const res = await claim(`${D32_HANDOFF_COOKIE}=${handoff}`);
    expect(res.status).toBe(200);
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
  });

  it("a replayed handoff (its cookie already present) → no second issuance", async () => {
    const { handoff } = await handoffFrom();
    const first = await claim(`${D32_HANDOFF_COOKIE}=${handoff}`);
    const td = cookieValue(cookieNamed(first, D32_COOKIE));
    const again = await claim(`${D32_COOKIE}=${td}; ${D32_HANDOFF_COOKIE}=${handoff}`);
    expect(again.status).toBe(200);
    expect(cookieNamed(again, D32_COOKIE)).toBeUndefined();
  });

  it("account mismatch (another account's session) → refused", async () => {
    const { handoff } = await handoffFrom();
    const res = await claim(`${D32_HANDOFF_COOKIE}=${handoff}`, { sess: session("eve@example.com") });
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
  });

  it("user mismatch (same e-mail, different Neon user) → refused", async () => {
    const { handoff } = await handoffFrom({ user: USER });
    const res = await claim(`${D32_HANDOFF_COOKIE}=${handoff}`, { sess: session(EMAIL, OTHER_USER) });
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
  });

  it("device mismatch (valid-device handoff, a different device cookie at claim) → refused", async () => {
    const now = Math.floor(Date.now() / 1000) - 60;
    const mk = (dev) => `v1.${dev}.${now}.0.${ref.tdMac(ref.account(EMAIL), dev, now, 0)}`;
    const { handoff } = await handoffFrom({ epoch: 0, deviceValid: true, deviceCookieValue: mk(DEVICE_ID) });
    const res = await claim(`${D32_COOKIE}=${mk("BBBBBBBBBBBBBBBBBBBBBB")}; ${D32_HANDOFF_COOKIE}=${handoff}`);
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
    const none = await claim(`${D32_HANDOFF_COOKIE}=${handoff}`);
    expect(cookieNamed(none, D32_COOKIE)).toBeUndefined();
  });

  it("a tampered handoff → refused", async () => {
    const { handoff } = await handoffFrom({ epoch: 5 });
    const parts = handoff.split(".");
    parts[3] = "9";   // epoch
    const res = await claim(`${D32_HANDOFF_COOKIE}=${parts.join(".")}`);
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
  });

  it("the claim calls no D32 function (no second cleanup)", async () => {
    const { handoff, d32: signInD32 } = await handoffFrom();
    expect(signInD32.success).toHaveBeenCalledTimes(1);
    const spy = fakeD32();
    await claim(`${D32_HANDOFF_COOKIE}=${handoff}`, { d32: spy });
    for (const fn of Object.values(spy)) expect(fn).not.toHaveBeenCalled();
    expect(signInD32.success).toHaveBeenCalledTimes(1);
  });

  it("without D32 secrets the claim behaves exactly as before (no cookies)", async () => {
    const { handoff } = await handoffFrom();
    stubFetch(upstream(200, session()), upstream(200, { status: true }));
    const res = await handleSessionClaim(claimReq(`${D32_HANDOFF_COOKIE}=${handoff}`), { ...env, D32_DEVICE_SECRET: "" },
      { runClaim: claimOk, waitUntil: () => {} });
    expect(res.status).toBe(200);
    expect(cookieNamed(res, D32_COOKIE)).toBeUndefined();
  });

  it("verifyHandoff binds account, user and expiry", async () => {
    const acct = await accountKey(env, EMAIL);
    const now = Math.floor(Date.now() / 1000);
    const c = await handoffCookie(env, acct, USER, { deviceId: DEVICE_ID, issuedAt: now, epoch: 1, deviceValid: false });
    const v = cookieValue(c);
    expect(await verifyHandoff(env, v, acct, USER)).toEqual({ deviceId: DEVICE_ID, issuedAt: now, epoch: 1, deviceValid: false });
    expect(await verifyHandoff(env, v, acct, OTHER_USER)).toBeNull();
    expect(await verifyHandoff(env, v, await accountKey(env, "eve@example.com"), USER)).toBeNull();
    expect(await verifyDeviceCookie(env, v, acct)).toBeNull();
  });
});

// =================================================================== production runner
describe("neonD32 runner (psu_worker over Neon HTTP)", () => {
  function fakeNeon(rows) {
    const queries = [];
    const neon = vi.fn((url, opts) => ({
      query: vi.fn(async (text, params) => { queries.push({ text, params, opts }); return rows; }),
    }));
    return { neon, queries };
  }

  it("calls the five granted functions with hex bytea parameters and a short timeout", async () => {
    const acct = await accountKey(env, EMAIL);
    const dev = await deviceKey(env, acct, DEVICE_ID);
    const { neon, queries } = fakeNeon([{ allowed: true, retry_after: 0, device_valid: false, epoch: 0 }]);
    const r = neonD32({ NEON_WORKER_DATABASE_URL: "postgresql://psu_worker:x@ep-a.neon.tech/neondb" }, neon);
    await r.hit(acct, dev, 3);
    await r.success(acct, null);
    await r.emailHit(acct, "reset");
    await r.resetIdentity("tok");
    await r.afterReset(acct);
    expect(queries.map((q) => q.text.match(/app_private\.(d32_\w+)/)[1])).toEqual(
      ["d32_hit", "d32_success", "d32_email_hit", "d32_reset_identity", "d32_after_reset"]);
    expect(queries[0].params).toEqual([`\\x${hex(acct)}`, `\\x${hex(dev)}`, 3]);
    expect(queries[1].params).toEqual([`\\x${hex(acct)}`, null]);
    expect(queries.every((q) => q.opts.timeoutMs === 5000)).toBe(true);
    expect(queries.map((q) => q.text).join(" ")).not.toMatch(/d32_email_budget|d32_admit|d32_prune|d32_overflow/);
  });

  // RC6.1: end to end through the real runner + Neon HTTP client + proxy, in real time (AbortSignal.timeout is not
  // driven by fake timers). The database answers after `ms`; Neon Auth answers at once.
  function slowDatabase(ms) {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn((url, init) => {
      calls.push(String(url));
      if (!String(url).endsWith("/sql")) return Promise.resolve(upstream(200, { token: null, user: { id: USER, email: EMAIL } }));
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve(new Response(JSON.stringify({
          fields: [{ name: "allowed", dataTypeID: 16 }, { name: "retry_after", dataTypeID: 23 }], rows: [["t", "0"]],
        }), { status: 200 })), ms);
        init.signal.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("aborted", "AbortError")); });
      });
    }));
    return calls;
  }
  const workerEnv = { ...env, NEON_WORKER_DATABASE_URL: "postgresql://psu_worker:x@ep-a.neon.tech/neondb" };
  const signUp = () => req("/api/auth/sign-up/email", { body: JSON.stringify({ email: EMAIL, name: "A", password: "pw12345678" }) });

  it("a cold-start limiter answer after 3 s still lets the sign-up proceed (one count, then forwarded)", async () => {
    const calls = slowDatabase(3000);
    const res = await proxy(signUp(), neonD32(workerEnv, neon), workerEnv);
    expect(res.status).toBe(200);
    expect(calls.filter((u) => u.endsWith("/sql"))).toHaveLength(1);
    expect(calls.filter((u) => u.startsWith(env.NEON_AUTH_BASE_URL))).toEqual([`${env.NEON_AUTH_BASE_URL}/sign-up/email`]);
  }, 15_000);

  it("a limiter answer slower than 5 s still fails closed: 503 limiter_unavailable, nothing forwarded", async () => {
    const calls = slowDatabase(5600);
    const started = Date.now();
    const res = await proxy(signUp(), neonD32(workerEnv, neon), workerEnv);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "limiter_unavailable" });
    expect(Date.now() - started).toBeLessThan(5500);
    expect(calls.some((u) => u.startsWith(env.NEON_AUTH_BASE_URL))).toBe(false);
  }, 15_000);

  it("a missing worker database secret throws (→ the caller's 503)", async () => {
    const r = neonD32({}, vi.fn());
    await expect(r.hit(new Uint8Array(32), null, null)).rejects.toThrow(/NEON_WORKER_DATABASE_URL/);
  });
});
