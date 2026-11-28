// POST /api/auth-webhooks/neon — Neon Auth `send.otp` → SMS (DECISIONS.md D35).
//
// Neon Auth's Phone Number plugin generates and verifies every OTP; this endpoint only DELIVERS it,
// through the client's SMS provider. Nothing here creates, stores or checks codes.
// 1. Signature (D35-3): Ed25519 detached JWS, key by `kid` from <NEON_AUTH_BASE_URL>/.well-known/jwks.json;
//    signingInput = header + "." + b64url(timestamp + "." + b64url(rawBody)); timestamp within 5 minutes.
// 2. Delivery (D35-4): SMS only for an event that names an existing account (`user.id`). Neon also fires
//    send.otp for numbers linked to no account: those get the same 2xx and no SMS (no enumeration, no SMS
//    to strangers). E-mail OTP delivery is refused (this site uses none).
// 3. Logs carry the event type and outcome only — never the code or the number.
const MAX_SKEW_MS = 5 * 60 * 1000;
const E164 = /^\+[1-9]\d{6,14}$/;
const OTP = /^\d{6}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromB64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const reply = (status, body = { ok: status < 300 }) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

let jwksCache = null; // { at, keys } — refreshed when a kid is unknown

export async function defaultFetchJwks(env) {
  const base = String(env.NEON_AUTH_BASE_URL || "").replace(/\/+$/, "");
  if (!base.startsWith("https://")) throw new Error("NEON_AUTH_BASE_URL is not configured");
  const res = await fetch(`${base}/.well-known/jwks.json`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`JWKS HTTP ${res.status}`);
  return res.json();
}

async function keyFor(kid, env, fetchJwks) {
  const find = () => (jwksCache?.keys || []).find((k) => k.kid === kid);
  if (!find() || Date.now() - jwksCache.at > 3600_000) jwksCache = { at: Date.now(), keys: (await fetchJwks(env)).keys || [] };
  const jwk = find();
  if (!jwk || jwk.kty !== "OKP" || jwk.crv !== "Ed25519") return null;
  return crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: jwk.x }, { name: "Ed25519" }, false, ["verify"]);
}

/** true only for an intact, fresh signature over exactly this raw body. Throws if the JWKS is unavailable. */
export async function verifySignature(raw, headers, env, fetchJwks) {
  const sig = headers.get("x-neon-signature") || "";
  const kid = headers.get("x-neon-signature-kid") || "";
  const ts = headers.get("x-neon-timestamp") || "";
  const parts = sig.split(".");
  if (parts.length !== 3 || parts[1] !== "" || !B64URL.test(parts[0]) || !B64URL.test(parts[2]) || !kid || !/^\d{10,16}$/.test(ts)) return false;
  if (Math.abs(Date.now() - Number(ts)) > MAX_SKEW_MS) return false;
  const key = await keyFor(kid, env, fetchJwks);
  if (!key) return false;
  const input = `${parts[0]}.${b64url(enc.encode(`${ts}.${b64url(enc.encode(raw))}`))}`;
  let sigBytes;
  try { sigBytes = fromB64url(parts[2]); } catch { return false; }
  return crypto.subtle.verify({ name: "Ed25519" }, key, sigBytes, enc.encode(input));
}

export async function handleNeonWebhook(request, env, { fetchJwks = defaultFetchJwks, sms, log = (o) => console.log(JSON.stringify(o)) } = {}) {
  if (request.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const raw = await request.text();
  let ok;
  try {
    ok = await verifySignature(raw, request.headers, env, fetchJwks);
  } catch {
    log({ event: "neon_webhook", outcome: "jwks_unavailable" });
    return reply(503, { error: "unavailable" });
  }
  if (!ok) {
    log({ event: "neon_webhook", outcome: "bad_signature" });
    return reply(401, { error: "invalid_signature" });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply(400, { error: "invalid_json" });
  }
  if (body?.event_type !== "send.otp") {
    log({ event: "neon_webhook", type: String(body?.event_type).slice(0, 40), outcome: "ignored" });
    return reply(200);
  }
  const data = body.event_data || {};
  if (data.delivery_preference !== "sms") {
    log({ event: "neon_webhook", type: "send.otp", outcome: "refused_non_sms" });
    return reply(422, { error: "unsupported_delivery" });
  }
  const to = body.user?.phone_number;
  if (typeof to !== "string" || !E164.test(to) || !OTP.test(String(data.otp_code))) {
    log({ event: "neon_webhook", type: "send.otp", outcome: "invalid_payload" });
    return reply(422, { error: "invalid_payload" });
  }
  if (!body.user?.id) {
    log({ event: "neon_webhook", type: "send.otp", outcome: "no_account" });
    return reply(200);
  }
  if (!sms) {
    log({ event: "neon_webhook", type: "send.otp", outcome: "sms_not_configured" });
    return reply(503, { error: "sms_unavailable" });
  }
  try {
    await sms.send({ to, code: String(data.otp_code) });
  } catch {
    log({ event: "neon_webhook", type: "send.otp", outcome: "sms_failed" });
    return reply(503, { error: "sms_unavailable" });
  }
  log({ event: "neon_webhook", type: "send.otp", outcome: "sent" });
  return reply(200);
}
