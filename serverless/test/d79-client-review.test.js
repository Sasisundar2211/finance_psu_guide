// D79 (client review polish): Study resources Subject → Chapter → materials, the student dialog, the site-wide
// latest-notification popup, Model Question Sets numbering and the homepage section heading. The real files run in a
// minimal DOM shim; layout, focus order, axe and reflow at 320–1920 px are covered by the browser run with the release.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { GROUPS, groupIndex } from "../public/admin/ui/resources.js";
import { RESOURCE_TYPES } from "../public/admin/model.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ux = read("public/static/js/ux.js");
const css = read("public/static/css/site.css");
const home = read("public/index.html");
const students = read("public/admin/ui/students.js");
const resources = read("public/admin/ui/resources.js");
const papers = read("public/admin/ui/papers.js");
const announcements = read("public/admin/ui/announcements.js");

function element(tag) {
  return { tagName: tag.toUpperCase(), children: [], attrs: {}, dataset: {}, listeners: {}, hidden: false, className: "", textContent: "", open: false,
    append(...k) { this.children.push(...k); }, replaceChildren(...k) { this.children = k; }, remove() { this.removed = true; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, focus() {},
    showModal() { this.open = true; }, close() { this.open = false; for (const f of this.listeners.close || []) f(); },
    getBoundingClientRect: () => ({ left: 100, right: 500, top: 100, bottom: 400 }) };
}
const texts = (n) => [n.textContent, ...n.children.flatMap(texts)].filter(Boolean);

// One page load of ux.js with a shared localStorage; returns the dialogs it opened.
function runPopup(items, { page = "courses", storage = new Map() } = {}) {
  const body = element("body");
  body.dataset.page = page;
  const window = { localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) },
    sessionStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: true }), addEventListener() {}, scrollY: 0, innerHeight: 800 };
  const strip = element("aside");
  strip.querySelector = () => element("p");
  const document = { documentElement: { setAttribute() {}, getAttribute: () => null }, body, readyState: "loading", activeElement: body,
    addEventListener() {}, querySelector: () => null, getElementById: (id) => (id === "announce-strip" ? strip : null), createElement: element };
  window.document = document;
  vm.runInNewContext(ux, { window, document, Date, JSON, Math, String, Boolean, WeakMap, Map, Set, Object, Array, HTMLDialogElement: function () {} });
  window.PSUUX.announcementBar(items);
  return { dialogs: body.children.filter((c) => c.tagName === "DIALOG"), storage, key: window.PSUUX.announcementKey };
}
const A = { id: "a1", kind: "important", title: "Exam notified", shortMessage: "Apply by 5 Dec", linkUrl: "/courses/", priority: 9, startsAt: "2026-12-01T00:00:00Z", expiresAt: null };
const B = { id: "b2", kind: "general", title: "New mock", shortMessage: "Open now", linkUrl: null, priority: 1, startsAt: "2026-12-01T00:00:00Z", expiresAt: null };

describe("D79-3 latest-notification popup", () => {
  it("opens one accessible modal dialog for the highest-priority announcement", () => {
    const { dialogs } = runPopup([A, B]);
    expect(dialogs).toHaveLength(1);
    const d = dialogs[0];
    expect(d.open).toBe(true);
    expect(d.attrs).toMatchObject({ role: "dialog", "aria-modal": "true", "aria-labelledby": "announce-popup-title", "aria-describedby": "announce-popup-msg" });
    expect(texts(d)).toEqual(["Important", "Exam notified", "Apply by 5 Dec", "Read more", "Close"]);
  });
  it("closing it (Close, Escape or backdrop all end in close) hides it on the next page load", () => {
    const storage = new Map();
    runPopup([A, B], { storage }).dialogs[0].close();
    expect(JSON.parse(storage.get("psu.announcement.dismissed"))).toHaveLength(1);
    const next = runPopup([A, B], { storage });
    expect(texts(next.dialogs[0])).toContain("New mock");   // the next one not yet closed
    next.dialogs[0].close();
    expect(runPopup([A, B], { storage }).dialogs).toHaveLength(0);
  });
  it("an owner edit or a new announcement shows it again; the key is <id>:<version hash>", () => {
    const storage = new Map();
    const { key, dialogs } = runPopup([A], { storage });
    dialogs[0].close();
    expect(key(A)).toMatch(/^a1:[0-9a-f]{1,8}$/);
    expect(key({ ...A })).toBe(key(A));
    expect(key({ ...A, shortMessage: "Apply by 6 Dec" })).not.toBe(key(A));
    expect(runPopup([{ ...A, title: "Exam notified (corrected)" }], { storage }).dialogs).toHaveLength(1);
    expect(runPopup([{ ...A, id: "c3" }], { storage }).dialogs).toHaveLength(1);
  });
  it("a backdrop click closes it; a click inside the box does not", () => {
    const d = runPopup([A]).dialogs[0];
    const click = d.listeners.click[0];
    click({ target: d, clientX: 200, clientY: 200 });
    expect(d.open).toBe(true);
    click({ target: d, clientX: 20, clientY: 20 });
    expect(d.open).toBe(false);
  });
  it("never on the owner page, a timed attempt, the reader or practice; nothing with no announcement", () => {
    for (const page of ["admin", "mock-attempt", "reader", "practice"]) expect(runPopup([A], { page }).dialogs, page).toHaveLength(0);
    expect(runPopup([]).dialogs).toHaveLength(0);
  });
  it("is styled from theme tokens (light and dark) with a scrim, and the admin says publishing triggers it", () => {
    expect(css).toMatch(/\.announce-popup, \.psu-dialog \{[^}]*background: var\(--bs-body-bg\)/);
    expect(css).toContain(".announce-popup::backdrop, .psu-dialog::backdrop");
    expect(announcements).toContain("Site-wide pop-up: publishing an announcement, or saving changes to a published one");
  });
});

describe("D79-2 student details and access in a modal dialog", () => {
  it("is a native modal dialog with role, aria-modal and a label; Escape, backdrop and Close all close it", () => {
    expect(students).toContain("node('dialog', 'psu-dialog')");
    expect(students).toContain("dialog.setAttribute('role', 'dialog')");
    expect(students).toContain("dialog.setAttribute('aria-modal', 'true')");
    expect(students).toContain("dialog.setAttribute('aria-labelledby', 'student-dialog-title')");
    expect(students).toContain("dialog.showModal()");
    expect(students).toMatch(/e\.target === dialog && \(e\.clientX < r\.left/);
  });
  it("restores focus to the opener (or the student's row) and keeps results visible inside the modal", () => {
    expect(students).toContain("opener = document.activeElement");
    expect(students).toContain("opener && opener.isConnected ? opener : results.querySelector");
    expect(students).toContain("dialog.append(toastRegion())");
    expect(students).toContain("document.body.append(toastRegion())");
  });
  it("keeps the audited reveal/copy and grant, change end date and revoke controls; never auto-opens on re-render", () => {
    for (const s of ["ctx.api.studentDetail(", "copyButton(", "'Reveal number'", "'Grant access'", "'Save end date'", "'Revoke access'", "'Grant mock access'"]) {
      expect(students).toContain(s);
    }
    expect(students).not.toContain("if (current) await showStudent();");
  });
});

describe("D79-1 Study resources: Subject → Chapter → materials", () => {
  it("creates a subject (optionally in a course) and its chapters on the tab itself", () => {
    expect(resources).toContain("ctx.api.createSubject({ title, description: '' })");
    expect(resources).toContain("try { await ctx.api.linkSubject(v.courseId, made.id); }");   // D85a: a failed link still shows the subject
    expect(resources).toContain("examFolderName(s.title) ? addTopicForm(ctx, s, afterAdd) : addChapterForm(ctx, s, afterAdd)");
  });
  it("groups materials as (a) Summary Notes, (b) MCQs, (c) Mind Maps, then Other (D77 order)", () => {
    expect(GROUPS.map((g) => g.label)).toEqual(["(a) Summary Notes", "(b) MCQs", "(c) Mind Maps", "Other documents"]);
    expect(RESOURCE_TYPES.map((t) => t.kind).sort((x, y) => groupIndex(x) - groupIndex(y)))
      .toEqual(["STUDY_PDF", "SUMMARY_PDF", "MCQ_PDF", "MIND_MAP_PDF", "OTHER_PDF"].sort((x, y) => groupIndex(x) - groupIndex(y)));
    expect(groupIndex("SUMMARY_PDF")).toBe(0);
    expect(groupIndex("MCQ_PDF")).toBe(1);
    expect(groupIndex("MIND_MAP_PDF")).toBe(2);
    expect(groupIndex("OTHER_PDF")).toBe(3);
    expect(groupIndex("MODEL_PDF")).toBe(3);
  });
  it("asks for no thumbnail image on materials or papers", () => {
    for (const src of [resources, papers]) expect(src).not.toMatch(/accept: 'image|setThumbnail/);
  });
});

describe("D79-4 Model Question Sets numbering and D79-5 heading", () => {
  it("numbers each card in its corner without changing the card's own content", () => {
    const pages = read("public/static/js/pages.js");
    expect(pages.match(/cardNumber\(grid\.children\.length \+ 1\)/g)).toHaveLength(2);
    expect(css).toMatch(/\.card-num \{ position: absolute;[^}]*\}/);
    expect(css).toContain(".card:has(> .card-num) > .card-body { padding-right: 3.25rem; }");
  });
  it("the homepage section reads 'Four Ways to Prepare for Finance PSU Exams'", () => {
    expect(home).toContain('<h2 id="offer-heading">Four Ways to Prepare for Finance PSU Exams</h2>');
    expect(home).not.toContain("Four Tools");
  });
});
