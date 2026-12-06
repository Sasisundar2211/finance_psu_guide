// D85a review (PR #74): the Model Question Sets tab driven through its real render path (ui/question-sets.js →
// resources.js drillDown) on a small DOM fake, instead of reading the source for the right words. The fake models what
// these modules use: elements, children, text, attributes, dataset, forms (elements/namedItem), selects with Option,
// events and simple CSS selectors (tag, #id, .class, [attr], [attr="v"], descendant).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, examFolderTitle } from "../public/admin/model.js";

class Text {
  constructor(t) { this.data = String(t); this.parentNode = null; }
  get textContent() { return this.data; }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this); this.parentNode = null; }
}

const attrOf = (el, k) => {
  if (k.startsWith("data-")) return el.dataset[k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())];
  if (k === "type" || k === "name" || k === "id") return el[k] || undefined;
  return el.attrs[k];
};
const matchOne = (el, part) => {
  if (part === "*") return true;
  for (const m of part.matchAll(/([#.]?[\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    if (m[1]) {
      const t = m[1];
      if (t[0] === "#" ? el.id !== t.slice(1) : t[0] === "." ? !el.classList.contains(t.slice(1)) : el.tagName !== t.toUpperCase()) return false;
    } else {
      const v = attrOf(el, m[2]);
      if (v === undefined || v === null || (m[3] !== undefined && String(v) !== m[3])) return false;
    }
  }
  return true;
};
const matches = (el, sel) => sel.split(",").some((alt) => {
  const parts = alt.trim().match(/(?:[^\s[]|\[[^\]]*\])+/g);
  if (!matchOne(el, parts[parts.length - 1])) return false;
  let n = el.parentNode;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    while (n && !(n instanceof El && matchOne(n, parts[i]))) n = n.parentNode;
    if (!n) return false;
    n = n.parentNode;
  }
  return true;
});

class El {
  constructor(tag) {
    Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], parentNode: null, attrs: {}, listeners: {}, dataset: {}, style: {},
      className: "", value: "", type: "", name: "", id: "", disabled: false, hidden: false });
  }
  get classList() {
    const list = () => this.className.split(/\s+/).filter(Boolean);
    return {
      add: (...c) => { this.className = [...new Set([...list(), ...c])].join(" "); },
      remove: (...c) => { this.className = list().filter((x) => !c.includes(x)).join(" "); },
      contains: (c) => list().includes(c),
      toggle: (c, on) => { const has = list().includes(c); if (on ?? !has) this.classList.add(c); else this.classList.remove(c); },
    };
  }
  get children() { return this.childNodes.filter((c) => c instanceof El); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  append(...ns) {
    for (const n of ns) {
      const c = typeof n === "string" ? new Text(n) : n;
      c.remove();
      c.parentNode = this;
      this.childNodes.push(c);
    }
  }
  prepend(...ns) { const rest = this.childNodes; this.childNodes = []; this.append(...ns); this.childNodes.push(...rest); }
  appendChild(n) { this.append(n); return n; }
  replaceChildren(...ns) { for (const c of [...this.childNodes]) c.remove(); this.append(...ns); }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this); this.parentNode = null; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.replaceChildren(...(String(v) ? [String(v)] : [])); }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "id") this.id = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  dispatchEvent(ev) { ev.target ??= this; for (const f of this.listeners[ev.type] || []) f(ev); return true; }
  click() { if (!this.disabled) this.dispatchEvent({ type: "click", preventDefault() {} }); }
  focus() { document.activeElement = this; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === document.body; }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  matches(sel) { return sel.includes(":") ? false : matches(this, sel); }
  closest(sel) { for (let n = this; n instanceof El; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (matches(c, sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  get elements() { const list = this.querySelectorAll("input, select, textarea, button"); list.namedItem = (n) => list.find((e) => e.name === n) ?? null; return list; }
  add(opt) { this.append(opt); }
  get options() { return this.children.filter((c) => c.tagName === "OPTION"); }
}

beforeEach(() => {
  globalThis.document = { createElement: (t) => new El(t), body: new El("body"), activeElement: null,
    getElementById: (id) => document.body.querySelector(`#${id}`) };
  globalThis.Option = class extends El { constructor(label, value) { super("option"); this.textContent = label; this.value = value; } };
  globalThis.CSS = { escape: (s) => s };
  globalThis.window = { prompt: () => null, confirm: () => true };
});

const { render: renderSets } = await import("../public/admin/ui/question-sets.js");
const { render: renderStudy } = await import("../public/admin/ui/resources.js");

function setup(subjects) {
  const catalog = { subjects, courses: [{ id: "c1", title: "AAI bundle", subjectIds: [], plans: [], status: "draft" }], chapters: [], assets: [] };
  const errors = [];
  const ctx = {
    catalog,
    refresh: async () => {},
    submit: async (target, key, fn) => { try { return await fn(); } catch (err) { errors.push(err); return false; } },
    api: {
      createSubject: vi.fn(async ({ title }) => { const s = { id: `s${catalog.subjects.length + 1}`, title, archivedAt: null }; catalog.subjects.push(s); return s; }),
      linkSubject: vi.fn(async () => ({})),
      archiveNode: vi.fn(async (kind, id, archived) => { catalog.subjects.find((s) => s.id === id).archivedAt = archived ? "2026-12-01" : null; }),
    },
  };
  return { ctx, catalog, errors };
}
const view = () => { const v = new El("div"); document.body.append(v); return v; };
const titles = (v) => v.querySelectorAll(".resource-card-title").map((b) => b.textContent);
const tick = () => new Promise((r) => setTimeout(r, 0));
async function create(v, name, courseId = "") {
  const form = v.querySelector(".add-subject form");
  form.elements.namedItem("title").value = name;
  form.elements.namedItem("courseId").value = courseId;
  form.dispatchEvent({ type: "submit", preventDefault() {} });
  await tick();
  return form;
}
const SUBJECTS = () => [
  { id: "a", title: "Accounting", archivedAt: null },
  { id: "b", title: examFolderTitle("BHEL"), archivedAt: null },
  { id: "n", title: examFolderTitle("NMDC"), archivedAt: "2026-11-30" },
];

describe("Model Question Sets tab: its own render path", () => {
  it("lists only exam folders, by exam name; Study Resources lists only the other subjects", async () => {
    const { ctx } = setup(SUBJECTS());
    const sets = view();
    await renderSets(ctx, sets);
    expect(sets.querySelector("h2").textContent).toBe("All Exam Folders");
    expect(titles(sets)).toEqual(["BHEL", "NMDC"]);                    // NMDC is archived: listed below with Restore
    expect(sets.querySelector('[aria-label="Restore exam folder NMDC"]')).not.toBeNull();
    const study = view();
    await renderStudy(ctx, study);
    expect(study.querySelector("h2").textContent).toBe("All Subjects");
    expect(titles(study)).toEqual(["Accounting", "Course-level documents"]);
  });

  it("a new exam folder is saved with the exact title the public pages read", async () => {
    const { ctx } = setup(SUBJECTS());
    const v = view();
    await renderSets(ctx, v);
    await create(v, "  Coal India ");
    expect(ctx.api.createSubject).toHaveBeenCalledWith({ title: examFolderTitle("Coal India"), description: "" });
    expect(v.querySelector("h2").textContent).toBe("Coal India");     // the new folder opens at once
  });

  it("refuses a second folder for an exam that already has one, archived or not, whatever the case", async () => {
    const { ctx } = setup(SUBJECTS());
    const v = view();
    await renderSets(ctx, v);
    let form = await create(v, "bhel");
    expect(form.querySelector('[data-error="title"]').textContent).toMatch(/"BHEL" already exists\. Open it instead\./);
    form = await create(v, "NMDC");
    expect(form.querySelector('[data-error="title"]').textContent).toMatch(/"NMDC" already exists \(archived: restore it below\)/);
    expect(ctx.api.createSubject).not.toHaveBeenCalled();
  });

  it("when adding the new folder to a course fails, the folder is still shown and the owner is told", async () => {
    const { ctx, errors } = setup(SUBJECTS());
    ctx.api.linkSubject.mockRejectedValueOnce(new ApiError(409, "CONFLICT", "That course is archived."));
    const v = view();
    await renderSets(ctx, v);
    await create(v, "SAIL", "c1");
    expect(errors).toEqual([]);
    expect(v.querySelector("h2").textContent).toBe("SAIL");
    const alert = document.body.querySelector(".psu-toast-danger");
    expect(alert.textContent).toMatch(/"SAIL" was created but not added to the course: That course is archived\. Add it from Courses & Pricing\./);
    expect(ctx.api.createSubject).toHaveBeenCalledTimes(1);
  });

  it("an archived exam folder can be restored from the tab", async () => {
    const { ctx, catalog } = setup(SUBJECTS());
    const v = view();
    await renderSets(ctx, v);
    v.querySelector('[aria-label="Restore exam folder NMDC"]').click();
    await tick();
    expect(ctx.api.archiveNode).toHaveBeenCalledWith("subject", "n", false);
    expect(catalog.subjects.find((s) => s.id === "n").archivedAt).toBeNull();
    expect(v.querySelector('[aria-label="Restore exam folder NMDC"]')).toBeNull();
  });

  it("a request that finishes after the owner switched tabs leaves the other tab where the owner put it", async () => {
    const { ctx } = setup(SUBJECTS());
    let finish;
    ctx.api.createSubject.mockImplementationOnce(({ title }) => new Promise((r) => {
      finish = () => { const s = { id: "late", title, archivedAt: null }; ctx.catalog.subjects.push(s); r(s); };
    }));
    const sets = view();
    await renderSets(ctx, sets);
    await create(sets, "GAIL");                                       // still waiting on the server
    sets.remove();
    const study = view();
    await renderStudy(ctx, study);
    study.querySelector(".resource-card-title").click();              // open Accounting
    expect(study.querySelector("h2").textContent).toBe("Accounting");
    finish();
    await tick();
    const again = view();                                             // Study Resources drawn again keeps its place
    await renderStudy(ctx, again);
    expect(again.querySelector("h2").textContent).toBe("Accounting");
  });
});

// D89: the production case. "Accounting" published with its chapter, but its only file a draft: students (and the
// homepage card) see nothing, so the admin says so beside the Published badge until a file is published.
describe("D89 a published subject or chapter with no published file is flagged", () => {
  const warns = (v) => v.querySelectorAll(".nothing-live").map((b) => b.textContent);
  let seq = 0;
  function accounting(fileState, subjectPublished = "2026-12-07") {
    const id = `acc${(seq += 1)}`;   // the tab remembers the last opened subject: a fresh id starts on the subject list
    const { ctx, catalog } = setup([{ id, title: "Accounting", archivedAt: null, publishedAt: subjectPublished }]);
    catalog.chapters.push({ id: "c", subjectId: id, title: "leases", archivedAt: null, publishedAt: "2026-12-07" });
    catalog.assets.push({ id: "f", kind: "SUMMARY_PDF", chapterId: "c", title: "Leases notes", state: fileState });
    return ctx;
  }

  it("draft file: warning on the subject card, the subject page and the chapter row", async () => {
    const v = view();
    await renderStudy(accounting("draft"), v);
    expect(warns(v)).toEqual(["No published files: students see nothing in this subject yet"]);
    v.querySelectorAll("button").find((b) => b.textContent === "Open").click();
    await tick();
    expect(warns(v)).toEqual(["No published files: students see nothing in this subject yet",
      "No published files: students see nothing in this chapter yet"]);
  });

  it("published file: no warning; unpublished subject: no warning (its own Unpublished badge says it)", async () => {
    const v = view();
    await renderStudy(accounting("published"), v);
    expect(warns(v)).toEqual([]);
    const w = view();
    await renderStudy(accounting("draft", null), w);
    expect(warns(w)).toEqual([]);
  });
});

// D90: each chapter row says whether students see Practice MCQs, from the same public outline the site reads.
describe("D90 a chapter row says whether Practice MCQs show on the site", () => {
  const status = (v) => v.querySelectorAll(".practice-status").map((b) => b.textContent);
  let seq = 0;
  async function chapterRow(courses) {
    const id = `prac${(seq += 1)}`;
    const { ctx, catalog } = setup([{ id, title: "Accounting", archivedAt: null, publishedAt: "2026-12-07" }]);
    catalog.chapters.push({ id: "c1", subjectId: id, title: "leases", archivedAt: null, publishedAt: "2026-12-07" });
    ctx.api.publicCourses = async () => courses;
    const v = view();
    await renderStudy(ctx, v);
    v.querySelectorAll("button").find((b) => b.textContent === "Open").click();
    await tick();
    return v;
  }
  it("0 questions (or the outline unavailable): hidden on site", async () => {
    expect(status(await chapterRow({ courses: [] }))).toEqual(["Practice MCQs: 0 questions — hidden on site"]);
    expect(status(await chapterRow(null))).toEqual(["Practice MCQs: 0 questions — hidden on site"]);
  });
  it("published questions in the public outline: shown on site, with the count", async () => {
    const v = await chapterRow({ courses: [{ id: "k", subjects: [{ chapters: [{ id: "c1", practiceQuestions: 12 }] }] }] });
    expect(status(v)).toEqual(["Practice MCQs: 12 questions — shown on site"]);
  });
});
