// POST /api/session/claim — single active session (REQ-ACC-02/03, D20 via D31.2).
//
// 1. Neon Auth itself validates the caller's session cookie (get-session through
//    the same proxy rules), so this Worker never parses or trusts cookie contents.
// 2. app_private.claim_session() — run as the least-privilege `psu_worker` role
//    (D31.3) — re-checks that session in neon_auth.session and issues the nonce
//    only if it is not older than the currently claimed session.
// 3. On success, other sessions' tokens are revoked as defense in depth (D20
//    step 3); enforcement never depends on it.
// 4. D32 clarification C1: only on success, a valid handoff cookie from the preceding 2xx sign-in
//    (same account key, same Neon user, unexpired, same device when the sign-in used a trusted
//    device, not already consumed) becomes the trusted-device cookie, with the epoch d32_success
//    returned at sign-in. The claim calls no d32_* function. A presented handoff is always expired.
import { forwardToNeonAuth, isAllowedOrigin, json } from "./auth-proxy.js";
import { mintDataApiToken, tokenConfig } from "./data-api-token.js";
import {
  CLEAR_HANDOFF, D32_COOKIE, D32_HANDOFF_COOKIE, accountKey, deviceCookie, normaliseEmail, readCookie,
  verifyDeviceCookie, verifyHandoff,
} from "./d32.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleSessionClaim(request, env, deps) {
  const res = await claim(request, env, deps);
  if (readCookie(request.headers.get("cookie"), D32_HANDOFF_COOKIE) !== null) res.headers.append("set-cookie", CLEAR_HANDOFF);
  return res;
}

async function issueTrustedDevice(request, env, current, res) {
  try {
    if (!env.D32_KEY_SECRET || !env.D32_DEVICE_SECRET) return;
    const cookies = request.headers.get("cookie");
    const raw = readCookie(cookies, D32_HANDOFF_COOKIE);
    const email = normaliseEmail(current?.user?.email);
    if (raw === null || !email) return;
    const acct = await accountKey(env, email);
    const h = await verifyHandoff(env, raw, acct, current.user.id);
    if (!h) return;                                                            // absent/expired/tampered/other account or user
    const td = await verifyDeviceCookie(env, readCookie(cookies, D32_COOKIE), acct);
    if (h.deviceValid && td?.deviceId !== h.deviceId) return;                  // device mismatch
    if (td && td.deviceId === h.deviceId && td.issuedAt >= h.issuedAt) return; // replay: already issued from it
    res.headers.append("set-cookie", await deviceCookie(env, acct, { deviceId: h.deviceId, issuedAt: h.issuedAt, epoch: h.epoch }));
  } catch { /* never fails the claim: the student simply has no trusted device this time */ }
}

async function claim(request, env, { runClaim, waitUntil = () => {} }) {
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "POST" });
  if (!isAllowedOrigin(request, env)) return json(403, { error: "forbidden_origin" });

  let current;
  let jwt = null;
  try {
    const res = await forwardToNeonAuth(request, env, "get-session", { method: "GET", body: undefined });
    current = res.ok ? await res.json() : null;
    // Neon Auth returns the Data API JWT for this session in `set-auth-jwt`
    // (@neondatabase/auth reads the same header). Handing it back here saves the
    // browser a separate /api/auth/token Worker request right after login.
    jwt = res.headers.get("set-auth-jwt");
  } catch {
    return json(503, { error: "auth_unavailable" });
  }
  const sessionId = current?.session?.id;
  const userId = current?.user?.id;
  if (!UUID.test(String(sessionId)) || !UUID.test(String(userId)) || current.session.userId !== userId) {
    return json(401, { error: "not_authenticated" });
  }

  let row;
  try {
    row = await runClaim(userId, sessionId, current.user.name ?? null);
  } catch {
    return json(503, { error: "claim_unavailable" }); // fail closed: no nonce, no access
  }

  switch (row?.status) {
    case "ok": {
      waitUntil(
        forwardToNeonAuth(request, env, "revoke-other-sessions", { method: "POST", body: "{}" }).catch(() => {}),
      );
      // D62-3: with Option A on, the Data API token is signed here, never Neon Auth's.
      const cfg = tokenConfig(env, request);
      const token = cfg ? await mintDataApiToken(cfg, userId) : jwt;
      const res = json(200, { status: "ok", nonce: row.nonce, ...(token ? { token } : {}) });
      await issueTrustedDevice(request, env, current, res);
      return res;
    }
    case "session_conflict":
      return json(409, { error: "session_conflict" });
    case "unverified":
      return json(403, { error: "email_not_verified" });
    case "suspended":
      return json(403, { error: "account_suspended" }); // D62-6: no nonce for a suspended account
    default:
      return json(401, { error: "not_authenticated" });
  }
}

/** Production claim runner: Neon SQL over HTTP (lib/neon-http.js), as `psu_worker`. */
export function neonClaimRunner(env, neon) {
  // Checked per call, inside handleSessionClaim's try: a missing secret must fail
  // closed as a 503, never as an unhandled 500 with a stack trace.
  return async (userId, sessionId, username) => {
    if (!env.NEON_WORKER_DATABASE_URL) throw new Error("NEON_WORKER_DATABASE_URL is not configured");
    const sql = neon(env.NEON_WORKER_DATABASE_URL);
    const rows = await sql.query(
      "SELECT status, nonce FROM app_private.claim_session($1::uuid, $2::uuid, $3)",
      [userId, sessionId, username],
    );
    return rows[0];
  };
}
