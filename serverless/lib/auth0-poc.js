// /api/auth0/* — D62-1: phone-number-only sign-up and sign-in through Auth0 (Google stays on Neon Auth, D62-2), with the
// session kept by this site (proposed migration 0026: app_private.a0_sign_in / a0_session / a0_sign_out). Off unless
// AUTH0_POC=on, and never on the production host (auth0Config). Auth0 creates and checks every OTP.
//   POST phone/start   {phoneNumber}        per-IP then per-number limits (D61), then Auth0 sends the code (MSG91 Action)
//   POST phone/verify  {phoneNumber, code}  Auth0 checks the code → verified ID token → account + session + nonce
//                                           (+ the Worker-signed Data API token when Option A is on, D62-3)
//   POST session                            the current nonce for this browser's session
//   POST logout                             revoke the session, clear the cookie
// Responses never say whether a number has an account. Logs carry outcomes only: never a number, code or token.
import { Auth0Error, auth0Config, passwordlessStart, passwordlessVerify, randomToken, sha256, verifyIdToken } from "./auth0.js";
import { admitSms, isAllowedOrigin, json } from "./auth-proxy.js";
import { hex, readCookie } from "./d32.js";
import { mintDataApiToken, tokenConfig } from "./data-api-token.js";

export const A0_COOKIE = "__Host-psu-a0";
const ATTRS = "Path=/; Secure; HttpOnly; SameSite=Lax";
const SESSION_MAX_AGE = 7 * 86_400; // matches ext_session.expires_at
const OTP = /^\d{6}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const bytea = (u8) => `\\x${hex(u8)}`;
const tokenHash = async (token) => bytea(await sha256(token));
const log = (event, outcome) => console.log(JSON.stringify({ d62: event, outcome }));
const sessionCookie = (token) => `${A0_COOKIE}=${token}; ${ATTRS}; Max-Age=${SESSION_MAX_AGE}`;
const CLEAR = `${A0_COOKIE}=; ${ATTRS}; Max-Age=0`;

async function body(request) {
  try { return await request.json(); } catch { return null; }
}

function fail(err) {
  if (err instanceof Auth0Error) {
    if (err.kind === "invalid_otp") return json(400, { code: "INVALID_OTP" });
    if (err.status === 429) return json(429, { code: "TOO_MANY_ATTEMPTS" });
    if (err.kind === "unavailable") return json(503, { error: "auth_unavailable" });
    return json(400, { code: "SIGN_IN_FAILED" });
  }
  return json(503, { error: "auth_unavailable" });
}

/** Create or find the phone account for verified claims and open its session. Returns a Response. */
async function signIn(request, env, sql, subject, phone) {
  const token = randomToken(32); // a fresh token for every login: no fixation of a token the browser already had
  const rows = await sql("SELECT status, user_id, session_id, nonce, created FROM app_private.a0_sign_in($1, $2, $3::bytea)",
    [subject, phone, await tokenHash(token)]);
  const r = rows[0];
  if (r?.status === "conflict") { log("sign-in", "conflict"); return json(409, { code: "ACCOUNT_CONFLICT" }); }
  if (r?.status === "suspended") { log("sign-in", "suspended"); return json(403, { code: "ACCOUNT_SUSPENDED" }); }
  if (r?.status !== "ok") { log("sign-in", "invalid"); return json(400, { code: "SIGN_IN_FAILED" }); }
  log("sign-in", r.created ? "created" : "returning");
  const cfg = tokenConfig(env, request);
  const dataApi = cfg ? { token: await mintDataApiToken(cfg, r.user_id) } : {};
  return json(200, { nonce: r.nonce, created: r.created === true, ...dataApi }, { "set-cookie": sessionCookie(token) });
}

export async function handleAuth0(request, env, path, { sql, d32, fetchImpl = fetch, fetchJwks } = {}) {
  const cfg = auth0Config(env, request);
  if (!cfg) return json(404, { error: "not_found" });
  const route = `${request.method} ${path}`;
  if (request.method === "POST" && !isAllowedOrigin(request, env)) return json(403, { error: "forbidden_origin" });
  const verifyOpts = fetchJwks ? { fetchJwks } : {};

  try {
    switch (route) {
      case "POST phone/start": {
        const data = await body(request);
        const phone = data?.phoneNumber;
        const refused = await admitSms(request, env, phone, d32, "a0-sms");
        if (refused) return refused;
        await passwordlessStart(cfg, phone, fetchImpl);
        log("sms-start", "sent");
        return json(200, { ok: true }); // the same answer for a new and a known number
      }
      case "POST phone/verify": {
        const data = await body(request);
        const phone = data?.phoneNumber;
        const code = String(data?.code ?? "");
        if (typeof phone !== "string" || !/^\+91[6-9]\d{9}$/.test(phone)) return json(400, { code: "INVALID_PHONE_NUMBER" });
        if (!OTP.test(code)) return json(400, { code: "INVALID_OTP" });
        const idToken = await passwordlessVerify(cfg, phone, code, fetchImpl);
        const claims = await verifyIdToken(cfg, idToken, verifyOpts);
        // The token must be for an SMS identity and for exactly the number the student typed.
        if (!/^sms\|/.test(claims.sub) || claims.phone_number !== phone) {
          log("sms-verify", "claim-mismatch");
          return json(400, { code: "SIGN_IN_FAILED" });
        }
        return await signIn(request, env, sql, claims.sub, phone);
      }
      case "POST session": {
        const token = readCookie(request.headers.get("cookie"), A0_COOKIE);
        if (!TOKEN.test(String(token))) return json(401, { error: "not_authenticated" });
        const r = (await sql("SELECT user_id, session_id, nonce FROM app_private.a0_session($1::bytea)", [await tokenHash(token)]))[0];
        if (!r) return json(401, { error: "not_authenticated" }, { "set-cookie": CLEAR });
        if (!r.nonce) return json(409, { error: "session_conflict" });
        return json(200, { nonce: r.nonce });
      }
      case "POST logout": {
        const token = readCookie(request.headers.get("cookie"), A0_COOKIE);
        if (TOKEN.test(String(token))) await sql("SELECT app_private.a0_sign_out($1::bytea) AS r", [await tokenHash(token)]);
        log("logout", "done");
        return json(200, { ok: true }, { "set-cookie": CLEAR });
      }
      default:
        return json(404, { error: "not_found" });
    }
  } catch (err) {
    log(route, err instanceof Auth0Error ? err.kind : "error");
    return fail(err);
  }
}

/**
 * fetchSession for the CMS adapters: an Auth0 session cookie (when the PoC is on) answers in Neon Auth's shape, so
 * cms_actor and every existing check run unchanged; anything else goes to Neon Auth exactly as before.
 */
export function withAuth0Session(fetchNeon, sqlFor) {
  return async (request, env) => {
    const token = auth0Config(env, request) && readCookie(request.headers.get("cookie"), A0_COOKIE);
    if (!TOKEN.test(String(token))) return fetchNeon(request, env);
    const r = (await sqlFor(env)("SELECT user_id, session_id FROM app_private.a0_session($1::bytea)", [await tokenHash(token)]))[0];
    return r ? { user: { id: r.user_id }, session: { id: r.session_id, userId: r.user_id } } : null;
  };
}
