// D80 (owner self-service): the 3-step mock-test PDF flow and its automatic time limit, batch chapter uploads, safe
// delete (allowed and refused, with the Unpublish / Archive fallback), and the Free / Paid switch. The database rules
// themselves are proven in db/tests/test_0032_admin_safe_delete_free_toggle.py; here: the Worker routes, the owner
// page's API client and the real UI modules in a minimal DOM shim.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCms } from "../lib/cms/handler.js";
import { mapDbError } from "../lib/cms/neon-adapters.js";
import { createApi } from "../public/admin/model.js";
import { autoMinutes, PER_QUESTION, RULES_TEXT, IMPORT_RULES } from "../public/admin/ui/pdf-import.js";
import { priceLine, queueEntry, runQueue } from "../public/admin/ui/resources.js";
import { safeDelete } from "../public/admin/ui/common.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const C = "66666666-6666-4666-8666-666666666666";
const P = "44444444-4444-4444-8444-444444444444";
const M = "55555555-5555-4555-8555-555555555555";
const dbErr = (code, message = "x") => Object.assign(new Error(message), { code });

function setup(results = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U : {};
    if (r instanceof Error) throw r;
    return [{ r: typeof r === "function" ? r(params) : r }];
  });
  const bucket = { put: vi.fn(), get: vi.fn(), head: vi.fn(), delete: vi.fn(async () => {}) };
  const env = { CMS_BUCKET: bucket, CMS_R2_PREFIX: "dev" };
  const deps = { sql, fetchSession: async () => ({ user: { id: U }, session: { id: S, userId: U } }), waitUntil: () => {} };
  const send = (path, method = "GET", body) => {
    const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig", "x-psu-session": N, origin: ORIGIN });
    if (body) headers.set("content-type", "application/json");
    return handleCms(new Request(ORIGIN + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, deps);
  };
  return { calls, send, bucket, params: (fn) => calls.find((c) => c.fn === fn)?.params, fns: () => calls.map((c) => c.fn) };
}

describe("D80 auto time limit (Step 2)", () => {
  it("1 minute per question by default, never under 5 minutes, never over the server's 600", () => {
    expect([autoMinutes(1), autoMinutes(4), autoMinutes(5), autoMinutes(31), autoMinutes(900)]).toEqual([5, 5, 5, 31, 600]);
  });
  it("one-click presets 0.5 / 1 / 1.5 minutes per question", () => {
    expect(PER_QUESTION).toEqual([0.5, 1, 1.5]);
    expect(PER_QUESTION.map((q) => autoMinutes(40, q))).toEqual([20, 40, 60]);
    expect(autoMinutes(7, 0.5)).toBe(5);   // 3.5 rounds to 4, still lifted to the 5-minute floor
  });
  it("plain-English rules match what is saved: results and solutions on submit, unlimited attempts", () => {
    expect(RULES_TEXT).toBe("Shows Correct / Wrong answers & explanations after submit · Unlimited Practice Again retakes.");
    expect(IMPORT_RULES).toMatchObject({ maxAttempts: null, resultVisibility: "on_submit", solutionVisibility: "on_submit" });
  });
});

describe("D80 3-step mock-test flow", () => {
  const src = read("public/admin/ui/pdf-import.js");
  const mocks = read("public/admin/ui/mocks.js");
  it("three labelled steps, the picker, the review strip, the issues filter and both save actions", () => {
    for (const t of ["'Upload PDF & Placement'", "'Auto Time Limit & Quiz Rules'", "'Review & Publish'", "'Upload MCQ PDF'",
      "extracted · ${bad} need", "'Show only issues'", "'Show all'", "'Save and Publish'", "'Save as Draft'",
      "'Course / Pricing'", "'Subject & Chapter'"]) expect(src).toContain(t);
  });
  it("D91: no course is ticked by default; Free or Paid (₹) is required; Draft is the primary action", () => {
    expect(src).toContain("cb.checked = false;");
    expect(src).not.toContain("cb.checked = free.has(c.id);");
    expect(src).toContain("(${free.has(c.id) ? 'Free' : 'Paid'})");
    expect(src).toContain("'Free or Paid (required)'");
    expect(src).toContain("if (!choice) errs.pricing = 'Choose Free or Paid.';");
    expect(src).toContain("button('Save as Draft', () => save(false), 'primary')");
  });
  it("ONE atomic draft import (0030), then Free or the price, then publishing last (D91 fail-closed order)", () => {
    expect(src.match(/ctx\.api\.importMock\(/g)).toHaveLength(1);
    expect(src).toContain("publish: false });");
    expect(src).not.toMatch(/createMock\(|addMockQuestion/);
    const order = ["ctx.api.importMock(", "ctx.api.setItemFree('mock'", "ctx.api.createMockPlan(", "ctx.api.setMockStatus("].map((t) => src.indexOf(t));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it("the blank test stays as the secondary action, after the PDF flow", () => {
    expect(mocks).toContain("button('Create blank mock test', () => { selected = null; drawEditor(); }, 'outline-secondary')");
    expect(mocks.indexOf("pdfImportPanel(ctx")).toBeLessThan(mocks.indexOf("listBox.lastChild.append(create)"));
  });
});

describe("D80 batch chapter upload", () => {
  const pdf = (name, body = "%PDF-1.7\n...") => new File([body], name, { type: "application/pdf" });
  it("title comes from the file name without .pdf; each file is checked before anything is sent", async () => {
    const ok = await queueEntry(pdf("Partnership Notes.PDF"));
    expect([ok.title, ok.status, ok.message]).toEqual(["Partnership Notes", "ready", "Ready"]);
    const fake = await queueEntry(pdf("fake.pdf", "<html>not a pdf"));
    expect([fake.status, fake.message]).toEqual(["invalid", "This is not a PDF file (it does not start like one)."]);
    expect((await queueEntry(new File(["%PDF-"], "notes.docx"))).status).toBe("invalid");
    const big = pdf("big.pdf");
    Object.defineProperty(big, "size", { value: 16 * 1024 * 1024 });
    expect((await queueEntry(big)).message).toBe("The PDF is larger than 15 MB.");
  });
  it("uploads one at a time with 'Uploading n of N', and one bad file never blocks the rest", async () => {
    const entries = await Promise.all(["a.pdf", "b.pdf", "c.pdf"].map((n) => queueEntry(pdf(n))));
    entries.push(await queueEntry(pdf("x.pdf", "nope!")));   // invalid: skipped, not sent
    const order = [];
    let busy = false;
    const upload = async (e) => {
      expect(busy).toBe(false);   // sequential
      busy = true;
      order.push(e.title);
      await new Promise((r) => setTimeout(r, 1));
      busy = false;
      if (e.title === "b") throw new Error("The file is larger than 15 MB.");
    };
    const said = [];
    const out = await runQueue(entries, upload, (t) => t && said.push(t));
    expect(order).toEqual(["a", "b", "c"]);
    expect(said).toEqual(["Uploading 1 of 3…", "Uploading 2 of 3…", "Uploading 3 of 3…"]);
    expect(out).toEqual({ saved: 2, failed: 1 });
    expect(entries.map((e) => [e.status, e.message])).toEqual([["saved", "Saved"], ["failed", "The file is larger than 15 MB."],
      ["saved", "Saved"], ["invalid", "This is not a PDF file (it does not start like one)."]]);
    await runQueue(entries, async () => {});   // retry sends only the failed one
    expect(entries[1].status).toBe("saved");
  });
  it("the Study resources picker takes many PDFs and offers the (a)/(b)/(c)/Other categories", () => {
    const src = read("public/admin/ui/resources.js");
    expect(src).toContain("attrs: { accept: 'application/pdf,.pdf', multiple: '' }");
    expect(src).toContain("label: `${GROUPS[groupIndex(t.kind)].label}: ${t.label}`");
    expect(src).toContain("'Upload all as unpublished'");
  });
});

describe("D80 Free / Paid pricing", () => {
  it("Study resources shows each course as Free or its ₹ plans", () => {
    expect(priceLine({ title: "AAI Bundle", freeForRegistered: true, plans: [] })).toBe("AAI Bundle: Free");
    expect(priceLine({ title: "SPMCIL", plans: [{ pricePaise: 49900, validityDays: 180 }, { pricePaise: 499900, validityDays: 365, archivedAt: null },
      { pricePaise: 100, validityDays: 30, archivedAt: "2026-01-01" }] })).toMatch(/^SPMCIL: ₹499 \/ .+, ₹4,999 \/ .+$/);
    expect(priceLine({ title: "New", plans: [] })).toBe("New: Paid, no price set yet");
  });
  it("POST /api/admin/courses/:id/free → cms_set_course_free(id, version, free)", async () => {
    const t = setup({ cms_set_course_free: { id: C, free: true, plansArchived: 1, granted: 12, version: 5 } });
    const res = await t.send(`/api/admin/courses/${C}/free`, "POST", { version: 4, free: true });
    expect(res.status).toBe(200);
    expect(t.params("cms_set_course_free")).toEqual([U, S, N, C, 4, true]);
    expect(await res.json()).toMatchObject({ free: true, granted: 12 });
  });
  it("Free must be a real true/false (no truthy strings)", async () => {
    const t = setup();
    const res = await t.send(`/api/admin/courses/${C}/free`, "POST", { version: 4, free: "yes" });
    expect(res.status).toBe(422);
    expect(t.fns()).not.toContain("cms_set_course_free");
  });
  it("Paid keeps any ₹ price with validity days: ₹499 / 180 days and ₹4,999 / 365 days are valid plans", async () => {
    const t = setup({ cms_create_plan: (p) => JSON.parse(p[4]) });
    for (const [days, paise] of [[180, 49900], [365, 499900]]) {
      const res = await t.send(`/api/admin/courses/${C}/plans`, "POST", { validityDays: days, pricePaise: paise, onSale: true });
      expect(res.status).toBe(201);
    }
  });
});

describe("D80 safe delete: Worker routes", () => {
  it("DELETE a course: the database decides, then the thumbnail file goes from storage", async () => {
    const t = setup({ cms_delete_course: { id: C, deleted: true, storageKeys: [`dev/images/${P}.webp`] } });
    const res = await t.send(`/api/admin/courses/${C}?version=3`, "DELETE");
    expect(res.status).toBe(200);
    expect(t.params("cms_delete_course")).toEqual([U, S, N, C, 3]);
    expect(t.bucket.delete).toHaveBeenCalledWith(`dev/images/${P}.webp`);
  });
  it.each([
    ["courses", C, "cms_delete_course"], ["plans", P, "cms_delete_plan"], ["mocks", M, "cms_delete_mock"],
  ])("DELETE /api/admin/%s/:id needs a version and refuses with a plain-English reason", async (kind, id, fn) => {
    const t = setup({ [fn]: dbErr("PSU09", "HAS_ORDERS") });
    expect((await t.send(`/api/admin/${kind}/${id}`, "DELETE")).status).toBe(422);   // no version: nothing reaches the database
    expect(t.fns()).not.toContain(fn);
    const res = await t.send(`/api/admin/${kind}/${id}?version=2`, "DELETE");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("HAS_ORDERS");
    expect(body.message).toMatch(/kept for the payment records\. Unpublish or archive it instead\./);
    expect(t.bucket.delete).not.toHaveBeenCalled();
  });
  it("every refusal code has owner-readable text that names the fallback", () => {
    for (const code of ["HAS_ORDERS", "HAS_STUDENTS", "HAS_REVIEWS", "HAS_ATTEMPTS", "FREE_COURSE"]) {
      const e = mapDbError(dbErr("PSU09", code));
      expect([e.code, e.status]).toEqual([code, 409]);
      expect(e.message).toMatch(/Unpublish or archive it instead\.$/);
    }
    expect(mapDbError(dbErr("PSU09", "INVALID_FREE")).status).toBe(422);
  });
  it("only the owner reaches the new routes", async () => {
    for (const [path, method, body] of [[`/api/admin/courses/${C}?version=1`, "DELETE"], [`/api/admin/plans/${P}?version=1`, "DELETE"],
      [`/api/admin/mocks/${M}?version=1`, "DELETE"], [`/api/admin/courses/${C}/free`, "POST", { version: 1, free: true }]]) {
      const t = setup({ cms_actor: dbErr("42501") });
      expect((await t.send(path, method, body)).status).toBe(403);
      expect(t.fns()).toEqual(["cms_actor"]);
    }
  });
  it("the owner page calls the real routes with encoded ids", async () => {
    const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));
    const api = createApi(fetchFn);
    await api.deleteCourse("c/1", 3);
    await api.deletePlan("p1", 2);
    await api.deleteMock("m?1", 7);
    await api.setCourseFree("c1", 4, false);
    expect(fetchFn.mock.calls.map((c) => [c[1].method, c[0], c[1].body && JSON.parse(c[1].body)])).toEqual([
      ["DELETE", "/api/admin/courses/c%2F1?version=3", undefined], ["DELETE", "/api/admin/plans/p1?version=2", undefined],
      ["DELETE", "/api/admin/mocks/m%3F1?version=7", undefined], ["POST", "/api/admin/courses/c1/free", { version: 4, free: false }]]);
  });
});

// ---- the confirmation dialog and the fallback, in a minimal DOM
function element(tag) {
  return { tagName: tag.toUpperCase(), children: [], attrs: {}, dataset: {}, listeners: {}, className: "", textContent: "", open: false, isConnected: true,
    append(...k) { this.children.push(...k); }, remove() { this.isConnected = false; }, replaceChildren(...k) { this.children = k; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, focus() { document.activeElement = this; }, contains: () => false, matches: () => false,
    showModal() { this.open = true; }, close() { if (!this.open) return; this.open = false; for (const f of this.listeners.close || []) f(); },
    getBoundingClientRect: () => ({ left: 0, right: 10, top: 0, bottom: 10 }) };
}
const all = (n) => [n, ...n.children.flatMap(all)];
const dialogs = () => document.body.children.filter((c) => c.tagName === "DIALOG" && c.open);
const click = (d, label) => all(d).find((x) => x.tagName === "BUTTON" && x.textContent === label).listeners.click[0]();
const texts = (n) => all(n).map((x) => x.textContent).filter(Boolean);
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("D80 safe delete: the dialog and the fallback", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const body = element("body");
    globalThis.document = { body, activeElement: body, createElement: element, getElementById: () => null };
  });
  afterEach(() => { vi.useRealTimers(); delete globalThis.document; });
  const ctx = () => ({ rerender: vi.fn(async () => {}) });

  it("a role=dialog says exactly what goes; Cancel deletes nothing", async () => {
    const run = vi.fn();
    const c = ctx();
    const done = safeDelete(c, { target: element("button"), title: '"Mock 1"', what: "This removes the test and its 3 questions.", run });
    const [d] = dialogs();
    expect([d.attrs.role, d.attrs["aria-modal"], d.attrs["aria-labelledby"]]).toEqual(["dialog", "true", "confirm-dialog-title"]);
    expect(texts(d)).toContain("This removes the test and its 3 questions. This cannot be undone.");
    expect(document.activeElement.textContent).toBe("Cancel");   // the safe answer has focus first
    click(d, "Cancel");
    await done;
    expect(run).not.toHaveBeenCalled();
    expect(c.rerender).not.toHaveBeenCalled();
  });

  it("allowed: confirm → deleted, toast, screen redrawn", async () => {
    const run = vi.fn(async () => "Mock test deleted.");
    const c = ctx();
    const done = safeDelete(c, { target: element("button"), title: '"Mock 1"', what: "x", run });
    click(dialogs()[0], "Delete");
    await done;
    expect(run).toHaveBeenCalledOnce();
    expect(c.rerender).toHaveBeenCalledOnce();
  });

  it("refused (students took it): the reason is shown and one click archives instead", async () => {
    const refusal = Object.assign(new Error("Students have already taken this test, so their results are kept. Unpublish or archive it instead."), { code: "HAS_ATTEMPTS" });
    const archive = vi.fn(async () => "Mock test archived.");
    const done = safeDelete(ctx(), { target: element("button"), title: '"Mock 1"', what: "x", run: async () => { throw refusal; },
      fallback: { label: "Archive instead", run: archive } });
    click(dialogs()[0], "Delete");
    await tick();
    const second = dialogs()[0];
    expect(texts(second)).toContain(refusal.message);
    click(second, "Archive instead");
    await done;
    expect(archive).toHaveBeenCalledOnce();
  });

  it("an unexpected error is reported and offers no fallback", async () => {
    const archive = vi.fn();
    const done = safeDelete(ctx(), { target: element("button"), title: "x", what: "x", run: async () => { throw Object.assign(new Error("Network"), { code: "HTTP_503" }); },
      fallback: { label: "Archive instead", run: archive } });
    click(dialogs()[0], "Delete");
    await done;
    expect(dialogs()).toHaveLength(0);
    expect(archive).not.toHaveBeenCalled();
  });
});

describe("D80 tab subtitles and naming", () => {
  const app = read("public/admin/app.js");
  const admin = read("public/admin/index.html");
  it("each tab has its one-line subtitle", () => {
    for (const t of ["Create bundles (courses) from Study Resources, Model Question Sets and Previous Papers, and set Free or Paid ₹ prices", "Create Subjects → Chapters → Batch-upload Notes, MCQs & Mind Maps",
      "Upload exam papers to the protected PDF viewer", "Create exam folders → Topics → Upload question-set PDFs", "Import MCQ PDFs into timed quizzes with set attempts", "Publish a notice to trigger the live website popup"]) expect(app).toContain(t);
    expect(app).toContain("node('p', 'tab-subtitle text-body-secondary', SUBTITLES[tab])");
  });
  it("tab names are consistent and the owner screens no longer say 'e-book' or 'offering'", () => {
    const tabs = [...admin.matchAll(/data-tab="[a-z-]+">([^<]+)</g)].map((m) => m[1]);
    expect(tabs.slice(0, 5)).toEqual(["Courses &amp; Pricing", "Study Resources", "Previous Papers", "Model Question Sets", "Mock Tests"]);   // D85a
    for (const f of ["index.html", "model.js", "ui/courses.js", "ui/resources.js", "ui/pdf-import.js", "ui/mocks.js"]) {
      expect(read(`public/admin/${f}`), f).not.toMatch(/e-book|\boffering\b/i);
    }
  });
});
