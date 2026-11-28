// C1: owner CMS Worker API for migration 0008 (REQ-CMS-01..04, 07, 08, 09; D22.1, D25.2).
// Real adapters + router + service; only the network edges are stubbed (Neon Auth get-session,
// SQL, R2 binding, edge cache). The database rules themselves are proven in
// db/tests/test_0008_cms_content.py; here we prove the Worker's own duties: owner gate before
// any byte is read, content-signature checks, server-generated keys, the replacement order
// (store new → switch → never touch the old object), cleanup on failure, cache headers.
import { describe, expect, it, vi } from "vitest";
import { handleCms } from "../lib/cms/handler.js";
import { mapDbError } from "../lib/cms/neon-adapters.js";

const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const A = "44444444-4444-4444-8444-444444444444";
const CH = "55555555-5555-4555-8555-555555555555";
const C = "66666666-6666-4666-8666-666666666666";
const IMG = "77777777-7777-4777-8777-777777777777";
const SESSION = { user: { id: U }, session: { id: S, userId: U } };
const PDF = "%PDF-1.7\nhello\n%%EOF";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70]);
const WEBP = new Uint8Array([...new TextEncoder().encode("RIFF"), 4, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8 ")]);

function bucket() {
  const objects = new Map();
  return {
    objects,
    put: vi.fn(async (k, v) => { objects.set(k, v); }),
    get: vi.fn(async (k) => (objects.has(k) ? { body: objects.get(k) } : null)),
    head: vi.fn(async (k) => (objects.has(k) ? {} : null)),
    delete: vi.fn(async (k) => { objects.delete(k); }),
  };
}

/** results: { fnName: value | (params) => value | Error } ; cms_actor defaults to the owner. */
function setup({ session = SESSION, results = {}, cache } = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U : {};
    if (r instanceof Error) throw r;
    return [{ r: typeof r === "function" ? r(params) : r }];
  });
  const fetchSession = vi.fn(async () => session);
  const env = { CMS_BUCKET: bucket(), CMS_R2_PREFIX: "dev" };
  const waits = [];
  const deps = { sql, fetchSession, cache, waitUntil: (p) => waits.push(p) };
  const send = (path, { method = "GET", nonce = N, origin = ORIGIN, body, type,
                        cookie = "__Secure-neon-auth.session_token=tok.sig" } = {}) => {
    const headers = new Headers();
    if (cookie) headers.set("cookie", cookie);
    if (nonce) headers.set("x-psu-session", nonce);
    if (origin) headers.set("origin", origin);
    if (type) headers.set("content-type", type);
    return handleCms(new Request(ORIGIN + path, { method, headers, body }), env, deps);
  };
  const fns = () => calls.map((c) => c.fn);
  const params = (fn) => calls.find((c) => c.fn === fn)?.params;
  return { calls, sql, fetchSession, env, send, fns, params, waits };
}

const dbErr = (code, message = "x") => Object.assign(new Error(message), { code });
const jsonBody = (method, body) => ({ method, type: "application/json", body: JSON.stringify(body) });
const form = (meta, bytes = PDF, name = "notes.pdf", type = "application/pdf") => {
  const fd = new FormData();
  fd.set("metadata", JSON.stringify(meta));
  if (bytes !== null) fd.set("file", new File([bytes], name, { type }));
  return { method: "POST", body: fd };
};
const RIGHTS = { licenseKind: "owned", evidence: "Written by our faculty, ref F-7", attest: true };
const OLD_KEY = `dev/assets/${A}/88888888-8888-4888-8888-888888888888.pdf`;

describe("owner gate on every new owner route (REQ-CMS-09)", () => {
  const routes = [
    ["GET", `/api/admin/courses/${C}`],
    ["PATCH", `/api/admin/courses/${C}`, { version: 1, title: "X" }],
    ["POST", `/api/admin/courses/${C}/status`, { version: 1, status: "published" }],
    ["POST", `/api/admin/courses/${C}/subjects/${CH}`, {}],
    ["DELETE", `/api/admin/courses/${C}/subjects/${CH}`],
    ["POST", `/api/admin/courses/${C}/plans`, { validityDays: 30, pricePaise: 9900, onSale: true }],
    ["PATCH", `/api/admin/plans/${A}`, { version: 1, pricePaise: 100 }],
    ["POST", `/api/admin/plans/${A}/archive`, { version: 1, archived: true }],
    ["PATCH", `/api/admin/subjects/${CH}`, { title: "S" }],
    ["PATCH", `/api/admin/chapters/${CH}`, { title: "C" }],
    ["POST", `/api/admin/chapters/${CH}/archive`, { archived: true }],
    ["DELETE", `/api/admin/subjects/${CH}`],
    ["POST", "/api/admin/reorder", { kind: "chapters", parentId: CH, ids: [A] }],
    ["PATCH", `/api/admin/resources/${A}`, { version: 1, title: "T" }],
    ["GET", `/api/admin/resources/${A}/versions`],
    ["POST", `/api/admin/resources/${A}/restore`, { version: 1, objectId: IMG, ...RIGHTS }],
    ["POST", `/api/admin/resources/${A}/archive`, { version: 1, archived: true }],
    ["POST", `/api/admin/resources/${A}/publish`, { version: 1, accessPolicy: "entitled", editorialApproved: true, ...RIGHTS }],
    ["DELETE", `/api/admin/resources/${A}?version=1`],
    ["GET", "/api/admin/students?q=ab"],
    ["GET", `/api/admin/students/${U}`],
    ["POST", `/api/admin/students/${U}/access`, { action: "grant", courseId: C, reason: "Scholarship" }],
    ["GET", "/api/admin/student-directory?filter=today"],
    ["GET", `/api/admin/students/${U}/details`],
  ];

  it.each(routes)("%s %s → student gets 403 and only the owner check runs", async (method, path, body) => {
    const t = setup({ results: { cms_actor: dbErr("42501") } });
    const res = await t.send(path, body ? jsonBody(method, body) : { method });
    expect(res.status).toBe(403);
    expect(t.fns()).toEqual(["cms_actor"]);
    expect(t.params("cms_actor")).toEqual([U, S, N, true]);
  });

  it("uploads (resource, replacement, thumbnail) are refused before the body is parsed", async () => {
    for (const path of ["/api/admin/resources", `/api/admin/resources/${A}/replace`, `/api/admin/courses/${C}/thumbnail`]) {
      const t = setup({ results: { cms_actor: dbErr("42501") } });
      expect((await t.send(path, form({ version: 1 }))).status).toBe(403);
      expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
    }
  });
});

describe("new resource upload (REQ-CMS-03/04, D25.2)", () => {
  const create = (t, meta, ...rest) => t.send("/api/admin/resources", form(meta, ...rest));
  const echo = (p) => ({ ...JSON.parse(p[3]), state: "draft" });

  it("stores the PDF at <env>/assets/<id>/<objectId>.pdf with its SHA-256; default access Entitled", async () => {
    const t = setup({ results: { cms_create_resource: echo } });
    const res = await create(t, { title: "Partnership notes", kind: "STUDY_PDF", chapterId: CH, description: "d" });
    expect(res.status).toBe(201);
    const [key, body] = t.env.CMS_BUCKET.put.mock.calls[0];
    const sent = JSON.parse(t.params("cms_create_resource")[3]);
    expect(key).toBe(`dev/assets/${sent.id}/${sent.objectId}.pdf`);
    expect(sent.storageKey).toBe(key);
    expect(body).toBeInstanceOf(File);
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(PDF))).toString("hex");
    expect(sent.sha256).toBe(digest);
    expect(sent.accessPolicy).toBe("entitled");
    expect(sent.byteSize).toBe(PDF.length);
  });

  it("a previous paper needs only its name; optional fields pass through, nothing is invented", async () => {
    const t = setup({ results: { cms_create_resource: echo } });
    expect((await create(t, { title: "SPMCIL 2019", kind: "PAPER_PDF" })).status).toBe(201);
    const sent = JSON.parse(t.params("cms_create_resource")[3]);
    expect(sent.paper).toEqual({ paperNumber: null, company: "", roleOrExam: "", year: null, examDate: null });
    expect(sent.chapterId).toBeNull();
  });

  it("RC6.2: a chapter-wise MCQ e-book (MCQ_PDF) is a current chapter resource type", async () => {
    const t = setup({ results: { cms_create_resource: echo } });
    expect((await create(t, { title: "Topic 3 — Income Tax", kind: "MCQ_PDF", chapterId: CH })).status).toBe(201);
    expect(JSON.parse(t.params("cms_create_resource")[3])).toMatchObject({ kind: "MCQ_PDF", chapterId: CH, accessPolicy: "entitled" });
  });

  it.each([
    [{ title: "x", kind: "MCQ_PDF" }, "MCQ e-book without a chapter"],
    [{ title: "x", kind: "STUDY_PDF" }, "chapter-bound type without a chapter"],
    [{ title: "", kind: "OTHER_PDF" }, "empty title"],
    [{ title: "x", kind: "VIDEO" }, "unknown type"],
    [{ title: "x", kind: "OTHER_PDF", accessPolicy: "everyone" }, "unknown access policy"],
    [{ title: "x", kind: "PAPER_PDF", paper: { year: 1800 } }, "impossible year"],
    [{ title: "x", kind: "PAPER_PDF", paper: { examDate: "31-12-2019" } }, "bad exam date"],
  ])("%j is refused (%s) and nothing is stored", async (meta) => {
    const t = setup();
    expect((await create(t, meta)).status).toBe(422);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
  });

  it("content signature decides, not the name: a renamed PNG is not a PDF", async () => {
    const t = setup();
    const res = await create(t, { title: "x", kind: "OTHER_PDF" }, PNG, "fake.pdf");
    expect(res.status).toBe(422);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
  });

  it("a database refusal deletes the object it just stored", async () => {
    const t = setup({ results: { cms_create_resource: dbErr("23514") } });
    expect((await create(t, { title: "x", kind: "OTHER_PDF" })).status).toBe(422);
    const key = t.env.CMS_BUCKET.put.mock.calls[0][0];
    expect(t.env.CMS_BUCKET.delete).toHaveBeenCalledWith(key);
    expect(t.env.CMS_BUCKET.objects.size).toBe(0);
  });
});

describe("file replacement (D25.2 item 1)", () => {
  const asset = { id: A, version: 3, state: "published", storageKey: OLD_KEY, kind: "STUDY_PDF" };
  const replace = (t, meta, ...rest) => t.send(`/api/admin/resources/${A}/replace`, form(meta, ...rest));

  function withOld(results) {
    const t = setup({ results: { cms_get_asset: asset, ...results } });
    t.env.CMS_BUCKET.objects.set(OLD_KEY, "old bytes");
    return t;
  }

  it("validates, stores under a NEW key, then switches; the old object is never written or deleted", async () => {
    const t = withOld({ cms_replace_file: (p) => ({ ...asset, version: 4, sent: JSON.parse(p[5]) }) });
    const res = await replace(t, { version: 3, ...RIGHTS });
    expect(res.status).toBe(200);
    const [key] = t.env.CMS_BUCKET.put.mock.calls[0];
    const sent = JSON.parse(t.params("cms_replace_file")[5]);
    expect(key).toBe(`dev/assets/${A}/${sent.objectId}.pdf`);
    expect(key).not.toBe(OLD_KEY);
    expect(t.params("cms_replace_file")[4]).toBe(3); // the version the owner saw
    expect([sent.licenseKind, sent.attest]).toEqual(["owned", true]);
    expect(t.env.CMS_BUCKET.objects.get(OLD_KEY)).toBe("old bytes");
    expect(t.env.CMS_BUCKET.delete).not.toHaveBeenCalled();
    expect(t.fns().indexOf("cms_replace_file")).toBeGreaterThan(t.fns().indexOf("cms_get_asset"));
  });

  it.each([
    [{ version: 3, ...RIGHTS, attest: false }],
    [{ version: 3, ...RIGHTS, evidence: "short" }],
    [{ version: 3, ...RIGHTS, licenseKind: "found-online" }],
    [{ ...RIGHTS }],
  ])("missing rights re-confirmation or version %j → 422 before any byte is stored", async (meta) => {
    const t = withOld({});
    expect((await replace(t, meta)).status).toBe(422);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
    expect(t.sql.mock.calls.some(([q]) => q.includes("cms_replace_file"))).toBe(false);
  });

  it("an invalid replacement file leaves everything untouched", async () => {
    const t = withOld({});
    expect((await replace(t, { version: 3, ...RIGHTS }, "not a pdf at all")).status).toBe(422);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
    expect(t.env.CMS_BUCKET.objects.get(OLD_KEY)).toBe("old bytes");
  });

  it("a failed switch (stale version) deletes only the new object; the published file stays", async () => {
    const t = withOld({ cms_replace_file: dbErr("PSU09", "CONFLICT") });
    const res = await replace(t, { version: 3, ...RIGHTS });
    expect(res.status).toBe(409);
    const newKey = t.env.CMS_BUCKET.put.mock.calls[0][0];
    expect(t.env.CMS_BUCKET.delete.mock.calls).toEqual([[newKey]]);
    expect(t.env.CMS_BUCKET.objects.get(OLD_KEY)).toBe("old bytes");
  });

  it("unknown resource → 404, nothing stored", async () => {
    const t = setup({ results: { cms_get_asset: null } });
    expect((await replace(t, { version: 3, ...RIGHTS })).status).toBe(404);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
  });
});

describe("delete, publish with rights, versions", () => {
  it("delete: DB decides first, then the returned private objects are removed", async () => {
    const keys = [OLD_KEY];
    const t = setup({ results: { cms_delete_asset: { deleted: true, storageKeys: keys } } });
    t.env.CMS_BUCKET.objects.set(OLD_KEY, "x");
    const res = await t.send(`/api/admin/resources/${A}?version=2`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true, filesRemoved: 1, filesLeft: 0 });
    expect(t.params("cms_delete_asset").slice(3)).toEqual([A, 2]);
    expect(t.env.CMS_BUCKET.objects.size).toBe(0);
  });

  it("delete refused by the database (ever published) removes nothing", async () => {
    const t = setup({ results: { cms_delete_asset: dbErr("PSU09", "EVER_PUBLISHED") } });
    t.env.CMS_BUCKET.objects.set(OLD_KEY, "x");
    const res = await t.send(`/api/admin/resources/${A}?version=2`, { method: "DELETE" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("EVER_PUBLISHED");
    expect(t.env.CMS_BUCKET.delete).not.toHaveBeenCalled();
  });

  it("publish = rights + editorial confirmation recorded, then publish, in that order", async () => {
    const draft = { id: A, version: 1, state: "draft", storageKey: OLD_KEY, rightsStatus: "pending", kind: "STUDY_PDF" };
    const t = setup({ results: {
      cms_get_asset: draft,
      cms_clear_draft: { ...draft, version: 2, rightsStatus: "cleared" },
      cms_publish: { ...draft, version: 3, state: "published" },
    } });
    t.env.CMS_BUCKET.objects.set(OLD_KEY, "x");
    const res = await t.send(`/api/admin/resources/${A}/publish`,
      jsonBody("POST", { version: 1, accessPolicy: "public", editorialApproved: true, ...RIGHTS }));
    expect(res.status).toBe(200);
    expect(t.fns().filter((f) => f.startsWith("cms_") && f !== "cms_actor")).toEqual(["cms_get_asset", "cms_clear_draft", "cms_publish"]);
    expect(t.params("cms_clear_draft").slice(3)).toEqual([A, 1, "owned", RIGHTS.evidence, "public"]);
    expect(t.params("cms_publish").slice(3)).toEqual([A, 2]);
  });

  it("RC6.2 PAPER_PDF owner path: upload draft → link to course → publish → unpublish; private key, no public URL", async () => {
    let row;
    const t = setup({ results: {
      cms_create_resource: (p) => (row = { ...JSON.parse(p[3]), version: 1, state: "draft", rightsStatus: "pending" }),
      cms_link: (p) => ({ courseId: p[3], assetId: p[4] }),
      cms_get_asset: () => row,
      cms_clear_draft: () => (row = { ...row, version: 2, rightsStatus: "cleared" }),
      cms_publish: () => (row = { ...row, version: 3, state: "published" }),
      cms_unpublish: () => (row = { ...row, version: 4, state: "draft" }),
    } });
    const made = await t.send("/api/admin/resources", form({ title: "Owner-uploaded paper", kind: "PAPER_PDF" }));
    expect(made.status).toBe(201);
    const sent = JSON.parse(t.params("cms_create_resource")[3]);
    expect(sent).toMatchObject({ kind: "PAPER_PDF", accessPolicy: "entitled", chapterId: null });
    expect(sent.paper).toEqual({ paperNumber: null, company: "", roleOrExam: "", year: null, examDate: null });
    expect(sent.storageKey).toBe(`dev/assets/${sent.id}/${sent.objectId}.pdf`);
    expect(JSON.stringify(await made.json())).not.toMatch(/https?:\/\//);
    expect((await t.send(`/api/admin/courses/${C}/assets/${sent.id}`, jsonBody("POST", {}))).status).toBe(200);
    expect(t.params("cms_link").slice(3)).toEqual([C, sent.id]);
    const pub = await t.send(`/api/admin/resources/${sent.id}/publish`,
      jsonBody("POST", { version: 1, accessPolicy: "entitled", editorialApproved: true, ...RIGHTS }));
    expect(pub.status).toBe(200);
    expect(t.params("cms_clear_draft").slice(3)).toEqual([sent.id, 1, "owned", RIGHTS.evidence, "entitled"]);
    const off = await t.send(`/api/admin/assets/${sent.id}/unpublish`, jsonBody("POST", {}));
    expect(off.status).toBe(200);
    expect(t.params("cms_unpublish").slice(3)).toEqual([sent.id, 3]);
    expect((await off.json()).state).toBe("draft");
  });

  it("publish without editorial approval → 422, nothing recorded", async () => {
    const t = setup({ results: { cms_get_asset: { id: A, version: 1, state: "draft", storageKey: OLD_KEY } } });
    const res = await t.send(`/api/admin/resources/${A}/publish`,
      jsonBody("POST", { version: 1, accessPolicy: "entitled", ...RIGHTS }));
    expect(res.status).toBe(422);
    expect(t.fns()).not.toContain("cms_clear_draft");
  });
});

describe("course thumbnail (REQ-CMS-01, image rules REQ-CMS-09)", () => {
  const thumb = (t, bytes, name = "cover.png", type = "image/png") =>
    t.send(`/api/admin/courses/${C}/thumbnail`, form({ version: 2 }, bytes, name, type));

  it.each([[PNG, "png", "image/png"], [JPG, "jpg", "image/jpeg"], [WEBP, "webp", "image/webp"]])(
    "detects the type from the bytes and stores <env>/images/<id>.%s", async (bytes, ext, contentType) => {
      const t = setup({ results: { cms_set_course_thumbnail: (p) => ({ id: C, thumbnailId: JSON.parse(p[5]).imageId }) } });
      const res = await thumb(t, bytes, "whatever.png", "image/png");
      expect(res.status).toBe(200);
      const sent = JSON.parse(t.params("cms_set_course_thumbnail")[5]);
      expect(sent.contentType).toBe(contentType);
      expect(t.env.CMS_BUCKET.put.mock.calls[0][0]).toBe(`dev/images/${sent.imageId}.${ext}`);
      expect(sent.storageKey).toBe(`dev/images/${sent.imageId}.${ext}`);
    });

  it("a PDF or SVG named .png is refused; over 2 MB → 413", async () => {
    for (const bytes of [PDF, "<svg xmlns='http://www.w3.org/2000/svg'/>"]) {
      const t = setup();
      expect((await thumb(t, bytes)).status).toBe(422);
      expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
    }
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(PNG);
    const t = setup();
    expect((await thumb(t, big)).status).toBe(413);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
  });

  it("a database refusal deletes the stored image", async () => {
    const t = setup({ results: { cms_set_course_thumbnail: dbErr("PSU09", "CONFLICT") } });
    expect((await thumb(t, PNG)).status).toBe(409);
    expect(t.env.CMS_BUCKET.objects.size).toBe(0);
  });
});

describe("pricing, hierarchy, access (REQ-CMS-02/07/08)", () => {
  it("price and validity are integers checked before the database; on-sale is a boolean", async () => {
    for (const bad of [{ validityDays: 30, pricePaise: 99.5 }, { validityDays: "30", pricePaise: 100 },
                       { validityDays: 0, pricePaise: 100 }, { validityDays: 30, pricePaise: 100, onSale: "yes" }]) {
      const t = setup();
      expect((await t.send(`/api/admin/courses/${C}/plans`, jsonBody("POST", bad))).status).toBe(422);
      expect(t.fns()).not.toContain("cms_create_plan");
    }
    const t = setup({ results: { cms_create_plan: (p) => JSON.parse(p[4]) } });
    const res = await t.send(`/api/admin/courses/${C}/plans`, jsonBody("POST", { validityDays: 180, pricePaise: 49900, onSale: true }));
    expect(res.status).toBe(201);
    expect(t.params("cms_create_plan").slice(3)).toEqual([C, JSON.stringify({ validityDays: 180, pricePaise: 49900, onSale: true })]);
  });

  it("reorder passes the exact id list; non-uuid entries are refused", async () => {
    const t = setup();
    await t.send("/api/admin/reorder", jsonBody("POST", { kind: "resources", parentId: CH, ids: [A, C] }));
    expect(t.params("cms_reorder").slice(3)).toEqual(["resources", CH, JSON.stringify([A, C])]);
    const bad = setup();
    expect((await bad.send("/api/admin/reorder", jsonBody("POST", { kind: "resources", parentId: CH, ids: ["x"] }))).status).toBe(422);
    expect((await bad.send("/api/admin/reorder", jsonBody("POST", { kind: "planets", parentId: CH, ids: [A] }))).status).toBe(422);
  });

  it("list routes answer the JSON array itself, for 0, 1 and 2+ rows (P1 hosted defect)", async () => {
    const one = { id: U, email: "a@example.com" };
    const two = { id: C, email: "b@example.com" };
    for (const rows of [[], [one], [one, two]]) {
      const t = setup({ results: { cms_student_search: rows, cms_asset_objects: rows } });
      for (const path of ["/api/admin/students?q=ab", `/api/admin/resources/${A}/versions`]) {
        const res = await t.send(path);
        expect(res.status, path).toBe(200);
        expect(await res.json(), path).toEqual(rows);
      }
    }
  });

  it("create routes still answer 201 with the created object", async () => {
    const t = setup({ results: { cms_create_course: { id: C, title: "X" } } });
    const res = await t.send("/api/admin/courses", jsonBody("POST", { title: "X", offeringKind: "generic" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: C, title: "X" });
  });

  it("student search needs 2+ characters; grant/adjust/revoke map to their functions with a reason", async () => {
    const t = setup({ results: { cms_student_search: [] } });
    expect((await t.send("/api/admin/students?q=a")).status).toBe(422);
    expect((await t.send("/api/admin/students?q=ram")).status).toBe(200);
    expect(t.params("cms_student_search").slice(3)).toEqual(["ram"]);
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    const cases = [
      [{ action: "grant", courseId: C, expiresAt: soon, reason: "Scholarship" }, "cms_grant_access", [U, C, soon, "Scholarship"]],
      [{ action: "grant", courseId: C, expiresAt: null, reason: "Staff" }, "cms_grant_access", [U, C, null, "Staff"]],
      [{ action: "adjust", courseId: C, expiresAt: soon, reason: "Extension" }, "cms_adjust_access", [U, C, soon, "Extension"]],
      [{ action: "revoke", courseId: C, reason: "Refund" }, "cms_revoke_access", [U, C, "Refund"]],
    ];
    for (const [body, fn, args] of cases) {
      const s = setup();
      expect((await s.send(`/api/admin/students/${U}/access`, jsonBody("POST", body))).status).toBe(200);
      expect(s.params(fn).slice(3)).toEqual(args);
    }
    for (const body of [{ action: "delete", courseId: C, reason: "x y z" }, { action: "grant", courseId: C, reason: "" },
                        { action: "grant", courseId: C, reason: "ok ok", expiresAt: "2000-01-01T00:00:00Z" },
                        { action: "grant", courseId: "nope", reason: "ok ok" }]) {
      const s = setup();
      expect((await s.send(`/api/admin/students/${U}/access`, jsonBody("POST", body))).status).toBe(422);
    }
  });

  it.each([
    ["IN_USE"], ["INVALID_ORDER"], ["ARCHIVED"], ["ATTEST_REQUIRED"], ["EVER_PUBLISHED"], ["NO_CHANGE"],
    ["ALREADY_CURRENT"], ["INVALID_STATUS"], ["INVALID_KIND"], ["QUERY_TOO_SHORT"], ["REASON_REQUIRED"], ["INVALID_EXPIRY"],
  ])("PSU09 %s keeps its code and a readable message", (code) => {
    const e = mapDbError(dbErr("PSU09", code));
    expect([e.code, e.status]).toEqual([code, code.startsWith("INVALID") || code.endsWith("REQUIRED") || code === "QUERY_TOO_SHORT" ? 422 : 409]);
    expect(e.message).not.toMatch(/PSU|SQL/);
  });
});

describe("public reads (D22.1): course catalogue, thumbnails, Public PDFs", () => {
  function memoryCache() {
    const store = new Map();
    return {
      store,
      match: vi.fn(async (req) => store.get(req.url)?.clone()),
      put: vi.fn(async (req, res) => { store.set(req.url, res.clone()); }),
    };
  }

  it("GET /api/courses: no session, short public cache, then served from the edge cache", async () => {
    const cache = memoryCache();
    const t = setup({ cache, results: { cms_public_catalog: { courses: [{ id: C, title: "Course", plans: [] }] } } });
    const first = await t.send("/api/courses?utm=x", { nonce: null, cookie: null });
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("public, max-age=30, s-maxage=60");
    expect(first.headers.get("x-psu-cache")).toBe("miss");
    await Promise.all(t.waits);
    const second = await t.send("/api/courses", { nonce: null, cookie: null });
    expect(second.headers.get("x-psu-cache")).toBe("hit");
    expect((await second.json()).courses[0].id).toBe(C);
    expect(t.fns()).toEqual(["cms_public_catalog"]); // one database read for both
    expect(t.fetchSession).not.toHaveBeenCalled();
    expect([...cache.store.keys()]).toEqual([`${ORIGIN}/api/courses`]); // query strings do not split the cache
  });

  it("GET /api/catalog (library listing) gets the same short public cache", async () => {
    const t = setup({ cache: memoryCache(), results: { cms_published_catalog: [] } });
    const res = await t.send("/api/catalog", { nonce: null });
    expect(res.headers.get("cache-control")).toBe("public, max-age=30, s-maxage=60");
  });

  // 2026-10-23 hosted CRUD run: a published Public previous paper opened signed-out but never appeared in the
  // library, because the Worker's second-line filter predated the Public access rule (D25.2 item 3).
  it("GET /api/catalog lists published items of every launch access rule (Public, Signed-in, Entitled), never others", async () => {
    const row = (id, accessPolicy) => ({ id, title: id, kind: "PAPER_PDF", accessPolicy, paper: { company: "X" } });
    const t = setup({ results: { cms_published_catalog: [row("pub", "public"), row("free", "authenticated-free"),
                                                          row("ent", "entitled"), row("priv", "private-preview")] } });
    const res = await t.send("/api/catalog", { nonce: null, cookie: null });
    expect((await res.json()).map((a) => [a.id, a.accessPolicy])).toEqual([["pub", "public"], ["free", "authenticated-free"], ["ent", "entitled"]]);
  });

  it("a catalogue failure is not cached and says nothing about the database", async () => {
    const cache = memoryCache();
    const t = setup({ cache, results: { cms_public_catalog: dbErr("XX000", "postgres://secret") } });
    const res = await t.send("/api/courses", { nonce: null });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toMatch(/postgres|secret/);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("thumbnail: only a published course's current image, immutable, from the images prefix only", async () => {
    const t = setup({ results: { cms_public_image: { storageKey: `dev/images/${IMG}.png`, contentType: "image/png" } } });
    t.env.CMS_BUCKET.objects.set(`dev/images/${IMG}.png`, "png-bytes");
    const res = await t.send(`/api/thumbs/${IMG}`, { nonce: null, cookie: null });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const gone = setup({ results: { cms_public_image: null } });
    expect((await gone.send(`/api/thumbs/${IMG}`, { nonce: null })).status).toBe(404);
    const sneaky = setup({ results: { cms_public_image: { storageKey: `dev/assets/${A}.pdf`, contentType: "image/png" } } });
    expect((await sneaky.send(`/api/thumbs/${IMG}`, { nonce: null })).status).toBe(404);
    expect(sneaky.env.CMS_BUCKET.get).not.toHaveBeenCalled();
  });

  it("Public-policy PDF opens without signing in; a published protected item stays 401 (log in)", async () => {
    const t = setup({ results: { cms_public_asset_key: { storageKey: OLD_KEY, visible: true } } });
    t.env.CMS_BUCKET.objects.set(OLD_KEY, "pdf");
    const res = await t.send(`/api/assets/${A}/pdf`, { nonce: null, cookie: null });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(t.fns()).toEqual(["cms_public_asset_key"]);
    expect(t.fetchSession).not.toHaveBeenCalled();
    const closed = setup({ results: { cms_public_asset_key: { storageKey: null, visible: true } } });
    expect((await closed.send(`/api/assets/${A}/pdf`, { nonce: null, cookie: null })).status).toBe(401);
    expect(closed.env.CMS_BUCKET.get).not.toHaveBeenCalled();
    // A displaced session is told so (409); it never falls back to the public path.
    const displaced = setup({ session: null, results: { cms_nonce_superseded: true, cms_public_asset_key: { storageKey: OLD_KEY, visible: true } } });
    expect((await displaced.send(`/api/assets/${A}/pdf`)).status).toBe(409);
    expect(displaced.fns()).not.toContain("cms_public_asset_key");
  });

  it("unpublished / archived / unknown content is 404 on the student route, signed out or in — never 409", async () => {
    const out = setup({ results: { cms_public_asset_key: { storageKey: null, visible: false } } });
    const res = await out.send(`/api/assets/${A}/pdf`, { nonce: null, cookie: null });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("NOT_FOUND");
    expect(out.env.CMS_BUCKET.get).not.toHaveBeenCalled();
    // Signed in: the database returns no key for a draft (and for content the student is not
    // entitled to — the existing "Document unavailable" 404 is kept).
    const signedIn = setup({ results: { cms_student_asset_key: null } });
    const r2 = await signedIn.send(`/api/assets/${A}/pdf`);
    expect(r2.status).toBe(404);
    expect((await r2.json()).message).toBe("Document unavailable");
    expect(signedIn.fns()).not.toContain("cms_public_asset_key");
  });

  it("the owner API still reports the real state of an unpublished resource", async () => {
    const t = setup({ results: { cms_get_asset: { id: A, state: "draft", version: 2, storageKey: OLD_KEY } } });
    const res = await t.send(`/api/admin/resources/${A}/replace`, form({ version: 2, ...RIGHTS }, "not a pdf"));
    expect(res.status).toBe(422); // validation, not a hidden 404: the owner sees the draft exists
  });

  it("with a session header the signed-in path decides (it also covers Public items)", async () => {
    const t = setup({ results: { cms_student_asset_key: OLD_KEY } });
    t.env.CMS_BUCKET.objects.set(OLD_KEY, "pdf");
    expect((await t.send(`/api/assets/${A}/pdf`)).status).toBe(200);
    expect(t.fns()).toEqual(["cms_actor", "cms_student_asset_key"]);
  });
});

// D44: owner student directory (server-side filter/search/pagination) and read-only student details.
describe("owner student directory and details (D44)", () => {
  const ROW = { id: U, email: "a@example.com", name: "Asha", phone: null, emailVerified: true, createdAt: "2026-10-15T00:00:00Z", isOwner: false };

  it("maps filter, search and offset to cms_student_list after the owner check; answers no-store", async () => {
    const t = setup({ results: { cms_student_list: { total: 1, items: [ROW], filter: "verified", offset: 25, limit: 25 } } });
    const res = await t.send("/api/admin/student-directory?filter=verified&q=%20asha%20&offset=25");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(t.fns()).toEqual(["cms_actor", "cms_student_list"]);
    expect(t.params("cms_student_list").slice(3)).toEqual(["verified", "asha", 25]);
    expect((await res.json()).items).toEqual([ROW]);
    const all = setup({ results: { cms_student_list: { total: 0, items: [] } } });
    expect((await all.send("/api/admin/student-directory")).status).toBe(200);
    expect(all.params("cms_student_list").slice(3)).toEqual(["all", null, 0]);   // defaults
  });

  it("accepts the verified-phone filter (D57)", async () => {
    const t = setup();
    expect((await t.send("/api/admin/student-directory?filter=phone-verified")).status).toBe(200);
  });

  it.each([
    ["filter=everyone"], ["q=a"], [`q=${"x".repeat(255)}`], ["offset=-1"], ["offset=1.5"], ["offset=100001"], ["offset=abc"],
  ])("bad input %s → 422 before any directory query", async (qs) => {
    const t = setup();
    expect((await t.send(`/api/admin/student-directory?${qs}`)).status).toBe(422);
    expect(t.fns()).toEqual(["cms_actor"]);
  });

  it("details map to cms_student_detail for that one id; bad id → 422; no-store", async () => {
    const t = setup({ results: { cms_student_detail: { id: U, email: "a@example.com", phone: null, phoneRecorded: false } } });
    const res = await t.send(`/api/admin/students/${U}/details`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(t.params("cms_student_detail").slice(3)).toEqual([U]);
    const bad = setup();
    expect((await bad.send("/api/admin/students/not-a-uuid/details")).status).toBe(404);
    expect(bad.fns()).not.toContain("cms_student_detail");
  });

  it("anonymous (no session) gets 401 and the database is never asked", async () => {
    for (const path of ["/api/admin/student-directory?filter=all", `/api/admin/students/${U}/details`]) {
      const t = setup({ session: null });
      const res = await t.send(path, { nonce: null, cookie: null });
      expect(res.status, path).toBe(401);
      expect(t.fns(), path).not.toContain("cms_student_list");
      expect(t.fns(), path).not.toContain("cms_student_detail");
    }
  });

  it("a student session gets 403 for both, before any student data is read", async () => {
    for (const path of ["/api/admin/student-directory?filter=verified", `/api/admin/students/${U}/details`]) {
      const t = setup({ results: { cms_actor: dbErr("42501") } });
      expect((await t.send(path)).status, path).toBe(403);
      expect(t.fns(), path).toEqual(["cms_actor"]);
    }
  });
});

describe("2026-11-28 audit regressions", () => {
  const RC1 = "11111111-1111-4111-8111-111111111111", RC2 = "22222222-2222-4222-8222-222222222222";
  function memoryCache() {
    const store = new Map();
    return { store, match: async (req) => store.get(req.url)?.clone(), put: async (req, res) => { store.set(req.url, res.clone()); } };
  }

  it("GET /api/reviews is cached per course: course B never receives course A's reviews", async () => {
    const cache = memoryCache();
    const t = setup({ cache, results: { cms_public_reviews: (p) => [{ course: p[0] }] } });
    expect(await (await t.send(`/api/reviews?course=${RC1}`, { nonce: null })).json()).toEqual([{ course: RC1 }]);
    const b = await t.send(`/api/reviews?course=${RC2}`, { nonce: null });
    expect(b.headers.get("x-psu-cache")).not.toBe("hit");
    expect(await b.json()).toEqual([{ course: RC2 }]);
    expect((await t.send(`/api/reviews?course=${RC1}`, { nonce: null })).headers.get("x-psu-cache")).toBe("hit");
  });

  it("a multipart upload with no boundary is a 422, not a 500", async () => {
    const t = setup();
    const res = await t.send("/api/admin/resources", { method: "POST", type: "multipart/form-data", body: "garbage" });
    expect(res.status).toBe(422);
  });

  it.each(["22007", "22008", "22003"])("SQLSTATE %s (impossible date / out-of-range number) maps to 422", (code) => {
    const e = mapDbError(dbErr(code, 'date/time field value out of range: "2030-02-30"'));
    expect([e.code, e.status]).toEqual(["INVALID_INPUT", 422]);
    expect(e.message).not.toMatch(/2030|SQL/);
  });
});
