// Same-origin Neon Auth proxy (DECISIONS.md D31.1; REQ-ACC-01..04).
//
// Mirrors @neondatabase/auth 0.5.0-beta's own server proxy (dist/server-*.mjs:
// handleAuthRequest / prepareRequestHeaders / prepareResponseHeaders):
//   request  → only allow-listed headers, the caller's Origin, only
//              `__Secure-neon-auth.*` cookies, plus `x-neon-auth-middleware: true`;
//   response → only allow-listed headers; cookies re-issued first-party as
//              `Secure; SameSite=Lax` without Domain or Partitioned.
// We re-implement it instead of importing that package because it pulls React and
// Next.js peers (REQ-WEB-06: no SPA framework). Beyond the SDK, this proxy only
// exposes an explicit path allow-list, rejects cross-origin writes, allows Google
// as the only social provider (D19), and never lets responses be cached.
//
// D32 (rev 4 + clarification C1; lib/d32.js): sign-in and the three e-mail actions are counted per account
// BEFORE forwarding (one limiter call, never retried); denied → 429 {"code":"TOO_MANY_ATTEMPTS"} with the
// exact Retry-After; any limiter error, timeout or missing secret → 503 fail-closed. A 2xx sign-in runs
// d32_success once and sets only the short-lived handoff cookie; the trusted-device cookie itself is
// issued by the claim. A verified reset (2xx, account from the token) runs d32_after_reset. Malformed
// e-mails are not counted and go to Neon unchanged; Google sign-in is never counted.
import {
  D32_COOKIE, accountKey, deviceKey, handoffCookie, newDeviceId, normaliseEmail, nowSec, readCookie,
  smsIpKey, smsKey, validUserId, verifyDeviceCookie,
} from "./d32.js";
import { phoneAllowed, smsLimits } from "./sms.js";

export const NEON_AUTH_COOKIE_PREFIX = "__Secure-neon-auth";
export const AUTH_UPSTREAM_TIMEOUT_MS = 10_000;

// Better Auth endpoints the static site needs, and nothing else.
export const ALLOWED_PATHS = {
  "sign-up/email": "POST",
  "sign-in/email": "POST",
  "sign-in/social": "POST",
  "sign-out": "POST",
  "get-session": "GET",
  token: "GET",
  "send-verification-email": "POST",
  "request-password-reset": "POST",
  "reset-password": "POST",
  // D35: phone OTP (Neon Auth Phone Number plugin): link a number when signed in, then sign in with it.
  "phone-number/send-otp": "POST",
  "phone-number/verify": "POST",
};

const REQUEST_HEADERS = ["user-agent", "authorization", "referer", "content-type"];
const RESPONSE_HEADERS = ["content-type", "date", "location", "set-auth-jwt", "set-auth-token", "x-neon-ret-request-id"];
// Rate-limit hints (Neon Auth sends `x-retry-after`; `retry-after` is the standard name).
// Relayed only as whole seconds 0..3600 so the page can trust them for its countdown.
const RETRY_HEADERS = ["retry-after", "x-retry-after"];
const MAX_RETRY_SECONDS = 3600;

export function validRetrySeconds(value) {
  const v = String(value ?? "").trim();
  if (!/^\d{1,4}$/.test(v)) return null;
  const n = Number(v);
  return n <= MAX_RETRY_SECONDS ? n : null;
}

export function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "private, no-store", ...extra },
  });
}

/** Origins allowed to make state-changing calls: this site's own origin plus ALLOWED_ORIGINS. */
export function isAllowedOrigin(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set(
    String(env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean),
  );
  allowed.add(new URL(request.url).origin);
  return allowed.has(origin);
}

export function neonAuthCookies(cookieHeader) {
  return String(cookieHeader || "")
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c.startsWith(NEON_AUTH_COOKIE_PREFIX))
    .join("; ");
}

/** Re-issue an upstream Set-Cookie as a first-party cookie (SDK prepareResponseHeaders). */
export function rewriteSetCookie(setCookie) {
  const [nameValue, ...attrs] = setCookie.split(";").map((p) => p.trim());
  const kept = [];
  for (const attr of attrs) {
    const key = attr.split("=")[0].toLowerCase();
    if (["path", "expires", "max-age", "httponly"].includes(key)) kept.push(attr);
    // Dropped: domain, samesite, secure (re-added below), partitioned, anything else.
  }
  return [nameValue, ...kept, "Secure", "SameSite=Lax"].join("; ");
}

export async function forwardToNeonAuth(request, env, path, init = {}) {
  const base = String(env.NEON_AUTH_BASE_URL || "").replace(/\/+$/, "");
  if (!base.startsWith("https://")) throw new Error("NEON_AUTH_BASE_URL is not configured");
  const incoming = new URL(request.url);
  const upstream = new URL(`${base}/${path}`);
  upstream.search = incoming.search;

  const headers = new Headers();
  for (const h of REQUEST_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set("origin", request.headers.get("origin") || incoming.origin);
  const cookies = neonAuthCookies(request.headers.get("cookie"));
  if (cookies) headers.set("cookie", cookies);
  headers.set("x-neon-auth-middleware", "true");

  const method = init.method || request.method;
  let body;
  if (!["GET", "HEAD"].includes(method)) body = init.body !== undefined ? init.body : await request.text();
  // A stalled Neon Auth must not hold the student's request open: abort and let the caller
  // fail closed (proxy → 502 auth_unavailable, claim → 503, CMS → 503).
  return fetch(upstream, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(AUTH_UPSTREAM_TIMEOUT_MS) });
}

export function relayResponse(upstream) {
  const headers = new Headers({ "cache-control": "private, no-store" });
  for (const h of RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  for (const h of RETRY_HEADERS) {
    const n = validRetrySeconds(upstream.headers.get(h));
    if (n !== null) headers.set(h, String(n));
  }
  for (const c of upstream.headers.getSetCookie()) headers.append("set-cookie", rewriteSetCookie(c));
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
}

const EMAIL_KINDS = { "sign-up/email": "signup", "send-verification-email": "verification", "request-password-reset": "reset" };

async function readJson(request) {
  const text = await request.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch { /* not JSON: forwarded unchanged, Neon rejects it */ }
  return { text, data: data && typeof data === "object" ? data : null };
}

// Logs carry only the action, the outcome and the wait: never the e-mail, a key or a secret (rev 1 §6).
const d32Log = (action, outcome, retryAfter) =>
  console.log(JSON.stringify({ event: "d32", action, outcome, ...(retryAfter ? { retryAfter } : {}) }));

function limiterUnavailable(action) {
  d32Log(action, "unavailable");
  return json(503, { error: "limiter_unavailable" });
}

/** A limiter verdict, or null when it is not one (treated like an error: fail closed). */
function verdictOf(v, maxWait) {
  if (!v || typeof v.allowed !== "boolean") return null;
  if (v.allowed) return v;
  return Number.isInteger(v.retry_after) && v.retry_after >= 1 && v.retry_after <= maxWait ? v : null;
}

function tooMany(action, retryAfter) {
  d32Log(action, "limited", retryAfter);
  return json(429, { code: "TOO_MANY_ATTEMPTS" }, { "retry-after": String(retryAfter) });
}

const is2xx = (res) => res.status >= 200 && res.status < 300;

async function signInThroughD32(request, env, path, d32) {
  const { text, data } = await readJson(request);
  const email = normaliseEmail(data?.email);
  if (!email) return relayResponse(await forwardToNeonAuth(request, env, path, { body: text }));
  if (!d32 || !env.D32_KEY_SECRET || !env.D32_DEVICE_SECRET) return limiterUnavailable(path);

  let acct, dev = null, cookie = null, verdict;
  try {
    acct = await accountKey(env, email);
    cookie = await verifyDeviceCookie(env, readCookie(request.headers.get("cookie"), D32_COOKIE), acct);
    if (cookie) dev = await deviceKey(env, acct, cookie.deviceId);
    verdict = verdictOf(await d32.hit(acct, dev, cookie ? cookie.epoch : null), 900);
  } catch {
    return limiterUnavailable(path);
  }
  if (!verdict) return limiterUnavailable(path);
  if (!verdict.allowed) return tooMany(path, verdict.retry_after);

  const upstream = await forwardToNeonAuth(request, env, path, { body: text });
  let handoff = null;
  if (is2xx(upstream)) {
    const answer = upstream.clone().json().catch(() => null);
    const deviceValid = verdict.device_valid === true && cookie !== null;
    try {
      const epoch = await d32.success(acct, deviceValid ? dev : null);   // exactly once per 2xx sign-in
      const userId = (await answer)?.user?.id;
      if (validUserId(userId) && Number.isInteger(epoch) && epoch >= 0) {
        handoff = await handoffCookie(env, acct, userId, {
          deviceId: deviceValid ? cookie.deviceId : newDeviceId(), issuedAt: nowSec(), epoch, deviceValid,
        });
      }
    } catch { /* the student is signed in; no trusted-device handoff this time */ }
  }
  const res = relayResponse(upstream);
  if (handoff) res.headers.append("set-cookie", handoff);
  return res;
}

async function emailThroughD32(request, env, path, d32) {
  const { text, data } = await readJson(request);
  const email = normaliseEmail(data?.email);
  if (!email) return relayResponse(await forwardToNeonAuth(request, env, path, { body: text }));
  if (!d32 || !env.D32_KEY_SECRET) return limiterUnavailable(path);
  let verdict;
  try {
    verdict = verdictOf(await d32.emailHit(await accountKey(env, email), EMAIL_KINDS[path]), 86_400);
  } catch {
    return limiterUnavailable(path);
  }
  if (!verdict) return limiterUnavailable(path);
  if (!verdict.allowed) return tooMany(path, verdict.retry_after);
  return relayResponse(await forwardToNeonAuth(request, env, path, { body: text }));
}

// §5: the account comes from the reset TOKEN (server-derived), never from the body. Fails safe: no
// identity (unknown token, schema change, limiter error) → forwarded, nothing cleared.
async function resetThroughD32(request, env, path, d32) {
  const { text, data } = await readJson(request);
  const token = data?.token;
  let email = null;
  if (d32 && env.D32_KEY_SECRET && typeof token === "string" && token.length >= 1 && token.length <= 512) {
    try {
      email = normaliseEmail(await d32.resetIdentity(token));
    } catch { email = null; }
  }
  const upstream = await forwardToNeonAuth(request, env, path, { body: text });
  if (email && is2xx(upstream)) {
    try {
      await d32.afterReset(await accountKey(env, email));
    } catch { /* the reset succeeded; the student waits out any cool-down */ }
  }
  return relayResponse(upstream);
}

// D35-4: every OTP send is a paid SMS — counted per client IP, then per number (HMAC keys, rolling limits)
// BEFORE forwarding. IP first, so one client cannot spend many numbers' quotas. Numbers outside E.164 / the
// allowed countries are refused here, uncounted. No client IP or any limiter failure → 503 (fail closed).
// shortcut: carrier-grade NAT shares one IP across many phones; raise SMS_IP_LIMITS if real users hit 429.
const SMS_IP_LIMITS = Object.freeze({ resend: 1, perHour: 20, perDay: 50 });
/** Per-IP then per-number SMS admission (D35-4, D61). null = send allowed; otherwise the refusal to return. */
export async function admitSms(request, env, phone, d32, action) {
  if (!phoneAllowed(phone, env)) return json(400, { code: "INVALID_PHONE_NUMBER" });
  const ip = request.headers.get("cf-connecting-ip");
  if (!d32 || !env.D32_KEY_SECRET || !ip) return limiterUnavailable(action);
  const { resend, perHour, perDay } = smsLimits(env);
  let verdict;
  try {
    const { resend: r, perHour: h, perDay: d } = SMS_IP_LIMITS;
    verdict = verdictOf(await d32.smsHit(await smsIpKey(env, ip), r, h, d), 86_400);
    if (verdict?.allowed) verdict = verdictOf(await d32.smsHit(await smsKey(env, phone), resend, perHour, perDay), 86_400);
  } catch {
    return limiterUnavailable(action);
  }
  if (!verdict) return limiterUnavailable(action);
  if (!verdict.allowed) return tooMany(action, verdict.retry_after);
  return null;
}

async function smsThroughD32(request, env, path, d32) {
  const { text, data } = await readJson(request);
  const refused = await admitSms(request, env, data?.phoneNumber, d32, path);
  if (refused) return refused;
  return relayResponse(await forwardToNeonAuth(request, env, path, { body: text }));
}

export async function handleAuthProxy(request, env, pathParts, { d32 } = {}) {
  const path = (Array.isArray(pathParts) ? pathParts : [pathParts]).filter(Boolean).join("/");
  const method = ALLOWED_PATHS[path];
  if (!method) return json(404, { error: "not_found" });
  if (request.method !== method) return json(405, { error: "method_not_allowed" }, { allow: method });
  if (method !== "GET" && !isAllowedOrigin(request, env)) return json(403, { error: "forbidden_origin" });

  let body;
  if (path === "sign-in/social") {
    body = await request.text();
    let provider;
    try {
      provider = JSON.parse(body).provider;
    } catch {
      return json(400, { error: "invalid_json" });
    }
    if (provider !== "google") return json(400, { error: "unsupported_provider" });
  }

  try {
    if (path === "sign-in/email") return await signInThroughD32(request, env, path, d32);
    if (EMAIL_KINDS[path]) return await emailThroughD32(request, env, path, d32);
    if (path === "reset-password") return await resetThroughD32(request, env, path, d32);
    if (path === "phone-number/send-otp") return await smsThroughD32(request, env, path, d32);
    return relayResponse(await forwardToNeonAuth(request, env, path, body !== undefined ? { body } : {}));
  } catch {
    return json(502, { error: "auth_unavailable" });
  }
}
