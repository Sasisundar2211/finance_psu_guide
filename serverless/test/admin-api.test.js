// Owner page API client + validators (public/admin/model.js): the only server boundary of the UI.
import { describe, expect, it, vi } from "vitest";
import {
  ApiError, blogPayload, createApi, createLocks, mcqPayload, mockPayload, mockQuestionPayload, validateAccessChange,
  validateCourse, validatePaper, validatePlan, validateResource, validateRights,
} from "../public/admin/model.js";

const reply = (status, body) => new Response(body === undefined ? "" : JSON.stringify(body), { status });

describe("API client error handling", () => {
  it.each([
    [403, { error: "FORBIDDEN", message: "Owner access required" }, "FORBIDDEN", /does not have owner access/],
    [404, { error: "NOT_FOUND" }, "NOT_FOUND", /Not found/],
    [409, { error: "CONFLICT", message: "This item changed in the meantime. Reload and try again." }, "CONFLICT", /changed in the meantime/],
    [422, { error: "INVALID_INPUT", message: "Validity must be 1–3650 days" }, "INVALID_INPUT", /Validity/],
    [500, { error: "INTERNAL_ERROR", message: "Unexpected server error" }, "INTERNAL_ERROR", /server had a problem/],
    [503, undefined, "HTTP_503", /server had a problem/],
  ])("%i → ApiError %s with an owner-readable message", async (status, body, code, text) => {
    const api = createApi(async () => reply(status, body));
    const err = await api.catalog().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code]).toEqual([status, code]);
    expect(err.message).toMatch(text);
    expect(err.message).not.toMatch(/stack|postgres|at .*\.js/i);
  });

  it("401/409-session: PSU.apiFetch already left for the login page (null) → SESSION_ENDED, never success", async () => {
    const api = createApi(async () => null);
    const err = await api.createCourse({ title: "x" }).catch((e) => e);
    expect([err.status, err.code]).toEqual([0, "SESSION_ENDED"]);
  });

  it("network failure → NETWORK, not a crash", async () => {
    const api = createApi(async () => { throw new TypeError("Failed to fetch"); });
    expect((await api.catalog().catch((e) => e)).code).toBe("NETWORK");
  });

  it("JSON writes send a content type; uploads send multipart with metadata + file; DELETE has no body", async () => {
    const fetchFn = vi.fn(async () => reply(200, {}));
    const api = createApi(fetchFn);
    await api.updateCourse("c1", { version: 2, title: "T" });
    const [path, init] = fetchFn.mock.calls[0];
    expect([path, init.method, init.headers["Content-Type"], JSON.parse(init.body)])
      .toEqual(["/api/admin/courses/c1", "PATCH", "application/json", { version: 2, title: "T" }]);
    const file = new File(["%PDF-1.7"], "a.pdf");
    await api.replaceFile("a1", 3, { licenseKind: "owned", evidence: "ref ref ref ref", attest: true }, file);
    const [p2, i2] = fetchFn.mock.calls[1];
    expect(p2).toBe("/api/admin/resources/a1/replace");
    expect(JSON.parse(i2.body.get("metadata"))).toEqual({ version: 3, licenseKind: "owned", evidence: "ref ref ref ref", attest: true });
    expect(i2.body.get("file").name).toBe("a.pdf");
    await api.deleteResource("a1", 4);
    expect(fetchFn.mock.calls[2]).toEqual(["/api/admin/resources/a1?version=4", { method: "DELETE" }]);
  });

  it("ids are URL-encoded (no path injection from data)", async () => {
    const fetchFn = vi.fn(async () => reply(200, {}));
    await createApi(fetchFn).getCourse("../students");
    expect(fetchFn.mock.calls[0][0]).toBe("/api/admin/courses/..%2Fstudents");
  });

  it("practice / mock / blog calls hit the real routes with encoded ids; a 404 stays a real error", async () => {
    const fetchFn = vi.fn(async () => reply(200, []));
    const api = createApi(fetchFn);
    await api.practiceList("a/b");
    await api.deletePractice("../x", 3);
    await api.setMockStatus("m?1", 2, "published");
    await api.deleteBlog("p", "4&x=1");
    expect(fetchFn.mock.calls.map((c) => [c[1].method, c[0]])).toEqual([
      ["GET", "/api/admin/practice?chapterId=a%2Fb"],
      ["DELETE", "/api/admin/practice/..%2Fx?version=3"],
      ["POST", "/api/admin/mocks/m%3F1/status"],
      ["DELETE", "/api/admin/blog/p?version=4%26x%3D1"],
    ]);
    const missing = createApi(async () => reply(404, { error: "NOT_FOUND" }));
    expect((await missing.mockList().catch((e) => e)).code).toBe("NOT_FOUND"); // never a fake success
  });
});

describe("double-submit prevention", () => {
  it("a second run of the same key while the first is in flight is skipped, then the key frees up", async () => {
    const locks = createLocks();
    let release;
    const slow = vi.fn(() => new Promise((r) => { release = r; }));
    const first = locks.run("course-form", slow);
    expect(locks.held("course-form")).toBe(true);
    expect(await locks.run("course-form", slow)).toEqual({ skipped: true });
    release("done");
    expect(await first).toEqual({ value: "done" });
    expect(slow).toHaveBeenCalledTimes(1);
    expect(locks.held("course-form")).toBe(false);
  });

  it("a failing request still releases its lock", async () => {
    const locks = createLocks();
    await expect(locks.run("k", async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(locks.held("k")).toBe(false);
  });
});

describe("validators (messages shown next to the field)", () => {
  it("course", () => {
    expect(validateCourse({ title: "Complete PSU Finance", offeringKind: "generic" })).toEqual({});
    expect(Object.keys(validateCourse({ title: " ", offeringKind: "exam-specific", examTag: "" })).sort()).toEqual(["examTag", "title"]);
  });

  it("price plan", () => {
    expect(validatePlan({ validityDays: "180", price: "499" })).toEqual({});
    expect(Object.keys(validatePlan({ validityDays: "0", price: "0.50" })).sort()).toEqual(["price", "validityDays"]);
  });

  it("resource keeps its type rules; a chapter type needs a chapter; a file is checked", () => {
    const pdf = { name: "n.pdf", size: 100 };
    expect(validateResource({ title: "Notes", kind: "STUDY_PDF", chapterId: "c" }, pdf)).toEqual({});
    expect(Object.keys(validateResource({ title: "Notes", kind: "MIND_MAP_PDF" }, pdf))).toEqual(["chapterId"]);
    expect(validateResource({ title: "Syllabus", kind: "OTHER_PDF" }, pdf)).toEqual({});
    expect(Object.keys(validateResource({ title: "x", kind: "OTHER_PDF" }, { name: "x.docx", size: 1 }))).toEqual(["file"]);
  });

  it("previous paper: name only is valid; entered extras are checked, blanks allowed", () => {
    expect(validatePaper({ title: "SPMCIL 2019" }, { name: "p.pdf", size: 9 })).toEqual({});
    expect(Object.keys(validatePaper({ title: "P", year: "19", paperNumber: "0" })).sort()).toEqual(["paperNumber", "year"]);
  });

  it("rights re-confirmation (replace/restore) and publish (also editorial)", () => {
    const ok = { licenseKind: "owned", evidence: "Written by our faculty", attest: "on" };
    expect(validateRights(ok)).toEqual({});
    expect(Object.keys(validateRights({ ...ok, attest: null }))).toEqual(["attest"]);
    expect(Object.keys(validateRights(ok, { editorial: true }))).toEqual(["editorialApproved"]);
  });

  it("access change: reason required; end date must be future; revoke needs no date", () => {
    expect(validateAccessChange({ action: "grant", courseId: "c", reason: "Scholarship" })).toEqual({});
    expect(Object.keys(validateAccessChange({ action: "grant", courseId: "", reason: "", expiresOn: "2000-01-01" })).sort())
      .toEqual(["courseId", "expiresOn", "reason"]);
    expect(validateAccessChange({ action: "revoke", courseId: "c", reason: "Refund", expiresOn: "2000-01-01" })).toEqual({});
  });

  it("practice MCQ", () => {
    const good = mcqPayload({ chapterId: "c", stem: "What is 2+2?", options: ["3", " 4 ", "", "5"], correctIndex: "1", explanation: "Basic addition." });
    expect(good.errors).toEqual({});
    expect(good.payload).toEqual({ chapterId: "c", stem: "What is 2+2?", options: ["3", "4", "5"], correctIndex: 1, explanation: "Basic addition." });
    expect(Object.keys(mcqPayload({ options: ["only"], correctIndex: "3" }).errors).sort())
      .toEqual(["chapterId", "correctIndex", "explanation", "options", "stem"]);
    // Options filled but nothing ticked: never defaults to option A.
    expect(mcqPayload({ chapterId: "c", stem: "What is 2+2?", options: ["3", "4"], correctIndex: "", explanation: "x" }).errors)
      .toEqual({ correctIndex: "Mark the correct option." });
  });

  it("mock question: explanation optional, no chapter; 2–6 options and a correct one", () => {
    const good = mockQuestionPayload({ stem: "Q", options: ["a", "", "b"], correctIndex: 1, explanation: "" });
    expect(good).toEqual({ errors: {}, payload: { stem: "Q", options: ["a", "b"], correctIndex: 1, explanation: "" } });
    expect(Object.keys(mockQuestionPayload({ stem: "", options: ["a"], correctIndex: "" }).errors).sort())
      .toEqual(["correctIndex", "options", "stem"]);
  });

  it("mock test: every rule is configurable per test and validated", () => {
    const v = { title: "SPMCIL Mock 1", classification: "exam-wise", durationMinutes: "120", marksCorrect: "1",
      negativeMarks: "0.25", unansweredMarks: "0", maxAttempts: "", resultVisibility: "on_submit", solutionVisibility: "after_close", closeOn: "2031-01-01" };
    const { errors, payload } = mockPayload(v);
    expect(errors).toEqual({});
    expect(payload).toMatchObject({ durationMinutes: 120, marksCorrect: 1, negativeMarks: 0.25, unansweredMarks: 0, maxAttempts: null,
      resultVisibility: "on_submit", solutionVisibility: "after_close" });
    expect(payload.closeAt).toMatch(/^2031-01-0[12]T/);
    const bad = mockPayload({ ...v, durationMinutes: "0", marksCorrect: "0", negativeMarks: "-1", maxAttempts: "0", closeOn: "" });
    expect(Object.keys(bad.errors).sort()).toEqual(["closeOn", "durationMinutes", "marksCorrect", "maxAttempts", "negativeMarks"]);
  });

  it("blog post slug", () => {
    expect(blogPayload({ title: "AAI Junior Executive (Finance) 2026 — Pattern!", body: "x" }).payload.slug)
      .toBe("aai-junior-executive-finance-2026-pattern");
    expect(Object.keys(blogPayload({ title: "", body: "" }).errors).sort()).toEqual(["body", "slug", "title"]);
  });
});
