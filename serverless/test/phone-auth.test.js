// D35 phone auth: proxy routes (per-number SMS limits before forwarding) and the MSG91 adapter.
// Neon Auth creates and verifies every code; nothing here generates, stores or checks an OTP.
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleAuthProxy } from "../lib/auth-proxy.js";
import { createSms, phoneAllowed, smsLimits } from "../lib/sms.js";

const SITE = "https://phase9-dev.finance-psu-guide.pages.dev";
const KEY_SECRET = "d32-key-secret-test-only";
const env = { NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth", ALLOWED_ORIGINS: "",
  D32_KEY_SECRET: KEY_SECRET, D32_DEVICE_SECRET: "d32-device-secret-test-only" };
const PHONE = "+919812345678";
const phoneKey = (p) => createHmac("sha256", KEY_SECRET).update(`d32:sms:v1:${p}`).digest("hex");
const IP = "203.0.113.7";
const ipKey = (ip) => createHmac("sha256", KEY_SECRET).update(`d32:sms-ip:v1:${ip}`).digest("hex");
const hex = (u8) => Buffer.from(u8).toString("hex");

const req = (path, body, ip = IP) => new Request(`${SITE}/api/auth/${path}`, { method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", origin: SITE, ...(ip ? { "cf-connecting-ip": ip } : {}) } });
const upstream = (status = 200, body = { status: true }) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function stubFetch(res = upstream()) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => { calls.push({ url: String(url), init }); return res.clone(); }));
  return calls;
}
const d32 = (over = {}) => ({ smsHit: vi.fn(async () => ({ allowed: true, retry_after: 0 })), ...over });
const proxy = (path, body, dd, e = env, ip = IP) => handleAuthProxy(req(path, body, ip), e, path.split("/"), { d32: dd });

afterEach(() => vi.unstubAllGlobals());

describe("phone-number/send-otp through the per-number limiter (D35-4)", () => {
  it("counts the number (HMAC key only) with the client defaults 60 s / 5 / 10, then forwards unchanged", async () => {
    const calls = stubFetch();
    const dd = d32();
    const body = { phoneNumber: PHONE };
    const res = await proxy("phone-number/send-otp", body, dd);
    expect(res.status).toBe(200);
    expect(dd.smsHit).toHaveBeenCalledTimes(2);
    const [k, resend, hour, day] = dd.smsHit.mock.calls[1];
    expect(hex(k)).toBe(phoneKey(PHONE));
    expect([resend, hour, day]).toEqual([60, 5, 10]);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.body).toBe(JSON.stringify(body));
  });

  it("limits are configurable through Pages vars", async () => {
    stubFetch();
    const dd = d32();
    await proxy("phone-number/send-otp", { phoneNumber: PHONE }, dd, { ...env, SMS_RESEND_SECONDS: "90", SMS_MAX_PER_HOUR: "3", SMS_MAX_PER_DAY: "6" });
    expect(dd.smsHit.mock.calls[1].slice(1)).toEqual([90, 3, 6]);
  });

  it("denied → 429 TOO_MANY_ATTEMPTS with the exact Retry-After, nothing forwarded", async () => {
    const calls = stubFetch();
    const res = await proxy("phone-number/send-otp", { phoneNumber: PHONE }, d32({ smsHit: vi.fn(async () => ({ allowed: false, retry_after: 50390 })) }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ code: "TOO_MANY_ATTEMPTS" });
    expect(res.headers.get("retry-after")).toBe("50390");
    expect(calls).toHaveLength(0);
  });

  it("limiter error, PSU32, missing runner or missing secret → 503, nothing forwarded", async () => {
    const calls = stubFetch();
    const boom = d32({ smsHit: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "PSU32" }); }) });
    expect((await proxy("phone-number/send-otp", { phoneNumber: PHONE }, boom)).status).toBe(503);
    expect((await proxy("phone-number/send-otp", { phoneNumber: PHONE }, undefined)).status).toBe(503);
    expect((await proxy("phone-number/send-otp", { phoneNumber: PHONE }, d32(), { ...env, D32_KEY_SECRET: "" })).status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it.each([["9812345678"], ["+91 98123 45678"], ["+15551234567"], ["+9198123"], [42], [null]])(
    "%j is refused locally (not counted, not forwarded): E.164 and the allowed country only", async (n) => {
      const calls = stubFetch();
      const dd = d32();
      const res = await proxy("phone-number/send-otp", { phoneNumber: n }, dd);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ code: "INVALID_PHONE_NUMBER" });
      expect(dd.smsHit).not.toHaveBeenCalled();
      expect(calls).toHaveLength(0);
    });

  it("phone-number/verify is forwarded unchanged (Neon checks the code; 3 wrong codes invalidate it)", async () => {
    const calls = stubFetch();
    const dd = d32();
    const body = { phoneNumber: PHONE, code: "123456", updatePhoneNumber: true };
    const res = await proxy("phone-number/verify", body, dd);
    expect(res.status).toBe(200);
    expect(calls[0].url).toBe(`${env.NEON_AUTH_BASE_URL}/phone-number/verify`);
    expect(calls[0].init.body).toBe(JSON.stringify(body));
    expect(dd.smsHit).not.toHaveBeenCalled();
  });

  it("only these two phone endpoints exist on the proxy", async () => {
    stubFetch();
    for (const p of ["phone-number/request-password-reset", "phone-number/reset-password", "phone-number/send-otp-anything"]) {
      expect((await proxy(p, { phoneNumber: PHONE }, d32())).status).toBe(404);
    }
  });
});

describe("SMS settings", () => {
  it("defaults 60/5/10; invalid values fall back to the defaults, never to looser ones", () => {
    expect(smsLimits({})).toEqual({ resend: 60, perHour: 5, perDay: 10 });
    expect(smsLimits({ SMS_RESEND_SECONDS: "abc", SMS_MAX_PER_HOUR: "0", SMS_MAX_PER_DAY: "999" })).toEqual({ resend: 60, perHour: 5, perDay: 10 });
  });
  it("only +91 mobile numbers by default (DLT; no international SMS pumping); configurable", () => {
    expect(phoneAllowed(PHONE, {})).toBe(true);
    expect(phoneAllowed("+15551234567", {})).toBe(false);
    expect(phoneAllowed("+15551234567", { SMS_ALLOWED_COUNTRY_CODES: "91,1" })).toBe(true);
    expect(phoneAllowed("+91981234567", {})).toBe(false);
  });
});

describe("MSG91 adapter (behind the provider interface)", () => {
  const m = { SMS_PROVIDER: "msg91", MSG91_AUTH_KEY: "auth-key-test-only", MSG91_TEMPLATE_ID: "tmpl-123", MSG91_OTP_VAR: "OTP" };

  it("no provider / incomplete configuration → null (the webhook then fails closed with 503)", () => {
    expect(createSms({})).toBeNull();
    expect(createSms({ SMS_PROVIDER: "msg91" })).toBeNull();
    expect(createSms({ ...m, MSG91_TEMPLATE_ID: "" })).toBeNull();
    expect(createSms({ SMS_PROVIDER: "other" })).toBeNull();
  });

  it("sends through the MSG91 Flow API with the DLT-registered template; key only in the header", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ type: "success" })); }));
    await createSms(m).send({ to: PHONE, code: "123456" });
    expect(calls[0].url).toBe("https://control.msg91.com/api/v5/flow");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.authkey).toBe("auth-key-test-only");
    expect(JSON.parse(calls[0].init.body)).toEqual({ template_id: "tmpl-123", short_url: "0", recipients: [{ mobiles: "919812345678", OTP: "123456" }] });
    expect(calls[0].init.body).not.toContain("auth-key");
  });

  it("a provider error or non-success reply throws (never reported as sent)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ type: "error", message: "x" }))));
    await expect(createSms(m).send({ to: PHONE, code: "123456" })).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 502 })));
    await expect(createSms(m).send({ to: PHONE, code: "123456" })).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network"); }));
    await expect(createSms(m).send({ to: PHONE, code: "123456" })).rejects.toThrow();
  });

  it("refuses a number outside the allowed countries before calling MSG91", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    await expect(createSms(m).send({ to: "+15551234567", code: "123456" })).rejects.toThrow(/country/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("phone-number/send-otp per-client-IP limiter (abuse control, before the per-number one)", () => {
  it("counts the client IP first (own key namespace, 20/h, 50/day), then the number", async () => {
    stubFetch();
    const dd = d32();
    expect((await proxy("phone-number/send-otp", { phoneNumber: PHONE }, dd)).status).toBe(200);
    const [k, resend, hour, day] = dd.smsHit.mock.calls[0];
    expect(hex(k)).toBe(ipKey(IP));
    expect(hex(k)).not.toBe(phoneKey(PHONE));
    expect([resend, hour, day]).toEqual([1, 20, 50]);
    expect(hex(dd.smsHit.mock.calls[1][0])).toBe(phoneKey(PHONE));
  });

  it("different numbers from one IP share the IP counter", async () => {
    stubFetch();
    const dd = d32();
    await proxy("phone-number/send-otp", { phoneNumber: "+919812345678" }, dd);
    await proxy("phone-number/send-otp", { phoneNumber: "+919898989898" }, dd);
    expect(hex(dd.smsHit.mock.calls[0][0])).toBe(hex(dd.smsHit.mock.calls[2][0]));
    expect(hex(dd.smsHit.mock.calls[1][0])).not.toBe(hex(dd.smsHit.mock.calls[3][0]));
  });

  it("IP refused → 429 with its Retry-After; the number is not counted and nothing is forwarded", async () => {
    const calls = stubFetch();
    const dd = d32({ smsHit: vi.fn(async () => ({ allowed: false, retry_after: 1200 })) });
    const res = await proxy("phone-number/send-otp", { phoneNumber: PHONE }, dd);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("1200");
    expect(dd.smsHit).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
  });

  it("number refused after the IP admitted → 429, nothing forwarded", async () => {
    const calls = stubFetch();
    const smsHit = vi.fn().mockResolvedValueOnce({ allowed: true, retry_after: 0 }).mockResolvedValueOnce({ allowed: false, retry_after: 45 });
    const res = await proxy("phone-number/send-otp", { phoneNumber: PHONE }, d32({ smsHit }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("45");
    expect(calls).toHaveLength(0);
  });

  it("no CF-Connecting-IP → 503 fail closed, nothing counted or forwarded", async () => {
    const calls = stubFetch();
    const dd = d32();
    expect((await proxy("phone-number/send-otp", { phoneNumber: PHONE }, dd, env, null)).status).toBe(503);
    expect(dd.smsHit).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });
});
