// Auth0 Authentication API client for the D62 proof of concept (no SDK: fetch + WebCrypto only).
// Auth0 generates, delivers (through the MSG91 Action) and checks every OTP; this module only starts the flow,
// exchanges the result for an ID token, and verifies that token (RS256 against the tenant's JWKS; iss, aud, exp,
// iat, nonce). Documented endpoints:
//   POST /passwordless/start  {client_id, client_secret, connection: "sms", phone_number, send: "code"}
//   POST /oauth/token         grant_type http://auth0.com/oauth/grant-type/passwordless/otp, realm "sms"
//   GET  /authorize + POST /oauth/token (authorization_code + PKCE S256) for Google (connection google-oauth2)
// https://auth0.com/docs/authenticate/passwordless/implement-login/embedded-login/relevant-api-endpoints
const TIMEOUT_MS = 10_000;
const SKEW_S = 60;
const enc = new TextEncoder();

export const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromB64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));

export class Auth0Error extends Error {
  constructor(kind, status) {
    super(kind);
    this.kind = kind; // "invalid_otp" | "rejected" | "unavailable" | "bad_token"
    this.status = status;
  }
}

/**
 * The PoC configuration, or null when it is off. It is never on for the production host, whatever the variables say.
 * Vars: AUTH0_POC=on, AUTH0_POC_HOST (the one preview host), AUTH0_DOMAIN (tenant host, no scheme), AUTH0_CLIENT_ID;
 * secret: AUTH0_CLIENT_SECRET.
 */
export function auth0Config(env, request) {
  if (env.AUTH0_POC !== "on") return null;
  const host = new URL(request.url).hostname;
  if (host === "financepsuguide.com" || host === "www.financepsuguide.com") return null;
  // Pages has one Preview environment for every alias (cms-dev, d61-rc, …): only the named alias host may use the PoC.
  if (!env.AUTH0_POC_HOST || host !== String(env.AUTH0_POC_HOST)) return null;
  const domain = String(env.AUTH0_DOMAIN || "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain) || !env.AUTH0_CLIENT_ID || !env.AUTH0_CLIENT_SECRET) return null;
  return { domain, issuer: `https://${domain}/`, clientId: String(env.AUTH0_CLIENT_ID), clientSecret: String(env.AUTH0_CLIENT_SECRET) };
}

async function post(cfg, path, body, fetchImpl) {
  let res;
  try {
    res = await fetchImpl(`https://${cfg.domain}${path}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Auth0Error("unavailable", 503);
  }
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

/** Ask Auth0 to send an SMS code. Any refusal is reported without Auth0's text (it can name the number). */
export async function passwordlessStart(cfg, phone, fetchImpl = fetch) {
  const { res } = await post(cfg, "/passwordless/start", {
    client_id: cfg.clientId, client_secret: cfg.clientSecret, connection: "sms", phone_number: phone, send: "code",
  }, fetchImpl);
  if (res.status === 429) throw new Auth0Error("rejected", 429);
  if (res.status >= 500) throw new Auth0Error("unavailable", 503);
  if (!res.ok) throw new Auth0Error("rejected", 400);
}

/** Exchange phone + code for an ID token. Wrong, expired or reused codes → invalid_otp (Auth0 decides). */
export async function passwordlessVerify(cfg, phone, code, fetchImpl = fetch) {
  const { res, data } = await post(cfg, "/oauth/token", {
    grant_type: "http://auth0.com/oauth/grant-type/passwordless/otp", client_id: cfg.clientId,
    client_secret: cfg.clientSecret, username: phone, otp: code, realm: "sms", scope: "openid phone",
  }, fetchImpl);
  if (res.status >= 500) throw new Auth0Error("unavailable", 503);
  if (res.status === 429) throw new Auth0Error("rejected", 429);
  if (!res.ok) throw new Auth0Error(data?.error === "invalid_grant" || res.status === 403 ? "invalid_otp" : "rejected", 400);
  if (typeof data.id_token !== "string") throw new Auth0Error("bad_token", 502);
  return data.id_token;
}

export function authorizeUrl(cfg, { redirectUri, state, nonce, challenge }) {
  const q = new URLSearchParams({
    response_type: "code", client_id: cfg.clientId, redirect_uri: redirectUri, scope: "openid email profile",
    connection: "google-oauth2", state, nonce, code_challenge: challenge, code_challenge_method: "S256",
  });
  return `https://${cfg.domain}/authorize?${q}`;
}

export async function exchangeCode(cfg, { code, verifier, redirectUri }, fetchImpl = fetch) {
  const { res, data } = await post(cfg, "/oauth/token", {
    grant_type: "authorization_code", client_id: cfg.clientId, client_secret: cfg.clientSecret,
    code, code_verifier: verifier, redirect_uri: redirectUri,
  }, fetchImpl);
  if (res.status >= 500) throw new Auth0Error("unavailable", 503);
  if (!res.ok || typeof data.id_token !== "string") throw new Auth0Error("rejected", 400);
  return data.id_token;
}

export const pkceChallenge = async (verifier) => b64url(await sha256(verifier));

const jwksCache = new Map(); // domain → { at, keys }
export async function defaultFetchJwks(cfg, fetchImpl = fetch) {
  const res = await fetchImpl(`https://${cfg.domain}/.well-known/jwks.json`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Auth0Error("unavailable", 503);
  return (await res.json()).keys || [];
}

/**
 * Verify an Auth0 ID token and return its claims. RS256 only; the key comes from the tenant JWKS by kid (refetched once
 * for an unknown kid). Checks iss, aud (and azp when aud is a list), exp, iat and, when given, nonce.
 */
export async function verifyIdToken(cfg, token, { nonce, now = Date.now() / 1000, fetchJwks = defaultFetchJwks } = {}) {
  const parts = String(token).split(".");
  if (parts.length !== 3) throw new Auth0Error("bad_token", 401);
  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
  } catch {
    throw new Auth0Error("bad_token", 401);
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Auth0Error("bad_token", 401);

  const keyFor = async (fresh) => {
    let entry = jwksCache.get(cfg.domain);
    if (fresh || !entry || now - entry.at > 3600) {
      entry = { at: now, keys: await fetchJwks(cfg) };
      jwksCache.set(cfg.domain, entry);
    }
    return entry.keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  };
  const jwk = (await keyFor(false)) || (await keyFor(true));
  if (!jwk) throw new Auth0Error("bad_token", 401);
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Auth0Error("bad_token", 401);

  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== cfg.issuer || !aud.includes(cfg.clientId) || (aud.length > 1 && claims.azp !== cfg.clientId)) {
    throw new Auth0Error("bad_token", 401);
  }
  if (!Number.isFinite(claims.exp) || claims.exp < now - SKEW_S) throw new Auth0Error("bad_token", 401);
  if (!Number.isFinite(claims.iat) || claims.iat > now + SKEW_S) throw new Auth0Error("bad_token", 401);
  if (nonce !== undefined && claims.nonce !== nonce) throw new Auth0Error("bad_token", 401);
  if (typeof claims.sub !== "string") throw new Auth0Error("bad_token", 401);
  return claims;
}

export function _resetJwksCache() { jwksCache.clear(); }
