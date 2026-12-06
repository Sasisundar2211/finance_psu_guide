// Owner CMS Worker integration: the REAL adapters (lib/cms/neon-adapters.js) wired to
// the ported core, with only the network edges stubbed (Neon Auth get-session, SQL,
// R2 binding). Proves identity/nonce plumbing, error mapping, route scoping and R2
// prefix isolation. The database checks themselves are proven in db/tests/test_owner_cms.py.
import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { handleCms } from "../lib/cms/handler.js";
import { createR2Adapter, mapDbError } from "../lib/cms/neon-adapters.js";

const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const A = "44444444-4444-4444-8444-444444444444";
const CH = "55555555-5555-4555-8555-555555555555";
const SESSION = { user: { id: U }, session: { id: S, userId: U } };

function bucket() {
  const objects = new Map();
  return {
    objects,
    put: vi.fn(async (k, v) => { objects.set(k, v); }),
    get: vi.fn(async (k) => (objects.has(k) ? { body: "%PDF-1.7 bytes" } : null)),
    head: vi.fn(async (k) => (objects.has(k) ? {} : null)),
    delete: vi.fn(async (k) => { objects.delete(k); }),
  };
}

function setup({ session = SESSION, sqlImpl } = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    return sqlImpl ? sqlImpl(fn, params) : [{ r: fn === "cms_actor" ? U : {} }];
  });
  const fetchSession = vi.fn(async () => session);
  const env = { CMS_BUCKET: bucket(), CMS_R2_PREFIX: "dev" };
  const send = (path, { method = "GET", nonce = N, origin = ORIGIN, body, type,
                        cookie = "__Secure-neon-auth.session_token=tok.sig" } = {}) => {
    const headers = new Headers();
    if (cookie) headers.set("cookie", cookie);
    if (nonce) headers.set("x-psu-session", nonce);
    if (origin) headers.set("origin", origin);
    if (type) headers.set("content-type", type);
    return handleCms(new Request(ORIGIN + path, { method, headers, body }), env, { sql, fetchSession });
  };
  return { calls, sql, fetchSession, env, send };
}

const jsonPost = (body) => ({ method: "POST", type: "application/json", body: JSON.stringify(body) });
const pdfForm = (meta, bytes = "%PDF-1.7\n%%EOF") => {
  const fd = new FormData();
  fd.set("metadata", JSON.stringify(meta));
  fd.set("file", new File([bytes], "notes.pdf", { type: "application/pdf" }));
  return fd;
};
const upload = (t, meta) => {
  const req = new Request(ORIGIN + "/api/admin/assets", {
    method: "POST", body: pdfForm(meta), headers: { origin: ORIGIN, "x-psu-session": N },
  });
  return handleCms(req, t.env, { sql: t.sql, fetchSession: t.fetchSession });
};

describe("identity: Neon Auth session + current nonce, fail closed", () => {
  it("passes (user, session, nonce) from Neon Auth + header into every DB call", async () => {
    const t = setup();
    const res = await t.send("/api/admin/subjects", jsonPost({ title: "Accounts" }));
    expect(res.status).toBe(201);
    expect(t.calls.map((c) => c.fn)).toEqual(["cms_actor", "cms_create_subject"]);
    expect(t.calls[0].params).toEqual([U, S, N, true]);
    expect(t.calls[1].params.slice(0, 3)).toEqual([U, S, N]);
    expect(t.fetchSession).toHaveBeenCalledTimes(1); // once per request
  });

  it("missing or malformed x-psu-session → 401 before any auth or DB call", async () => {
    for (const nonce of [null, "not-a-uuid"]) {
      const t = setup();
      const res = await t.send("/api/admin/catalog", { nonce });
      expect(res.status).toBe(401);
      expect(t.fetchSession).not.toHaveBeenCalled();
      expect(t.sql).not.toHaveBeenCalled();
    }
  });

  it("no Neon Auth session (signed out / expired) → 401; only the nonce-only lookup runs", async () => {
    const t = setup({ session: null, sqlImpl: () => [{ r: false }] });
    expect((await t.send("/api/admin/catalog")).status).toBe(401);
    expect(t.calls).toEqual([{ fn: "cms_nonce_superseded", params: [N] }]); // no identity, no CMS function
  });

  // F1 (D20): the claim Worker revokes a displaced browser's cookie, so the nonce is the
  // only thing that tells "displaced" from "ended" (migration 0004).
  it("revoked cookie + superseded nonce → 409 SESSION_CONFLICT (not 'session ended')", async () => {
    const t = setup({ session: null, sqlImpl: (fn) => [{ r: fn === "cms_nonce_superseded" }] });
    for (const path of ["/api/admin/catalog", `/api/assets/${A}/pdf`, "/api/assets/readable"]) {
      const res = await t.send(path);
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe("SESSION_CONFLICT");
    }
    expect(t.calls.every((c) => c.fn === "cms_nonce_superseded")).toBe(true);
    expect(t.env.CMS_BUCKET.get).not.toHaveBeenCalled();
  });

  // R1: without a Neon Auth session cookie there is nothing to have been displaced; no DB call.
  it("no Neon Auth cookie (scripted caller, random nonce) → 401 with no DB call", async () => {
    for (const cookie of [null, "analytics=1", "x__Secure-neon-auth.session_token=forged"]) {
      const t = setup({ session: null, sqlImpl: () => [{ r: true }] });
      const res = await t.send("/api/assets/readable", { cookie });
      expect(res.status).toBe(401);
      expect(t.sql).not.toHaveBeenCalled();
    }
  });

  it("superseded-nonce lookup failing → still 401 (fail closed, no 500)", async () => {
    const t = setup({ session: null, sqlImpl: () => { throw new Error("neon down"); } });
    expect((await t.send("/api/admin/catalog")).status).toBe(401);
  });

  it("session belonging to another user id → 401", async () => {
    const t = setup({ session: { user: { id: U }, session: { id: S, userId: A } } });
    expect((await t.send("/api/admin/catalog")).status).toBe(401);
  });

  it("Neon Auth unreachable → 503, no DB call", async () => {
    const t = setup();
    t.fetchSession.mockRejectedValueOnce(new Error("down"));
    expect((await t.send("/api/admin/catalog")).status).toBe(503);
    expect(t.sql).not.toHaveBeenCalled();
  });

  it("cross-origin write → 403 before authentication", async () => {
    const t = setup();
    const res = await t.send("/api/admin/subjects", { ...jsonPost({ title: "x" }), origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(t.fetchSession).not.toHaveBeenCalled();
  });
});

describe("database decisions are mapped, never leaked", () => {
  const err = (code, message = "x") => Object.assign(new Error(message), { code });

  it.each([
    ["42501", 403, "FORBIDDEN"],
    ["PSU01", 409, "SESSION_CONFLICT"],
    ["28000", 401, "UNAUTHORIZED"],
  ])("owner gate %s → %i %s", async (code, status, error) => {
    const t = setup({ sqlImpl: () => { throw err(code); } });
    const res = await t.send("/api/admin/catalog");
    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(error);
  });

  it("PSU09 codes keep their meaning; unknown DB errors become a generic 500", async () => {
    expect(mapDbError(err("PSU09", "NOT_APPROVED")).code).toBe("NOT_APPROVED");
    expect(mapDbError(err("PSU09", "anything else")).code).toBe("CONFLICT");
    const t = setup({ sqlImpl: () => { throw err("XX000", "connection string postgres://secret"); } });
    const res = await t.send("/api/admin/catalog");
    expect(res.status).toBe(500);
    expect(await res.text()).not.toMatch(/postgres|secret/);
  });
});

describe("upload → private R2 under the dev prefix", () => {
  const meta = { title: "Partnership MCQs", kind: "MCQ_PDF", chapterId: CH };

  it("owner upload stores the File at dev/assets/<uuid>.pdf and records that key", async () => {
    const t = setup({ sqlImpl: (fn, p) => [{ r: fn === "cms_create_draft" ? JSON.parse(p[3]) : fn === "cms_exists" ? true : U }] });
    const res = await upload(t, meta);
    expect(res.status).toBe(201);
    const [key, body] = t.env.CMS_BUCKET.put.mock.calls[0];
    expect(key).toMatch(/^dev\/assets\/[0-9a-f-]{36}\.pdf$/);
    expect(body).toBeInstanceOf(File);
    const draft = JSON.parse(t.calls.find((c) => c.fn === "cms_create_draft").params[3]);
    expect(draft.storageKey).toBe(key);
    expect(key).toBe(`dev/assets/${draft.id}.pdf`);
  });

  it("non-owner upload → 403 and nothing written to R2", async () => {
    const t = setup({ sqlImpl: () => { throw Object.assign(new Error(), { code: "42501" }); } });
    expect((await upload(t, meta)).status).toBe(403);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
  });

  it("DB insert failure deletes the just-written object (no orphans)", async () => {
    const t = setup({ sqlImpl: (fn) => {
      if (fn === "cms_create_draft") throw Object.assign(new Error(), { code: "23514" });
      return [{ r: fn === "cms_exists" ? true : U }];
    } });
    expect((await upload(t, meta)).status).toBe(422);
    expect(t.env.CMS_BUCKET.delete).toHaveBeenCalledWith(t.env.CMS_BUCKET.put.mock.calls[0][0]);
    expect(t.env.CMS_BUCKET.objects.size).toBe(0);
  });
});

describe("R2 adapter isolation", () => {
  it("fails closed without a bucket or with an unknown prefix", () => {
    for (const env of [{}, { CMS_BUCKET: bucket() }, { CMS_BUCKET: bucket(), CMS_R2_PREFIX: "draft" }]) {
      expect(() => createR2Adapter(env).keyFor(A)).toThrow(/not configured/i);
    }
  });

  it("a dev adapter never reads or deletes another environment's object", async () => {
    const r2 = createR2Adapter({ CMS_BUCKET: bucket(), CMS_R2_PREFIX: "dev" });
    expect(() => r2.get(`prod/assets/${A}.pdf`)).toThrow();
    expect(() => r2.delete("dev/../prod/assets/x.pdf")).toThrow();
    expect(r2.keyFor(A)).toBe(`dev/assets/${A}.pdf`);
  });
});

describe("student PDF and public catalog", () => {
  it("readable key → PDF bytes, private and uncacheable", async () => {
    const t = setup({ sqlImpl: (fn) => [{ r: fn === "cms_student_asset_key" ? `dev/assets/${A}.pdf` : U }] });
    t.env.CMS_BUCKET.objects.set(`dev/assets/${A}.pdf`, "x");
    const res = await t.send(`/api/assets/${A}/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(t.calls.find((c) => c.fn === "cms_actor").params[3]).toBe(false); // student, not owner
  });

  it("draft / unentitled (NULL key) → 404; displaced session → 409", async () => {
    const t = setup({ sqlImpl: (fn) => [{ r: fn === "cms_student_asset_key" ? null : U }] });
    expect((await t.send(`/api/assets/${A}/pdf`)).status).toBe(404);
    const d = setup({ sqlImpl: () => { throw Object.assign(new Error(), { code: "PSU01" }); } });
    expect((await d.send(`/api/assets/${A}/pdf`)).status).toBe(409);
    expect(d.env.CMS_BUCKET.get).not.toHaveBeenCalled();
  });

  it("readable list: current student's ids only, same identity gate as the PDF route", async () => {
    const t = setup({ sqlImpl: (fn) => [{ r: fn === "cms_student_readable" ? [A] : U }] });
    const res = await t.send("/api/assets/readable");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([A]);
    expect(t.calls.map((c) => c.fn)).toEqual(["cms_actor", "cms_student_readable"]);
    expect(t.calls[0].params).toEqual([U, S, N, false]);
    expect(t.calls[1].params).toEqual([U, S, N]);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect((await setup().send("/api/assets/readable", { nonce: null })).status).toBe(401);
  });

  it("public catalog carries subject and chapter names for the library hierarchy (F4)", async () => {
    const row = { id: A, title: "T", kind: "MCQ_PDF", accessPolicy: "entitled", chapterId: CH, chapterTitle: "Partnership",
                  subjectId: U, subjectTitle: "Financial Accounting", storageKey: "dev/assets/x.pdf" };
    const t = setup({ sqlImpl: () => [{ r: [row] }] });
    const [out] = await (await t.send("/api/catalog", { nonce: null })).json();
    expect([out.subjectTitle, out.chapterTitle]).toEqual(["Financial Accounting", "Partnership"]);
    expect(out.storageKey).toBeUndefined();
  });

  it("public catalog needs no session and never returns keys or evidence", async () => {
    const row = { id: A, title: "T", kind: "MCQ_PDF", accessPolicy: "authenticated-free", chapterId: CH };
    const t = setup({ sqlImpl: () => [{ r: [row] }] });
    const res = await t.send("/api/catalog", { nonce: null });
    expect(res.status).toBe(200);
    expect(t.fetchSession).not.toHaveBeenCalled();
    expect(await res.text()).not.toMatch(/storageKey|dev\/assets|rightsEvidence/);
  });
});

describe("route scoping", () => {
  it("CMS routes sit beside, never over, /api/auth/* and /api/session/claim", () => {
    const dir = new URL("../functions/api/", import.meta.url);
    expect(readdirSync(dir).sort()).toEqual(["admin", "analytics", "announcements.js", "assets", "auth", "auth-webhooks", "blog", "catalog.js", "checkout", "courses.js", "home.js", "mock-tests.js", "prices.js", "razorpay", "reviews.js", "session", "thumbs"]);
    expect(existsSync(new URL("auth/[[path]].js", dir))).toBe(true);
    expect(existsSync(new URL("session/claim.js", dir))).toBe(true);
  });

  // 2026-10-23: /api/home was answered by the router but had no Pages mount, so cms-dev served the static 404 page.
  // Every exact public path the router answers must have its own functions/api/<name>.js mount.
  it("every exact public path in the CMS router is mounted as a Pages Function", () => {
    const http = readFileSync(new URL("../lib/cms/http.mjs", import.meta.url), "utf8");
    const paths = [...http.matchAll(/path === '(\/api\/[a-z0-9/-]+)'/g)].map((m) => m[1]);
    expect(paths).toEqual(expect.arrayContaining(["/api/catalog", "/api/announcements", "/api/home"]));
    for (const p of paths) {
      // Pages resolves an exact file, or an optional catch-all [[path]].js in the path's own or any ancestor directory.
      const parts = p.split("/").filter(Boolean);
      const catchAll = parts.some((_, i) => existsSync(new URL(`../functions/${parts.slice(0, i + 1).join("/")}/[[path]].js`, import.meta.url)));
      const mounted = existsSync(new URL(`../functions${p}.js`, import.meta.url)) || catchAll;
      expect(mounted, `${p} has no Pages Function mount`).toBe(true);
    }
  });
});

// 2026-10-23 hosted run: the owner was sent to "session ended" with a live cookie and nonce. The default session
// lookup turned ANY non-2xx Neon Auth answer into "no session" (401 → the browser drops its nonce and logs out),
// while auth-proxy.js documents that an unavailable Neon Auth must give the CMS a 503. Upstream 5xx / 429 = unavailable.
describe("default Neon Auth session lookup (neonAuthSession)", () => {
  const ORIGIN = "https://cms-dev.finance-psu-guide.pages.dev";
  const env = { NEON_AUTH_BASE_URL: "https://ep-x.neonauth.example.neon.tech/neondb/auth" };
  const ask = (upstream) => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream));
    const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig", "x-psu-session": "33333333-3333-4333-8333-333333333333" });
    return handleCms(new Request(`${ORIGIN}/api/admin/catalog`, { headers }), env, { sql: vi.fn(async () => [{ r: null }]) });
  };
  it.each([502, 503, 500, 429])("Neon Auth answering %i → 503 (try again), never a logout", async (status) => {
    const res = await ask(new Response("upstream", { status }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("AUTH_UNAVAILABLE");
    vi.unstubAllGlobals();
  });
  it("Neon Auth saying there is no session (200 null) is still 401", async () => {
    const res = await ask(new Response("null", { status: 200, headers: { "content-type": "application/json" } }));
    expect(res.status).toBe(401);
    vi.unstubAllGlobals();
  });
});
