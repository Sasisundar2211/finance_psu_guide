// D35: Neon Auth `send.otp` webhook → SMS. Signatures are real Ed25519 detached JWS built exactly as Neon
// documents them (docs/auth/guides/webhooks): signingInput = header + "." + b64url(timestamp + "." + b64url(body)).
import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleNeonWebhook } from "../lib/neon-webhook.js";

const env = { NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth" };
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const KID = "01dec52b-4666-40f7-87ed-6423552eecaf";
const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: KID }] };
const b64url = (s) => Buffer.from(s).toString("base64url");

function signed(body, { ts = Date.now(), kid = KID, key = privateKey, tamper } = {}) {
  const raw = JSON.stringify(body);
  const header = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWS", kid }));
  const input = `${header}.${b64url(`${ts}.${b64url(raw)}`)}`;
  const sig = sign(null, Buffer.from(input), key).toString("base64url");
  return new Request("https://site.test/api/auth-webhooks/neon", {
    method: "POST",
    body: tamper ? raw.replace("123456", "654321") : raw,
    headers: { "content-type": "application/json", "x-neon-signature": `${header}..${sig}`,
      "x-neon-signature-kid": kid, "x-neon-timestamp": String(ts), "x-neon-event-type": String(body?.event_type),
      "x-neon-event-id": String(body?.event_id) },
  });
}

const otp = (over = {}, user = { id: "a1b2c3d4-e5f6-4890-abcd-ef1234567890", email: "s@example.com", phone_number: "+919812345678", phone_number_verified: true }) => ({
  event_id: "550e8400-e29b-41d4-a716-446655440000", event_type: "send.otp", timestamp: new Date().toISOString(),
  context: { endpoint_id: "ep-x" }, user,
  event_data: { otp_code: "123456", otp_type: "sign-in", delivery_preference: "sms", expires_at: new Date(Date.now() + 300e3).toISOString(), ...over },
});

function deps(over = {}) {
  return {
    fetchJwks: vi.fn(async () => jwks),
    sms: { send: vi.fn(async () => ({ ok: true })) },
    log: vi.fn(),
    ...over,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("Neon webhook signature (D35-3)", () => {
  it("accepts a valid signature and sends the SMS to the linked number", async () => {
    const d = deps();
    const res = await handleNeonWebhook(signed(otp()), env, d);
    expect(res.status).toBe(200);
    expect(d.sms.send).toHaveBeenCalledWith({ to: "+919812345678", code: "123456" });
  });

  it.each([
    ["tampered body", { tamper: true }],
    ["another key", { key: generateKeyPairSync("ed25519").privateKey }],
    ["unknown kid", { kid: "unknown-kid" }],
    ["stale timestamp (> 5 min)", { ts: Date.now() - 5 * 60e3 - 1000 }],
    ["timestamp from the future (> 5 min)", { ts: Date.now() + 5 * 60e3 + 1000 }],
  ])("%s → 401, nothing sent", async (_, opts) => {
    const d = deps();
    const res = await handleNeonWebhook(signed(otp(), opts), env, d);
    expect(res.status).toBe(401);
    expect(d.sms.send).not.toHaveBeenCalled();
  });

  it("missing or malformed signature headers → 401", async () => {
    const d = deps();
    for (const strip of ["x-neon-signature", "x-neon-signature-kid", "x-neon-timestamp"]) {
      const r = signed(otp());
      const h = new Headers(r.headers);
      h.delete(strip);
      const res = await handleNeonWebhook(new Request(r.url, { method: "POST", body: await r.text(), headers: h }), env, d);
      expect(res.status, strip).toBe(401);
    }
    const r = signed(otp());
    const h = new Headers(r.headers);
    h.set("x-neon-signature", "not-a-detached-jws");
    expect((await handleNeonWebhook(new Request(r.url, { method: "POST", body: await r.text(), headers: h }), env, d)).status).toBe(401);
    expect(d.sms.send).not.toHaveBeenCalled();
  });

  it("refuses non-POST and fails closed when the JWKS cannot be fetched", async () => {
    expect((await handleNeonWebhook(new Request("https://site.test/api/auth-webhooks/neon"), env, deps())).status).toBe(405);
    // A key the cache does not hold forces a JWKS refetch, which fails → 503, nothing sent.
    const d = deps({ fetchJwks: vi.fn(async () => { throw new Error("down"); }) });
    expect((await handleNeonWebhook(signed(otp(), { kid: "rotated-key-id" }), env, d)).status).toBe(503);
    expect(d.sms.send).not.toHaveBeenCalled();
  });
});

describe("send.otp handling (D35-2/D35-4)", () => {
  it("sign-in OTP for a number with no linked account: 2xx, no SMS (no enumeration, no SMS to strangers)", async () => {
    const d = deps();
    const res = await handleNeonWebhook(signed(otp({}, { phone_number: "+919800000000" })), env, d);
    expect(res.status).toBe(200);
    expect(d.sms.send).not.toHaveBeenCalled();
  });

  it("phone-linking OTP for a signed-in user is sent to the number being linked", async () => {
    const d = deps();
    const user = { id: "a1b2c3d4-e5f6-4890-abcd-ef1234567890", email: "s@example.com", phone_number: "+919811111111", phone_number_verified: false };
    const res = await handleNeonWebhook(signed(otp({}, user)), env, d);   // only documented fields decide
    expect(res.status).toBe(200);
    expect(d.sms.send).toHaveBeenCalledWith({ to: "+919811111111", code: "123456" });
  });

  it("refuses e-mail OTP delivery (this site uses none) and other events", async () => {
    const d = deps();
    expect((await handleNeonWebhook(signed(otp({ delivery_preference: "email" })), env, d)).status).toBe(422);
    expect((await handleNeonWebhook(signed({ ...otp(), event_type: "user.created" }), env, d)).status).toBe(200);
    expect(d.sms.send).not.toHaveBeenCalled();
  });

  it.each([["+91 98123 45678"], ["9812345678"], ["+0123"], [""], [null]])("rejects a non-E.164 number %j without sending", async (n) => {
    const d = deps();
    const user = { id: "a1b2c3d4-e5f6-4890-abcd-ef1234567890", phone_number: n, phone_number_verified: true };
    expect((await handleNeonWebhook(signed(otp({}, user)), env, d)).status).toBe(422);
    expect(d.sms.send).not.toHaveBeenCalled();
  });

  it("rejects a malformed OTP code", async () => {
    const d = deps();
    expect((await handleNeonWebhook(signed(otp({ otp_code: "12ab56" })), env, d)).status).toBe(422);
    expect(d.sms.send).not.toHaveBeenCalled();
  });

  it("SMS provider not configured or failing → 503 (retryable; the student sees an error, never a silent success)", async () => {
    const none = deps({ sms: null });
    expect((await handleNeonWebhook(signed(otp()), env, none)).status).toBe(503);
    const failing = deps({ sms: { send: vi.fn(async () => { throw new Error("provider down"); }) } });
    expect((await handleNeonWebhook(signed(otp()), env, failing)).status).toBe(503);
  });

  it("never logs the OTP code or the phone number", async () => {
    const d = deps();
    await handleNeonWebhook(signed(otp()), env, d);
    await handleNeonWebhook(signed(otp({}, { phone_number: "+919800000000" })), env, d);
    const text = JSON.stringify(d.log.mock.calls);
    expect(text).not.toContain("123456");
    expect(text).not.toMatch(/98\d{8}/);
  });
});

describe("2026-11-28 audit regressions", () => {
  it("a signature segment that is not decodable base64url (length 1 mod 4) is a 401, not a 503 outage", async () => {
    const d = deps();
    const req = signed(otp());
    const [h] = req.headers.get("x-neon-signature").split("..");
    const bad = new Request(req, { headers: new Headers(req.headers) });
    bad.headers.set("x-neon-signature", `${h}..AAAAA`);
    const res = await handleNeonWebhook(bad, env, d);
    expect(res.status).toBe(401);
    expect(d.sms.send).not.toHaveBeenCalled();
  });

  it("a validly signed JSON null body is acknowledged and ignored, not a crash", async () => {
    const d = deps();
    const res = await handleNeonWebhook(signed(null), env, d);
    expect(res.status).toBe(200);
    expect(d.sms.send).not.toHaveBeenCalled();
  });
});
