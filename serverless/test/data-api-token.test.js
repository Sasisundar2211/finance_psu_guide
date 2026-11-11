// D62-3 Option A: Worker-signed Data API tokens. These prove our side only (claims, signature, gating, session checks);
// whether the Neon Data API accepts them is the separate hosted gate "Data API/RLS verification" (D62-8), not shown here.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AUDIENCE, handleDataApiToken, handleJwks, mintDataApiToken, tokenConfig } from "../lib/data-api-token.js";
import { handleSessionClaim } from "../lib/session-claim.js";

const DEV = "https://d62-poc.finance-psu-guide.pages.dev";
const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
let env, priv;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  priv = { ...(await crypto.subtle.exportKey("jwk", pair.privateKey)), kid: "psu-dev-test-01" };
  env = { DATA_API_TOKENS: "worker", DATA_API_JWT_PRIVATE_JWK: JSON.stringify(priv),
          NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth", ALLOWED_ORIGINS: "" };
});
afterEach(() => vi.unstubAllGlobals());

const at = (origin, path = "/api/auth/token", init) => new Request(`${origin}${path}`, init);
const part = (t, i) => JSON.parse(atob(t.split(".")[i].replace(/-/g, "+").replace(/_/g, "/")));
const live = async () => ({ user: { id: USER }, session: { id: SESSION, userId: USER } });

async function verifies(token, jwks) {
  const [h, p, s] = token.split(".");
  const key = await crypto.subtle.importKey("jwk", jwks.keys.find((k) => k.kid === part(token, 0).kid), { name: "Ed25519" }, false, ["verify"]);
  const sig = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return crypto.subtle.verify({ name: "Ed25519" }, key, sig, new TextEncoder().encode(`${h}.${p}`));
}

describe("tokenConfig: off unless explicitly on, never on production in this build", () => {
  it("off without DATA_API_TOKENS=worker, on financepsuguide.com/www, or with a malformed key", () => {
    expect(tokenConfig({ ...env, DATA_API_TOKENS: "" }, at(DEV))).toBeNull();
    expect(tokenConfig(env, at("https://financepsuguide.com"))).toBeNull();
    expect(tokenConfig(env, at("https://www.financepsuguide.com"))).toBeNull();
    for (const bad of ["", "{", JSON.stringify({ ...priv, crv: "P-256" }), JSON.stringify({ ...priv, d: undefined }),
                       JSON.stringify({ ...priv, kid: "x" }), JSON.stringify({ ...priv, x: "short" })]) {
      expect(tokenConfig({ ...env, DATA_API_JWT_PRIVATE_JWK: bad }, at(DEV))).toBeNull();
    }
    expect(tokenConfig(env, at(DEV))).toMatchObject({ iss: DEV, key: { kid: "psu-dev-test-01" } });
  });
});

describe("mintDataApiToken + JWKS", () => {
  it("signs exactly the D62-3 claims, verifiable with the published key, which carries no private member", async () => {
    const cfg = tokenConfig(env, at(DEV));
    const t = await mintDataApiToken(cfg, USER, 1_000_000);
    expect(part(t, 0)).toEqual({ alg: "EdDSA", typ: "JWT", kid: "psu-dev-test-01" });
    const c = part(t, 1);
    expect(c).toMatchObject({ iss: DEV, aud: AUDIENCE, sub: USER, role: "authenticated", iat: 1_000_000, exp: 1_000_300 });
    expect(c.jti).toMatch(/^[0-9a-f-]{36}$/);
    const res = handleJwks(at(DEV, "/api/session/jwks"), env);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const jwks = await res.json();
    expect(Object.keys(jwks.keys[0]).sort()).toEqual(["alg", "crv", "kid", "kty", "use", "x"]);
    expect(JSON.stringify(jwks)).not.toContain(priv.d);
    expect(await verifies(t, jwks)).toBe(true);
    expect(await verifies(t.slice(0, -2) + (t.endsWith("AA") ? "BB" : "AA"), jwks)).toBe(false);
  });
  it("refuses a sub that is not a principal uuid", async () => {
    await expect(mintDataApiToken(tokenConfig(env, at(DEV)), "owner")).rejects.toThrow();
  });
  it("JWKS is 404 when off and on production", () => {
    expect(handleJwks(at("https://financepsuguide.com", "/api/session/jwks"), env).status).toBe(404);
    expect(handleJwks(at(DEV, "/api/session/jwks"), {}).status).toBe(404);
  });
});

describe("GET /api/auth/token in Option A", () => {
  it("returns null when off, so Neon Auth answers exactly as before", async () => {
    expect(await handleDataApiToken(at(DEV), {}, { fetchSession: live })).toBeNull();
  });
  it("signs for the live session's user only", async () => {
    const res = await handleDataApiToken(at(DEV), env, { fetchSession: live });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(part((await res.json()).token, 1).sub).toBe(USER);
  });
  it("401 without a live session or with a session of another user; 503 when the provider is down", async () => {
    expect((await handleDataApiToken(at(DEV), env, { fetchSession: async () => null })).status).toBe(401);
    const other = async () => ({ user: { id: USER }, session: { id: SESSION, userId: "33333333-3333-4333-8333-333333333333" } });
    expect((await handleDataApiToken(at(DEV), env, { fetchSession: other })).status).toBe(401);
    expect((await handleDataApiToken(at(DEV), env, { fetchSession: async () => { throw new Error("down"); } })).status).toBe(503);
    expect((await handleDataApiToken(at(DEV, "/api/auth/token", { method: "POST" }), env, { fetchSession: live })).status).toBe(405);
  });
});

describe("POST /api/session/claim with Option A", () => {
  const claimReq = () => at(DEV, "/api/session/claim", { method: "POST", headers: { origin: DEV, "content-type": "application/json" } });
  const neonSession = () => vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ session: { id: SESSION, userId: USER }, user: { id: USER, name: "Asha" } }),
    { status: 200, headers: { "content-type": "application/json", "set-auth-jwt": "neon.jwt.passthrough" } })));

  it("returns a Worker-signed token, never Neon Auth's", async () => {
    neonSession();
    const res = await handleSessionClaim(claimReq(), env, { runClaim: async () => ({ status: "ok", nonce: "n-1" }), waitUntil: () => {} });
    const body = await res.json();
    expect(body.token).not.toBe("neon.jwt.passthrough");
    expect(part(body.token, 1)).toMatchObject({ sub: USER, aud: AUDIENCE });
  });
  it("a suspended account gets 403 account_suspended and no token", async () => {
    neonSession();
    const res = await handleSessionClaim(claimReq(), env, { runClaim: async () => ({ status: "suspended" }), waitUntil: () => {} });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "account_suspended" });
  });
});
