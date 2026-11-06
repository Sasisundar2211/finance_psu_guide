// D32 rev 4 per-account authentication limiter: Worker-side keys, trusted-device cookies and the
// database runner (DECISIONS.md D32 + clarification C1; spec tasks/reviews/D32-security-spec-rev4.md).
//
// - Keys are HMAC-SHA256 under D32_KEY_SECRET; the database never sees an e-mail address (rev 1 §5.1).
//     account key = HMAC("d32:v1:" ‖ normalised e-mail)
//     device key  = HMAC("d32:dev:v1" ‖ account key ‖ device id)       (§4)
// - The trusted-device cookie __Host-psu-td = v1.<device>.<iat>.<epoch>.<mac> is MACed under
//   D32_DEVICE_SECRET over "td:v1" ‖ account key ‖ "<device>.<iat>.<epoch>" (§4). It is issued ONLY by the
//   claim (C1), from a 120 s handoff cookie __Host-psu-tdh = h1.<device>.<iat>.<epoch>.<valid>.<mac> that
//   the sign-in sets after d32_success; the handoff MAC ("tdh:v1") also binds the Neon user id. Neither
//   cookie is ever forwarded to Neon (auth-proxy forwards only __Secure-neon-auth.*).
// - MACs are checked with crypto.subtle.verify (constant time).
export const D32_COOKIE = "__Host-psu-td";
export const D32_HANDOFF_COOKIE = "__Host-psu-tdh";
export const DEVICE_MAX_AGE = 7_776_000; // 90 days
export const HANDOFF_MAX_AGE = 120;
// rev 1 §8: a limiter call slower than this fails closed (503) instead of holding the sign-in open.
// 5 s, not 1.5 s (RC6.1): a suspended Neon compute takes ~0.4–1.1 s to start plus the HTTP round trip, so the
// first covered request after idle exceeded 1.5 s and failed closed (production 2026-10-08).
export const D32_DB_TIMEOUT_MS = 5000;
const CLOCK_SKEW = 300;
const ATTRS = "Path=/; Secure; HttpOnly; SameSite=Strict";
export const CLEAR_HANDOFF = `${D32_HANDOFF_COOKIE}=; ${ATTRS}; Max-Age=0`;

const enc = new TextEncoder();
const DEVICE_ID = /^[A-Za-z0-9_-]{22}$/;
const USER_ID = /^[A-Za-z0-9-]{1,64}$/;
const SECS = /^\d{1,12}$/;
const EPOCH = /^\d{1,9}$/;
const MAC = /^[A-Za-z0-9_-]{43}$/;

export const nowSec = () => Math.floor(Date.now() / 1000);

export function normaliseEmail(value) {
  if (typeof value !== "string") return null;
  const n = value.trim().toLowerCase();
  return n && n.length <= 254 ? n : null;
}

export function readCookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const c = part.trim();
    if (c.startsWith(`${name}=`)) return c.slice(name.length + 1);
  }
  return null;
}

function concat(parts) {
  const chunks = parts.map((p) => (typeof p === "string" ? enc.encode(p) : p));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

const b64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromB64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}
export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");

function secret(env, name) {
  const s = env[name];
  if (!s) throw new Error(`${name} is not configured`);
  return s;
}

const hmacKey = (s, usage) =>
  crypto.subtle.importKey("raw", enc.encode(s), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

async function mac(s, ...parts) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(s, "sign"), concat(parts)));
}

async function macOk(s, macText, ...parts) {
  if (!MAC.test(macText)) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(s, "verify"), fromB64url(macText), concat(parts));
}

/** 32-byte account (or e-mail recipient) key for an already-normalised e-mail. */
export const accountKey = (env, normalisedEmail) => mac(secret(env, "D32_KEY_SECRET"), `d32:v1:${normalisedEmail}`);

export const deviceKey = (env, acct, deviceId) => mac(secret(env, "D32_KEY_SECRET"), "d32:dev:v1", acct, deviceId);

/** 32-byte phone key (D35-4): HMAC of the E.164 number; the database never sees the number. */
export const smsKey = (env, e164) => mac(secret(env, "D32_KEY_SECRET"), `d32:sms:v1:${e164}`);
// Per-client-IP SMS counter (same table and bounds as the per-number one; a different key namespace).
export const smsIpKey = (env, ip) => mac(secret(env, "D32_KEY_SECRET"), `d32:sms-ip:v1:${ip}`);

export const newDeviceId = () => b64url(crypto.getRandomValues(new Uint8Array(16)));

export async function deviceCookie(env, acct, { deviceId, issuedAt, epoch }) {
  const m = b64url(await mac(secret(env, "D32_DEVICE_SECRET"), "td:v1", acct, `${deviceId}.${issuedAt}.${epoch}`));
  return `${D32_COOKIE}=v1.${deviceId}.${issuedAt}.${epoch}.${m}; ${ATTRS}; Max-Age=${DEVICE_MAX_AGE}`;
}

/** The trusted-device cookie's contents if it is intact, at most 90 days old and MACed for `acct`; else null. */
export async function verifyDeviceCookie(env, raw, acct, now = nowSec()) {
  if (!env.D32_DEVICE_SECRET || typeof raw !== "string") return null;
  const p = raw.split(".");
  if (p.length !== 5 || p[0] !== "v1" || !DEVICE_ID.test(p[1]) || !SECS.test(p[2]) || !EPOCH.test(p[3])) return null;
  const issuedAt = Number(p[2]);
  if (issuedAt > now + CLOCK_SKEW || now - issuedAt > DEVICE_MAX_AGE) return null;
  if (!(await macOk(env.D32_DEVICE_SECRET, p[4], "td:v1", acct, `${p[1]}.${p[2]}.${p[3]}`))) return null;
  return { deviceId: p[1], issuedAt, epoch: Number(p[3]) };
}

export async function handoffCookie(env, acct, userId, { deviceId, issuedAt, epoch, deviceValid }) {
  const v = deviceValid ? "1" : "0";
  const m = b64url(await mac(secret(env, "D32_DEVICE_SECRET"), "tdh:v1", acct, `${userId}.${deviceId}.${issuedAt}.${epoch}.${v}`));
  return `${D32_HANDOFF_COOKIE}=h1.${deviceId}.${issuedAt}.${epoch}.${v}.${m}; ${ATTRS}; Max-Age=${HANDOFF_MAX_AGE}`;
}

/** The handoff's contents if it is intact, unexpired and bound to this account key and Neon user; else null. */
export async function verifyHandoff(env, raw, acct, userId, now = nowSec()) {
  if (!env.D32_DEVICE_SECRET || typeof raw !== "string" || !USER_ID.test(String(userId))) return null;
  const p = raw.split(".");
  if (p.length !== 6 || p[0] !== "h1" || !DEVICE_ID.test(p[1]) || !SECS.test(p[2]) || !EPOCH.test(p[3])
      || !["0", "1"].includes(p[4])) return null;
  const issuedAt = Number(p[2]);
  if (issuedAt > now + CLOCK_SKEW || now - issuedAt > HANDOFF_MAX_AGE) return null;
  if (!(await macOk(env.D32_DEVICE_SECRET, p[5], "tdh:v1", acct, `${userId}.${p[1]}.${p[2]}.${p[3]}.${p[4]}`))) return null;
  return { deviceId: p[1], issuedAt, epoch: Number(p[3]), deviceValid: p[4] === "1" };
}

export const validUserId = (id) => typeof id === "string" && USER_ID.test(id);

/** Production runner: the five granted functions, as `psu_worker` over Neon HTTP (D31.3). */
export function neonD32(env, neon) {
  const q = (text, params) => {
    if (!env.NEON_WORKER_DATABASE_URL) throw new Error("NEON_WORKER_DATABASE_URL is not configured");
    return neon(env.NEON_WORKER_DATABASE_URL, { timeoutMs: D32_DB_TIMEOUT_MS }).query(text, params);
  };
  const bytea = (u8) => (u8 == null ? null : `\\x${hex(u8)}`);
  return {
    hit: async (acct, dev, epoch) => (await q(
      "SELECT allowed, retry_after, device_valid FROM app_private.d32_hit($1::bytea, 'signin', $2::bytea, $3::integer)",
      [bytea(acct), bytea(dev), epoch]))[0],
    success: async (acct, dev) => (await q(
      "SELECT epoch FROM app_private.d32_success($1::bytea, $2::bytea)", [bytea(acct), bytea(dev)]))[0].epoch,
    emailHit: async (acct, kind) => (await q(
      "SELECT allowed, retry_after FROM app_private.d32_email_hit($1::bytea, $2)", [bytea(acct), kind]))[0],
    resetIdentity: async (token) => (await q(
      "SELECT app_private.d32_reset_identity($1) AS email", [token]))[0]?.email ?? null,
    afterReset: async (acct) => (await q(
      "SELECT epoch FROM app_private.d32_after_reset($1::bytea)", [bytea(acct)]))[0].epoch,
    smsHit: async (phoneKey, resend, perHour, perDay) => (await q(
      "SELECT allowed, retry_after FROM app_private.d32_sms_hit($1::bytea, $2::integer, $3::integer, $4::integer)",
      [bytea(phoneKey), resend, perHour, perDay]))[0],
  };
}
