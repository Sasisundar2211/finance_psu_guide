// D62: site-issued Data API tokens and the JWKS the Data API would trust (development investigation).
// The Neon Data API trusts ONE provider per branch (docs: data-api/manage). To keep every existing Neon Auth token valid
// while also accepting tokens this site signs for Auth0 students, an external provider can point at a JWKS that serves
// Neon Auth's live keys PLUS the site key. Whether the Data API then accepts both is what tools/d62 data_api_probe.mjs
// measures on the development branch. Never served on the production host.
//
// DEV key only: its private half lives in the owner's macOS Keychain (service psu-d62-dev-site-jwt), never in the repo.
// A production design would load the key from a Pages secret and rotate it; that is not built.
const DEV_SITE_PUBLIC_JWK = Object.freeze({"kty":"OKP","crv":"Ed25519","x":"Jgdb-taAma2h4FLEsjZzafVtzUXYxZgkCgSob9MSiho","kid":"psu-d62-dev-YrqiSZmvvLe6","alg":"EdDSA","use":"sig"});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TTL_S = 900;
const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64json = (o) => b64url(enc.encode(JSON.stringify(o)));

export const isProductionHost = (request) => /^(www\.)?financepsuguide\.com$/.test(new URL(request.url).hostname);
export const devSitePublicJwk = () => DEV_SITE_PUBLIC_JWK;

/** Neon Auth's live public keys + the site key, or null on the production host. Throws if Neon's keys are unavailable. */
export async function mergedJwks(env, request, { fetchImpl = fetch, siteKey = DEV_SITE_PUBLIC_JWK } = {}) {
  if (isProductionHost(request)) return null;
  const base = String(env.NEON_AUTH_BASE_URL || "").replace(/\/+$/, "");
  if (!base.startsWith("https://")) throw new Error("NEON_AUTH_BASE_URL is not configured");
  const res = await fetchImpl(`${base}/.well-known/jwks.json`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Neon Auth JWKS unavailable (${res.status})`);
  const neonKeys = ((await res.json()).keys || []).filter((k) => typeof k.kid === "string");
  if (neonKeys.length === 0) throw new Error("Neon Auth JWKS has no keys"); // never serve only the site key
  if (neonKeys.some((k) => k.kid === siteKey.kid)) throw new Error("kid collision with Neon Auth");
  const pub = ({ kty, crv, x, n, e, kid, alg, use }) => Object.fromEntries(Object.entries({ kty, crv, x, n, e, kid, alg, use }).filter(([, v]) => v !== undefined));
  return { keys: [...neonKeys.map(pub), pub(siteKey)] }; // public members only, even if a source sent more
}

/**
 * Sign a short-lived Data API token. role is always "authenticated" (never chosen by a caller), sub must be a principal
 * uuid, ttl at most 15 minutes. The x-psu-session nonce check in RLS still applies to every request.
 */
export async function mintSiteJwt(privateJwk, { iss, sub, aud, ttl = 300, now = Math.floor(Date.now() / 1000) }) {
  if (!UUID.test(String(sub))) throw new Error("sub must be a uuid");
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL_S) throw new Error("ttl out of range");
  if (typeof iss !== "string" || !iss.startsWith("https://")) throw new Error("iss must be an https origin");
  const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: privateJwk.x, d: privateJwk.d }, { name: "Ed25519" }, false, ["sign"]);
  const header = b64json({ alg: "EdDSA", typ: "JWT", kid: privateJwk.kid });
  const claims = { iss, sub, role: "authenticated", iat: now, exp: now + ttl, jti: crypto.randomUUID(), ...(aud ? { aud } : {}) };
  const body = b64json(claims);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, enc.encode(`${header}.${body}`)));
  return `${header}.${body}.${b64url(sig)}`;
}
