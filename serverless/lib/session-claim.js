// POST /api/session/claim — single active session (REQ-ACC-02/03, D20 via D31.2).
//
// 1. Neon Auth itself validates the caller's session cookie (get-session through
//    the same proxy rules), so this Worker never parses or trusts cookie contents.
// 2. app_private.claim_session() — run as the least-privilege `psu_worker` role
//    (D31.3) — re-checks that session in neon_auth.session and issues the nonce
//    only if it is not older than the currently claimed session.
// 3. On success, other sessions' tokens are revoked as defense in depth (D20
//    step 3); enforcement never depends on it.
import { forwardToNeonAuth, isAllowedOrigin, json } from "./auth-proxy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleSessionClaim(request, env, { runClaim, waitUntil = () => {} }) {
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
    case "ok":
      waitUntil(
        forwardToNeonAuth(request, env, "revoke-other-sessions", { method: "POST", body: "{}" }).catch(() => {}),
      );
      return json(200, { status: "ok", nonce: row.nonce, ...(jwt ? { token: jwt } : {}) });
    case "session_conflict":
      return json(409, { error: "session_conflict" });
    case "unverified":
      return json(403, { error: "email_not_verified" });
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
