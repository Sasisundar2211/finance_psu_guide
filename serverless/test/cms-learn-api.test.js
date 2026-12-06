// P2a: owner + public Worker routes for practice MCQs, mock tests and the blog (migration 0009;
// REQ-CMS-05/06/07/08, REQ-WEB-05, D22.1, D23, D25.2 item 4). Real adapters + router + service;
// only the network edges are stubbed (Neon Auth get-session, SQL, edge cache). The database rules
// themselves are proven in db/tests/test_0009_practice_mocks_blog.py.
import { describe, expect, it, vi } from "vitest";
import { handleCms } from "../lib/cms/handler.js";

const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const Q = "44444444-4444-4444-8444-444444444444";
const CH = "55555555-5555-4555-8555-555555555555";
const C = "66666666-6666-4666-8666-666666666666";
const M = "77777777-7777-4777-8777-777777777777";
const SESSION = { user: { id: U }, session: { id: S, userId: U } };

function setup({ results = {}, cache } = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U : {};
    if (r instanceof Error) throw r;
    return [{ r: typeof r === "function" ? r(params) : r }];
  });
  const env = { CMS_BUCKET: {}, CMS_R2_PREFIX: "dev" };
  const deps = { sql, fetchSession: vi.fn(async () => SESSION), cache, waitUntil: () => {} };
  const send = (path, { method = "GET", body, type, nonce = N, origin = ORIGIN } = {}) => {
    const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig" });
    if (nonce) headers.set("x-psu-session", nonce);
    if (origin) headers.set("origin", origin);
    if (type) headers.set("content-type", type);
    return handleCms(new Request(ORIGIN + path, { method, headers, body }), env, deps);
  };
  return { calls, send, fns: () => calls.map((c) => c.fn), params: (fn) => calls.find((c) => c.fn === fn)?.params };
}
const dbErr = (code, message = "x") => Object.assign(new Error(message), { code });
const J = (method, body) => ({ method, type: "application/json", body: JSON.stringify(body) });
const MCQ = { stem: "What is goodwill?", options: ["A", "B", "C", "D"], correctIndex: 1, explanation: "Because." };
const RULES = { title: "Mock 1", classification: "exam-wise", durationMinutes: 30, marksCorrect: 2, negativeMarks: 0.5,
  unansweredMarks: 0, maxAttempts: 2, resultVisibility: "on_submit", solutionVisibility: "never", closeAt: null };

const OWNER_ROUTES = [
  ["GET", `/api/admin/practice?chapterId=${CH}`],
  ["POST", "/api/admin/practice", { chapterId: CH, ...MCQ }],
  ["PATCH", `/api/admin/practice/${Q}`, { version: 1, stem: "Edited stem" }],
  ["POST", `/api/admin/practice/${Q}/state`, { version: 1, state: "published" }],
  ["DELETE", `/api/admin/practice/${Q}?version=1`],
  ["GET", "/api/admin/mocks"],
  ["POST", "/api/admin/mocks", RULES],
  ["POST", "/api/admin/mocks/import", { ...RULES, courseIds: [C], questions: [MCQ], publish: true }],   // D76-1
  ["GET", `/api/admin/mocks/${M}`],
  ["PATCH", `/api/admin/mocks/${M}`, { version: 1, durationMinutes: 45 }],
  ["POST", `/api/admin/mocks/${M}/status`, { version: 1, status: "published" }],
  ["POST", `/api/admin/mocks/${M}/courses`, { courseIds: [C] }],
  ["POST", `/api/admin/mocks/${M}/placement`, { subjectId: C, chapterId: CH }],   // D76-5
  // D85 Previous Papers subjects (migration 0034)
  ["POST", "/api/admin/paper-subjects", { title: "AAI" }],
  ["PATCH", `/api/admin/paper-subjects/${C}`, { title: "NMDC" }],
  ["DELETE", `/api/admin/paper-subjects/${C}`],
  ["POST", `/api/admin/resources/${Q}/paper-subject`, { version: 1, subjectId: C }],
  ["POST", `/api/admin/mocks/${M}/release`, { version: 1 }],
  ["POST", `/api/admin/mocks/${M}/questions`, MCQ],
  ["POST", `/api/admin/mocks/${M}/questions/order`, { ids: [Q] }],
  ["PATCH", `/api/admin/mock-questions/${Q}`, { stem: "Fixed" }],
  ["DELETE", `/api/admin/mock-questions/${Q}`],
  ["POST", `/api/admin/mocks/${M}/plans`, { validityDays: 30, pricePaise: 9900, onSale: true }],
  ["PATCH", `/api/admin/mock-plans/${Q}`, { version: 1, pricePaise: 19900 }],
  ["POST", `/api/admin/mock-plans/${Q}/archive`, { version: 1, archived: true }],
  ["GET", `/api/admin/students/${U}/mocks`],
  ["POST", `/api/admin/students/${U}/mock-access`, { action: "grant", mockId: M, reason: "Topper" }],
  ["GET", "/api/admin/blog"],
  ["POST", "/api/admin/blog", { title: "T", slug: "t", body: "B" }],
  ["PATCH", `/api/admin/blog/${Q}`, { version: 1, title: "T2" }],
  ["POST", `/api/admin/blog/${Q}/status`, { version: 1, status: "published" }],
  ["DELETE", `/api/admin/blog/${Q}?version=1`],
  // D36-1 announcements (migration 0015)
  ["GET", "/api/admin/announcements"],
  ["POST", "/api/admin/announcements", { title: "Exam notified", kind: "exam_update", shortMessage: "Apply now" }],
  ["PATCH", `/api/admin/announcements/${Q}`, { version: 1, priority: 50 }],
  ["POST", `/api/admin/announcements/${Q}/status`, { version: 1, status: "published" }],
  ["DELETE", `/api/admin/announcements/${Q}?version=1`],
  // D38 owner analytics + moderation (migration 0017)
  ["GET", "/api/admin/analytics?from=2026-10-01&to=2026-10-07"],
  ["POST", `/api/admin/reviews/${Q}/status`, { version: 1, status: "published" }],
  ["POST", `/api/admin/feedback/${Q}/status`, { version: 1, status: "RESOLVED" }],
];

describe("owner gate on every 0009 owner route", () => {
  it.each(OWNER_ROUTES)("%s %s → a student gets 403 and only the owner check runs", async (method, path, body) => {
    const t = setup({ results: { cms_actor: dbErr("42501") } });
    const res = await t.send(path, body ? J(method, body) : { method });
    expect(res.status).toBe(403);
    expect(t.fns()).toEqual(["cms_actor"]);
  });

  it.each(OWNER_ROUTES)("%s %s → no session nonce is 401 before any SQL", async (method, path, body) => {
    const t = setup();
    const res = await t.send(path, { ...(body ? J(method, body) : { method }), nonce: null });
    expect(res.status).toBe(401);
    expect(t.calls).toEqual([]);
  });

  it.each(OWNER_ROUTES.filter(([m]) => m !== "GET"))("%s %s → a cross-site write is refused (403) before any SQL", async (method, path, body) => {
    const t = setup();
    const res = await t.send(path, { ...(body ? J(method, body) : { method }), origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(t.calls).toEqual([]);
  });
});

describe("owner practice / mock / blog mapping", () => {
  it("practice create → 201 with the validated question; list answers the array", async () => {
    const t = setup({ results: { cms_create_practice: (p) => ({ id: Q, ...JSON.parse(p[3]) }), cms_practice_list: [] } });
    const res = await t.send("/api/admin/practice", J("POST", { chapterId: CH, ...MCQ, stem: "  What is goodwill?  " }));
    expect(res.status).toBe(201);
    expect(JSON.parse(t.params("cms_create_practice")[3])).toEqual({ chapterId: CH, ...MCQ });
    const list = await t.send(`/api/admin/practice?chapterId=${CH}`);
    expect(await list.json()).toEqual([]);
  });

  it.each([
    [{ ...MCQ, options: ["only"] }], [{ ...MCQ, options: ["a", " "] }], [{ ...MCQ, correctIndex: 4 }],
    [{ ...MCQ, explanation: "" }], [{ ...MCQ, stem: "ab" }], [{ ...MCQ, chapterId: "nope" }],
  ])("invalid practice question is a 422 before any content SQL (%#)", async (bad) => {
    const t = setup();
    const res = await t.send("/api/admin/practice", J("POST", { chapterId: CH, ...bad }));
    expect(res.status).toBe(422);
    expect(t.fns()).toEqual(["cms_actor"]);
  });

  it("mock create passes every per-test rule; invalid rules are 422", async () => {
    const t = setup({ results: { cms_create_mock: (p) => ({ id: M, ...JSON.parse(p[3]) }) } });
    expect((await t.send("/api/admin/mocks", J("POST", { ...RULES, courseIds: [C] }))).status).toBe(201);
    expect(JSON.parse(t.params("cms_create_mock")[3])).toEqual({ ...RULES, description: "", courseIds: [C] });
    for (const bad of [{ durationMinutes: 0 }, { marksCorrect: 0 }, { negativeMarks: -1 }, { maxAttempts: 0 },
                       { resultVisibility: "x" }, { solutionVisibility: "after_close", closeAt: null }, { marksCorrect: 0.333 }]) {
      const u = setup();
      expect((await u.send("/api/admin/mocks", J("POST", { ...RULES, ...bad }))).status, JSON.stringify(bad)).toBe(422);
    }
  });

  it("mock edit sends the id, the version and only the changed fields", async () => {
    const t = setup({ results: { cms_update_mock: {} } });
    expect((await t.send(`/api/admin/mocks/${M}`, J("PATCH", { version: 3, durationMinutes: 45, maxAttempts: null }))).status).toBe(200);
    expect(t.params("cms_update_mock").slice(3)).toEqual([M, 3, JSON.stringify({ durationMinutes: 45, maxAttempts: null })]);
    const u = setup();
    expect((await u.send(`/api/admin/mocks/${M}`, J("PATCH", { durationMinutes: 45 }))).status).toBe(422);  // no version
  });

  it("locked questions surface as a 409 with a plain message", async () => {
    const t = setup({ results: { cms_add_mock_question: dbErr("PSU09", "MOCK_HAS_ATTEMPTS") } });
    const res = await t.send(`/api/admin/mocks/${M}/questions`, J("POST", MCQ));
    expect(res.status).toBe(409);
    expect((await res.json()).message).toMatch(/already taken this test/);
  });

  it("blog slug must be lowercase-dash; delete passes the version from the query", async () => {
    for (const slug of ["Has Space", "UPPER", "-x", "a/b"]) {
      const t = setup();
      expect((await t.send("/api/admin/blog", J("POST", { title: "T", slug, body: "B" }))).status, slug).toBe(422);
    }
    const t = setup({ results: { cms_delete_blog: { deleted: true } } });
    expect((await t.send(`/api/admin/blog/${Q}?version=4`, { method: "DELETE" })).status).toBe(200);
    expect(t.params("cms_delete_blog").slice(3)).toEqual([Q, 4]);
  });

  it("mock access grant/revoke need a reason and a mock id", async () => {
    const t = setup({ results: { cms_grant_mock_access: {} } });
    expect((await t.send(`/api/admin/students/${U}/mock-access`, J("POST", { action: "grant", mockId: M, reason: "Topper" }))).status).toBe(200);
    expect(t.params("cms_grant_mock_access").slice(3)).toEqual([U, M, null, "Topper"]);
    const u = setup();
    expect((await u.send(`/api/admin/students/${U}/mock-access`, J("POST", { action: "grant", mockId: M, reason: "x" }))).status).toBe(422);
  });
});

describe("announcements + optional metadata mapping (D36, migration 0015)", () => {
  const ANN = { title: "  AAI JE Finance notified  ", kind: "exam_update", shortMessage: "Apply by 30 Nov", linkUrl: "/blog/" };

  it("create → 201 with trimmed fields and default priority 0; status/delete pass id + version", async () => {
    const t = setup({ results: { cms_create_announcement: (p) => ({ id: Q, ...JSON.parse(p[3]) }),
      cms_set_announcement_status: {}, cms_delete_announcement: { deleted: true } } });
    const res = await t.send("/api/admin/announcements", J("POST", ANN));
    expect(res.status).toBe(201);
    expect(JSON.parse(t.params("cms_create_announcement")[3])).toEqual(
      { title: "AAI JE Finance notified", kind: "exam_update", shortMessage: "Apply by 30 Nov", linkUrl: "/blog/", priority: 0 });
    expect((await t.send(`/api/admin/announcements/${Q}/status`, J("POST", { version: 3, status: "published" }))).status).toBe(200);
    expect(t.params("cms_set_announcement_status").slice(3)).toEqual([Q, 3, "published"]);
    expect((await t.send(`/api/admin/announcements/${Q}?version=4`, { method: "DELETE" })).status).toBe(200);
    expect(t.params("cms_delete_announcement").slice(3)).toEqual([Q, 4]);
  });

  it("refuses bad links, kinds, priorities, windows and statuses with 422 before any write", async () => {
    const bad = [{ linkUrl: "javascript:alert(1)" }, { linkUrl: "http://x.test" }, { linkUrl: "//evil.test" },
      { linkUrl: "/\\evil.test" }, { kind: "promo" }, { priority: 101 }, { priority: 1.5 }, { title: "" },
      { shortMessage: "x".repeat(281) }, { startsAt: "2026-10-09T00:00:00Z", expiresAt: "2026-10-08T00:00:00Z" },
      { startsAt: "not a date" }];
    for (const b of bad) {
      const t = setup();
      expect((await t.send("/api/admin/announcements", J("POST", { ...ANN, ...b }))).status, JSON.stringify(b)).toBe(422);
      expect(t.fns()).toEqual(["cms_actor"]);
    }
    const t = setup();
    expect((await t.send(`/api/admin/announcements/${Q}/status`, J("POST", { version: 1, status: "archived" }))).status).toBe(422);
  });

  it("an empty link clears it; https links pass", async () => {
    const t = setup({ results: { cms_update_announcement: (p) => JSON.parse(p[5]) } });
    await t.send(`/api/admin/announcements/${Q}`, J("PATCH", { version: 2, linkUrl: "" }));
    expect(JSON.parse(t.params("cms_update_announcement")[5])).toEqual({ linkUrl: null });
    const u = setup({ results: { cms_update_announcement: (p) => JSON.parse(p[5]) } });
    await u.send(`/api/admin/announcements/${Q}`, J("PATCH", { version: 2, linkUrl: "https://aai.aero/en/careers" }));
    expect(JSON.parse(u.params("cms_update_announcement")[5])).toEqual({ linkUrl: "https://aai.aero/en/careers" });
  });

  it("optional metadata reaches the SQL functions; blank = null; original price must exceed the price", async () => {
    const t = setup({ results: { cms_update_mock: {}, cms_update_blog: {}, cms_create_mock_plan: {} } });
    await t.send(`/api/admin/mocks/${M}`, J("PATCH", { version: 1, examPattern: " 100 Qs, 2 h ", highlights: "  " }));
    expect(JSON.parse(t.params("cms_update_mock")[5])).toEqual({ examPattern: "100 Qs, 2 h", highlights: null });
    await t.send(`/api/admin/blog/${Q}`, J("PATCH", { version: 1, category: "Recruitment" }));
    expect(JSON.parse(t.params("cms_update_blog")[5])).toEqual({ category: "Recruitment" });
    await t.send(`/api/admin/mocks/${M}/plans`, J("POST", { validityDays: 30, pricePaise: 9900, onSale: true, originalPricePaise: 14900 }));
    expect(JSON.parse(t.params("cms_create_mock_plan")[4])).toMatchObject({ pricePaise: 9900, originalPricePaise: 14900 });
    const u = setup();
    expect((await u.send(`/api/admin/mocks/${M}/plans`, J("POST", { validityDays: 30, pricePaise: 9900, onSale: true, originalPricePaise: 9900 }))).status).toBe(422);
  });

  it("GET /api/announcements is public, never cached (D76-3: a publish shows at once), needs no session and wraps the list", async () => {
    const t = setup({ results: { cms_public_announcements: [{ id: Q, title: "Exam notified", priority: 90 }] } });
    const res = await t.send("/api/announcements", { nonce: null });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(res.headers.get("x-psu-cache")).toBeNull();   // never put in the edge cache either
    expect(await res.json()).toEqual({ announcements: [{ id: Q, title: "Exam notified", priority: 90 }] });
    expect(t.fns()).toEqual(["cms_public_announcements"]);
    const empty = setup({ results: { cms_public_announcements: null } });
    expect(await (await empty.send("/api/announcements", { nonce: null })).json()).toEqual({ announcements: [] });
  });
});

describe("public mock-test and blog reads (D22.1)", () => {
  function memoryCache() {
    const store = new Map();
    return { store, match: vi.fn(async (k) => store.get(k.url)?.clone()), put: vi.fn(async (k, r) => { store.set(k.url, r); }) };
  }

  it("GET /api/mock-tests is public, short-cached and needs no session", async () => {
    const cache = memoryCache();
    const t = setup({ cache, results: { cms_public_mocks: { mocks: [{ id: M, title: "Mock 1" }] } } });
    const res = await t.send("/api/mock-tests", { nonce: null });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30, s-maxage=60");
    expect(await res.json()).toEqual({ mocks: [{ id: M, title: "Mock 1" }] });
    expect(t.fns()).toEqual(["cms_public_mocks"]);
    const again = await t.send("/api/mock-tests", { nonce: null });
    expect(again.headers.get("x-psu-cache")).toBe("hit");
    expect(t.fns()).toEqual(["cms_public_mocks"]);
  });

  it("GET /api/blog/<slug>: a published post; an unknown or unpublished slug is 404 and never cached", async () => {
    const cache = memoryCache();
    const t = setup({ cache, results: { cms_public_blog_post: (p) => (p[0] === "aai-2026" ? { slug: "aai-2026", body: "B" } : null) } });
    expect((await t.send("/api/blog/aai-2026", { nonce: null })).status).toBe(200);
    const miss = await t.send("/api/blog/unpublished-one", { nonce: null });
    expect(miss.status).toBe(404);
    expect(miss.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(cache.store.has(`${ORIGIN}/api/blog/unpublished-one`)).toBe(false);
    const n = t.calls.length;
    expect((await t.send("/api/blog/Bad%20Slug", { nonce: null })).status).toBe(404);
    expect(t.calls.length).toBe(n);  // refused before any SQL
  });

  it("GET /api/blog lists published posts", async () => {
    const t = setup({ results: { cms_public_blog_list: [{ slug: "a", title: "A" }] } });
    expect(await (await t.send("/api/blog", { nonce: null })).json()).toEqual([{ slug: "a", title: "A" }]);
  });
});

describe("D76-1 POST /api/admin/mocks/import: a whole test in one call (migration 0030)", () => {
  const body = (over = {}) => ({ ...RULES, maxAttempts: null, solutionVisibility: "on_submit", courseIds: [C], questions: [MCQ, { ...MCQ, stem: "Second" }], publish: true, ...over });
  it("validates every question like a hand-added one and sends rules, courses, questions and publish in ONE SQL call", async () => {
    const t = setup({ results: { cms_import_mock: { id: M, status: "published" } } });
    const res = await t.send("/api/admin/mocks/import", J("POST", body()));
    expect(res.status).toBe(201);
    expect(t.fns().filter((f) => f.startsWith("cms_") && f !== "cms_actor")).toEqual(["cms_import_mock"]);
    const [, , , json, publish] = t.params("cms_import_mock");
    const sent = JSON.parse(json);
    expect(publish).toBe(true);
    expect(sent).toMatchObject({ title: "Mock 1", maxAttempts: null, resultVisibility: "on_submit", solutionVisibility: "on_submit", courseIds: [C] });
    expect(sent.questions.map((q) => [q.stem, q.correctIndex])).toEqual([["What is goodwill?", 1], ["Second", 1]]);
    expect(sent).not.toHaveProperty("publish");
  });
  it("publish defaults to unpublished; 0 or more than 200 questions, or one invalid question, are refused before any SQL write", async () => {
    const t = setup({ results: { cms_import_mock: { id: M } } });
    await t.send("/api/admin/mocks/import", J("POST", body({ publish: "yes" })));
    expect(t.params("cms_import_mock")[4]).toBe(false);
    for (const bad of [{ questions: [] }, { questions: Array(201).fill(MCQ) }, { questions: [MCQ, { ...MCQ, correctIndex: 9 }] }, { questions: "x" }]) {
      const u = setup();
      const res = await u.send("/api/admin/mocks/import", J("POST", body(bad)));
      expect(res.status, JSON.stringify(bad).slice(0, 40)).toBe(422);
      expect(u.fns()).not.toContain("cms_import_mock");
    }
  });
  it("a database refusal (bad course, not owner) comes back as an error and nothing else is called", async () => {
    const t = setup({ results: { cms_import_mock: dbErr("23503") } });
    expect((await t.send("/api/admin/mocks/import", J("POST", body()))).status).toBe(404);
  });
});

describe("D76-5 Subject -> Chapter placement (migration 0031)", () => {
  it("placement route sends the ids (or null to clear) to cms_set_mock_placement", async () => {
    const t = setup({ results: { cms_set_mock_placement: { id: M } } });
    expect((await t.send(`/api/admin/mocks/${M}/placement`, J("POST", { subjectId: C, chapterId: CH }))).status).toBe(200);
    expect(t.params("cms_set_mock_placement").slice(3)).toEqual([M, C, CH]);
    const u = setup({ results: { cms_set_mock_placement: { id: M } } });
    await u.send(`/api/admin/mocks/${M}/placement`, J("POST", { subjectId: "", chapterId: null }));
    expect(u.params("cms_set_mock_placement").slice(3)).toEqual([M, null, null]);
  });
  it("a malformed id is refused, never silently dropped, on the route and on import", async () => {
    const t = setup();
    expect((await t.send(`/api/admin/mocks/${M}/placement`, J("POST", { subjectId: "Accounts" }))).status).toBe(422);
    expect(t.fns()).not.toContain("cms_set_mock_placement");
    const body = { ...RULES, courseIds: [C], questions: [MCQ], subjectId: C, chapterId: CH };
    const ok = setup({ results: { cms_import_mock: { id: M } } });
    await ok.send("/api/admin/mocks/import", J("POST", body));
    expect(JSON.parse(ok.params("cms_import_mock")[3])).toMatchObject({ subjectId: C, chapterId: CH });
    const bad = setup();
    expect((await bad.send("/api/admin/mocks/import", J("POST", { ...body, chapterId: "Chapter 1" }))).status).toBe(422);
    expect(bad.fns()).not.toContain("cms_import_mock");
  });
});

describe("D85 Previous Papers subjects (migration 0034)", () => {
  it("create / rename / reorder / delete / move reach their SQL functions with validated arguments", async () => {
    const t = setup({ results: { cms_create_paper_subject: { id: C, title: "AAI" } } });
    expect((await t.send("/api/admin/paper-subjects", J("POST", { title: "  AAI  " }))).status).toBe(201);
    expect(t.params("cms_create_paper_subject").slice(3)).toEqual(["AAI"]);
    const r = setup({ results: { cms_update_paper_subject: { id: C } } });
    expect((await r.send(`/api/admin/paper-subjects/${C}`, J("PATCH", { title: "AAI Junior Executive" }))).status).toBe(200);
    expect(r.params("cms_update_paper_subject").slice(3)).toEqual([C, "AAI Junior Executive", null]);
    const o = setup({ results: { cms_update_paper_subject: { id: C } } });
    await o.send(`/api/admin/paper-subjects/${C}`, J("PATCH", { sortOrder: 3 }));
    expect(o.params("cms_update_paper_subject").slice(3)).toEqual([C, null, 3]);
    const d = setup({ results: { cms_delete_paper_subject: { deleted: C, moved: 2 } } });
    expect(await (await d.send(`/api/admin/paper-subjects/${C}`, { method: "DELETE" })).json()).toEqual({ deleted: C, moved: 2 });
    expect(d.params("cms_delete_paper_subject").slice(3)).toEqual([C]);
    const m = setup({ results: { cms_set_paper_subject: { id: Q } } });
    expect((await m.send(`/api/admin/resources/${Q}/paper-subject`, J("POST", { version: 4, subjectId: C }))).status).toBe(200);
    expect(m.params("cms_set_paper_subject").slice(3)).toEqual([Q, 4, C]);
  });
  it("blank names, empty edits, bad ids and missing versions are refused before any SQL", async () => {
    for (const [method, path, body] of [
      ["POST", "/api/admin/paper-subjects", { title: "   " }],
      ["PATCH", `/api/admin/paper-subjects/${C}`, {}],
      ["PATCH", `/api/admin/paper-subjects/${C}`, { sortOrder: 1.5 }],
      ["POST", `/api/admin/resources/${Q}/paper-subject`, { version: 1, subjectId: "AAI" }],
      ["POST", `/api/admin/resources/${Q}/paper-subject`, { subjectId: C }],
    ]) {
      const t = setup();
      expect((await t.send(path, J(method, body))).status).toBe(422);
      expect(t.fns().filter((f) => f.includes("paper_subject"))).toEqual([]);
    }
  });
  it("the default subject refusal comes back in words the owner can act on", async () => {
    const t = setup({ results: { cms_delete_paper_subject: dbErr("PSU09", "DEFAULT_PAPER_SUBJECT") } });
    const res = await t.send(`/api/admin/paper-subjects/${C}`, { method: "DELETE" });
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain("Rename it instead");
  });
});
