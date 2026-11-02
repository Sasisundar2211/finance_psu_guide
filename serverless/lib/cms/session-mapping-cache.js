// D54 (proposed): reduces managed Neon Auth get-session calls, which are rate limited upstream (tasks/handover-2026-10-31/d53-load-test.md).
//
// What is remembered: the fact that one signed session cookie belongs to one user id and session id. That mapping never changes.
// What is NOT remembered, and stays a database check on every request (app_private.cms_actor): that the session row still
// exists, has not expired, is the user's active session, and matches the x-psu-session nonce. So sign-out, a newer login and
// expiry are refused by the database whether or not the mapping is cached.
// Revoking access therefore means deleting neon_auth.session rows or clearing the profile's session fields. Invalidation that leaves
// the row in place, such as rotating Neon Auth's signing secret, takes up to the TTL per isolate to reach a remembered cookie.
//
// Fails closed: an upstream 429, 5xx or timeout is thrown to the caller's 503 and is never cached, and neither is "no session".
// An expired entry is not used during an upstream failure. Only a SHA-256 of the cookie is kept, in this isolate's memory.
const COOKIE = /(?:^|;\s*)__Secure-neon-auth\.session_token=([^;]+)/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SESSION_MAPPING_TTL_MS = 10 * 60 * 1000;
export const SESSION_MAPPING_MAX = 5000;

async function keyOf(cookie) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cookie));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function withSessionMappingCache(fetchSession, { ttlMs = SESSION_MAPPING_TTL_MS, max = SESSION_MAPPING_MAX, now = Date.now, entries = new Map() } = {}) {
  return async function cachedSession(request, env) {
    const cookie = COOKIE.exec(request.headers.get("cookie") || "")?.[1];
    // No session cookie: nobody to look up. Answering here stops anonymous traffic spending the rate-limited upstream call.
    if (!cookie) return null;
    const key = await keyOf(cookie);
    const hit = entries.get(key);
    if (hit && hit.expires > now()) return { user: { id: hit.userId }, session: { id: hit.sessionId, userId: hit.userId } };
    entries.delete(key);
    const session = await fetchSession(request, env); // throws on 429/5xx/timeout: the caller answers 503
    const userId = session?.user?.id;
    const sessionId = session?.session?.id;
    // Remember only when the cookie is all upstream could have validated: not another credential or a verifier in the URL.
    const single = (request.headers.get("cookie") || "").split(";").filter((c) => c.trim().startsWith("__Secure-neon-auth.session_token=")).length === 1;
    const clean = single && !request.headers.has("authorization") && !new URL(request.url).search;
    if (clean && UUID.test(String(userId)) && UUID.test(String(sessionId)) && session.session.userId === userId) {
      if (entries.size >= max) entries.delete(entries.keys().next().value); // oldest first
      entries.set(key, { userId, sessionId, expires: now() + ttlMs });
    }
    return session;
  };
}
