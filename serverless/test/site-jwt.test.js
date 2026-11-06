// D62 Data API investigation: merged JWKS (Neon Auth's live keys + the dev site key) and site-issued tokens.
// These tests prove our side only; whether the Neon Data API accepts the result is measured by the dev probe.
import { describe, expect, it, vi } from "vitest";
import { handleAuth0 } from "../lib/auth0-poc.js";
import { devSitePublicJwk, mergedJwks, mintSiteJwt } from "../lib/site-jwt.js";

const DEV = new Request("https://d62-auth0-poc.finance-psu-guide.pages.dev/api/auth0/jwks");
const PROD = new Request("https://financepsuguide.com/api/auth0/jwks");
const env = { NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth" };
const NEON_KEY = { kty: "OKP", crv: "Ed25519", x: "neonpublicx", kid: "neon-1", alg: "EdDSA" };
const neonJwks = (keys = [NEON_KEY], status = 200) => vi.fn(async () => new Response(JSON.stringify({ keys }), { status }));
const SUB = "11111111-1111-4111-8111-111111111111";

describe("mergedJwks", () => {
  it("serves Neon Auth's keys first, then the site key, public members only", async () => {
    const f = neonJwks([{ ...NEON_KEY, d: "must-never-be-served" }]);
    const { keys } = await mergedJwks(env, DEV, { fetchImpl: f });
    expect(f.mock.calls[0][0]).toBe(`${env.NEON_AUTH_BASE_URL}/.well-known/jwks.json`);
    expect(keys.map((k) => k.kid)).toEqual(["neon-1", devSitePublicJwk().kid]);
    expect(keys.some((k) => "d" in k)).toBe(false);
  });
  it("is off on the production host", async () => {
    expect(await mergedJwks(env, PROD, { fetchImpl: neonJwks() })).toBeNull();
    expect((await handleAuth0(PROD, env, "jwks", {})).status).toBe(404);
  });
  it("fails closed rather than serve only the site key (which would lock out every Neon Auth student)", async () => {
    await expect(mergedJwks(env, DEV, { fetchImpl: neonJwks([], 200) })).rejects.toThrow();
    await expect(mergedJwks(env, DEV, { fetchImpl: neonJwks([NEON_KEY], 503) })).rejects.toThrow();
    await expect(mergedJwks(env, DEV, { fetchImpl: neonJwks([{ ...NEON_KEY, kid: devSitePublicJwk().kid }]) })).rejects.toThrow(/collision/);
    expect((await handleAuth0(DEV, env, "jwks", { fetchImpl: neonJwks([], 200) })).status).toBe(503);
  });
  it("the route answers without any Auth0 configuration, cacheable for 5 minutes", async () => {
    const res = await handleAuth0(DEV, env, "jwks", { fetchImpl: neonJwks() });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
  });
  it("the committed dev key is public only", () => {
    expect(Object.keys(devSitePublicJwk()).sort()).toEqual(["alg", "crv", "kid", "kty", "use", "x"]);
  });
});

describe("mintSiteJwt", () => {
  async function keypair() {
    const k = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    return { priv: { ...(await crypto.subtle.exportKey("jwk", k.privateKey)), kid: "t1" }, pub: k.publicKey };
  }
  const decode = (t) => t.split(".").slice(0, 2).map((p) => JSON.parse(Buffer.from(p, "base64url").toString()));

  it("signs EdDSA with role authenticated, the given sub, iss, aud and a bounded exp", async () => {
    const { priv, pub } = await keypair();
    const t = await mintSiteJwt(priv, { iss: "https://d62.example", sub: SUB, aud: "psu", ttl: 300, now: 1000 });
    const [h, c] = decode(t);
    expect(h).toEqual({ alg: "EdDSA", typ: "JWT", kid: "t1" });
    expect(c).toMatchObject({ iss: "https://d62.example", sub: SUB, aud: "psu", role: "authenticated", iat: 1000, exp: 1300 });
    const [a, b, s] = t.split(".");
    expect(await crypto.subtle.verify({ name: "Ed25519" }, pub, Buffer.from(s, "base64url"), new TextEncoder().encode(`${a}.${b}`))).toBe(true);
  });
  it("refuses a non-uuid sub, an over-long or zero ttl, and a non-https issuer", async () => {
    const { priv } = await keypair();
    for (const o of [{ sub: "sms|abc" }, { ttl: 901 }, { ttl: 0 }, { iss: "http://x" }]) {
      await expect(mintSiteJwt(priv, { iss: "https://d62.example", sub: SUB, ...o })).rejects.toThrow();
    }
  });
  it("a caller cannot choose the role", async () => {
    const { priv } = await keypair();
    const t = await mintSiteJwt(priv, { iss: "https://d62.example", sub: SUB, role: "neondb_owner" });
    expect(decode(t)[1].role).toBe("authenticated");
  });
});
