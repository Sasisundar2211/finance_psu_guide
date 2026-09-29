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

export async function handleAuthProxy(request, env, pathParts) {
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
    return relayResponse(await forwardToNeonAuth(request, env, path, body !== undefined ? { body } : {}));
  } catch {
    return json(502, { error: "auth_unavailable" });
  }
}
