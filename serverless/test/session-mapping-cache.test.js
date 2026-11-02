import { describe, expect, it, vi } from "vitest";
import { withSessionMappingCache } from "../lib/cms/session-mapping-cache.js";

const U = "11111111-1111-4111-8111-111111111111", S = "22222222-2222-4222-8222-222222222222";
const live = { user: { id: U, email: "secret@example.com" }, session: { id: S, userId: U, token: "secret-token" } };
const req = (token = "tok.sig") => new Request("https://x/", { headers: { cookie: `other=1; __Secure-neon-auth.session_token=${token}` } });

describe("session mapping cache (D54)", () => {
  it("asks Neon Auth once for the same cookie, and returns only the ids afterwards", async () => {
    const f = vi.fn(async () => live); const c = withSessionMappingCache(f);
    expect(await c(req(), {})).toBe(live);
    expect(await c(req(), {})).toEqual({ user: { id: U }, session: { id: S, userId: U } });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("keeps cookies apart: another cookie never gets this session", async () => {
    const f = vi.fn(async (r) => (r.headers.get("cookie").includes("tok.sig") ? live : null)); const c = withSessionMappingCache(f);
    await c(req(), {});
    expect(await c(req("forged.sig"), {})).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("fails closed: an upstream 429 or 5xx is thrown, not cached, and the next call asks again", async () => {
    const f = vi.fn().mockRejectedValueOnce(new Error("Neon Auth unavailable (429)")).mockResolvedValueOnce(live); const c = withSessionMappingCache(f);
    await expect(c(req(), {})).rejects.toThrow(/429/);
    expect(await c(req(), {})).toBe(live);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("does not use an expired mapping during an upstream failure", async () => {
    let t = 0; const f = vi.fn().mockResolvedValueOnce(live).mockRejectedValueOnce(new Error("Neon Auth unavailable (429)")); const c = withSessionMappingCache(f, { ttlMs: 10, now: () => t });
    await c(req(), {}); t = 11;
    await expect(c(req(), {})).rejects.toThrow(/429/);
  });
  it("never caches no session or a malformed session", async () => {
    for (const bad of [null, {}, { user: { id: U }, session: { id: "x", userId: U } }, { user: { id: U }, session: { id: S, userId: "33333333-3333-4333-8333-333333333333" } }]) {
      const f = vi.fn(async () => bad); const c = withSessionMappingCache(f);
      await c(req(), {}); await c(req(), {});
      expect(f).toHaveBeenCalledTimes(2);
    }
  });
  it("passes through without a session cookie", async () => {
    const f = vi.fn(async () => null); const c = withSessionMappingCache(f);
    await c(new Request("https://x/"), {}); await c(new Request("https://x/"), {});
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("stores a hash and ids only: no cookie, token or email, and stays within its size limit", async () => {
    const entries = new Map(); const f = vi.fn(async () => live); const c = withSessionMappingCache(f, { entries, max: 2 });
    for (const t of ["a.s", "b.s", "c.s"]) await c(req(t), {});
    expect(entries.size).toBe(2);
    const stored = JSON.stringify([...entries]);
    for (const s of ["a.s", "c.s", "secret"]) expect(stored).not.toContain(s);
  });
});

describe("the database still decides on every request (D54)", () => {
  it("cms_actor checks the session row, expiry, active session and nonce", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(new URL("../db/migrations/0003_owner_cms.sql", import.meta.url), "utf8");
    const f = sql.slice(sql.indexOf("FUNCTION app_private.cms_actor"));
    expect(f).toMatch(/s\.id = p_session AND s\."userId" = p_user AND s\."expiresAt" > now\(\)/);
    expect(f).toMatch(/p\.active_session_id = p_session/);
    expect(f).toMatch(/p\.active_session_nonce = p_nonce/);
  });
  it("checkout keeps asking Neon Auth directly", async () => {
    const { readFileSync } = await import("node:fs");
    const checkout = readFileSync(new URL("../lib/checkout.js", import.meta.url), "utf8");
    expect(checkout).toMatch(/fetchSession: deps\.fetchSession \|\| neonAuthSession/);
    expect(checkout).not.toMatch(/session-mapping-cache/);
  });
});

describe("a remembered mapping keeps today's answers (D54)", () => {
  const N = "44444444-4444-4444-8444-444444444444";
  const request = () => new Request("https://x/api/assets/readable", { headers: { "x-psu-session": N, cookie: "__Secure-neon-auth.session_token=tok.sig" } });
  const run = async (superseded) => {
    const { createCmsAdapters } = await import("../lib/cms/neon-adapters.js");
    const seen = [];
    const sql = vi.fn(async (text) => {
      seen.push(text);
      if (text.includes("cms_nonce_superseded")) return [{ r: superseded }];
      throw Object.assign(new Error("no live session"), { code: "28000" });
    });
    const a = createCmsAdapters(request(), {}, { sql, fetchSession: async () => ({ user: { id: U }, session: { id: S, userId: U } }) });
    const out = await a.identity.requireStudent().catch((e) => e);
    return { out, seen };
  };
  it("a displaced session answers 409, as it does without the cache", async () => {
    const { out, seen } = await run(true);
    expect([out.status, out.code]).toEqual([409, "SESSION_CONFLICT"]);
    expect(seen.some((t) => t.includes("cms_actor"))).toBe(true);
  });
  it("a signed-out or expired session answers 401", async () => {
    const { out } = await run(false);
    expect([out.status, out.code]).toEqual([401, "UNAUTHORIZED"]);
  });
});

