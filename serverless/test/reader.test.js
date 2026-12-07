// Study material reader (F2, CL-15, D11.4/D15) and library labels (F3/F4). Runs the real
// public/static/js/reader.js and pages.js with minimal DOM shims; PDF.js is stubbed.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url));
const readerSrc = read("static/js/reader.js").toString("utf8");
const pagesSrc = read("static/js/pages.js").toString("utf8");
const readerHtml = read("library/read/index.html").toString("utf8");
const ID = "44444444-4444-4444-8444-444444444444";

function element() {
  const n = {
    replaceChildren(...kids) { n.kids = kids; },
    disabled: false, hidden: false, className: "", textContent: "", style: {}, attrs: {}, handlers: {},
    clientWidth: 800, width: 0, height: 0,
    addEventListener(type, fn) { n.handlers[type] = fn; },
    setAttribute(k, v) { n.attrs[k] = v; },
    getContext: () => ({}),
  };
  return n;
}

async function runReader(search, respond, getTextContent, { withoutText = false } = {}) {
  const ids = ["pdf-viewer", "pdf-stage", "pdf-canvas", "pdf-status", "pdf-prev", "pdf-next", "pdf-zoom-out",
    "pdf-zoom-in", "pdf-fullscreen", "pdf-page-num", "pdf-page-count", "pdf-text"];
  const els = Object.fromEntries(ids.map((id) => [id, element()]));
  if (withoutText) delete els["pdf-text"];
  const fetched = [];
  const docs = [];
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    getDocument(args) {
      docs.push(args);
      const page = { getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }), render: () => ({ promise: Promise.resolve() }), getTextContent: getTextContent || (async () => ({ items: [] })) };
      return { promise: Promise.resolve({ numPages: 2, getPage: async () => page }) };
    },
  };
  const window = {
    location: { search }, devicePixelRatio: 1, print() { window.printed = true; },
    addEventListener(type, fn) { winHandlers[type] = fn; },
    PSU: { apiFetch: async (url) => { fetched.push(url); return respond(url); } },
  };
  const blobUrls = [];
  const docHandlers = {};
  const winHandlers = {};
  const ctx = {
    window, globalThis: null, URLSearchParams, Uint8Array,
    URL: { createObjectURL: (b) => { blobUrls.push(b); return "blob:x"; } },
    document: { getElementById: (id) => els[id], createElement: () => ({ textContent: "" }), addEventListener(type, fn) { docHandlers[type] = fn; }, fullscreenElement: null },
  };
  ctx.globalThis = { pdfjsLib };
  ctx.pdfjsLib = pdfjsLib;
  vm.runInContext(readerSrc, vm.createContext(ctx));
  await window.PSUReader.ready;
  await new Promise((resolve) => setTimeout(resolve, 0)); // start() does not wait for the first page to finish drawing
  return { els, fetched, docs, blobUrls, window, pdfjsLib, docHandlers, winHandlers };
}
const pdf = () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });

describe("reader page", () => {
  it("D43: page, zoom and fullscreen controls; no print or download control, link or handler", () => {
    for (const id of ["pdf-prev", "pdf-next", "pdf-zoom-in", "pdf-zoom-out", "pdf-fullscreen"]) {
      expect(readerHtml).toContain(`id="${id}"`);
    }
    expect(readerHtml).not.toContain('id="pdf-print"');
    expect(readerHtml).not.toMatch(/<button[^>]*>\s*Print\s*</i);
    expect(readerHtml).not.toMatch(/download/i);
    expect(readerSrc).not.toMatch(/createObjectURL|\.download\b|location\.href\s*=|window\.print|\bprint\(\)/);
  });

  it("loads the pinned, unmodified PDF.js files", () => {
    const sha = (p) => createHash("sha256").update(read(p)).digest("hex");
    expect(sha("static/vendor/pdfjs-6.3.289/pdf.min.mjs")).toBe("f80490490320511e5df18c580b9edd6b5db8058dceebaf6f161992e0a964b9e2");
    expect(sha("static/vendor/pdfjs-6.3.289/pdf.worker.min.mjs")).toBe("8ab0e5e30031b4a06ecfddd5ae9562f0227f830ee7ec9ed1a968b134243d2386");
    const sri = createHash("sha384").update(read("static/vendor/pdfjs-6.3.289/pdf.min.mjs")).digest("base64");
    expect(sri).toBe("z3N/QnTq7KUG0r5jEmpE9EQ2Yw9XQxeHTtq/XWs9uR7UDmdiZAI2xGZ7t151ou8z"); // Django's pin
  });

  it("ships every PDF.js add-on file unmodified (jsDelivr SHA-256 manifest), incl. no-WASM decoders", () => {
    const lines = read("static/vendor/pdfjs-6.3.289/ADDONS-SHA256.txt").toString("utf8").trim().split(/\r?\n/);
    expect(lines.length).toBe(200);
    for (const line of lines) {
      const [name, hash] = line.split(" ");
      const got = createHash("sha256").update(read(`static/vendor/pdfjs-6.3.289${name}`)).digest("base64");
      expect(got, name).toBe(hash);
    }
    for (const f of ["openjpeg_nowasm_fallback.js", "jbig2_nowasm_fallback.js"]) {
      expect(lines.some((l) => l.startsWith(`/wasm/${f} `)), f).toBe(true);
    }
  });
});

describe("reader.js", () => {
  const words = (r) => r.els["pdf-text"].kids.map((k) => k.textContent);
  it("D53-6: gives screen readers the current page's words, as text, line by line", async () => {
    const r = await runReader(`?id=${ID}`, pdf, async () => ({ items: [{ str: "<b>Income", hasEOL: false }, { str: " Tax</b>", hasEOL: true }, { str: "Chapter 1", hasEOL: true }] }));
    expect(words(r)).toEqual(["<b>Income Tax</b>", "Chapter 1"]);
    expect(r.fetched).toEqual([`/api/assets/${ID}/pdf`]);
  });
  it("D53-6: a scanned page says it has no text, and a failed text read does not break the page", async () => {
    const none = await runReader(`?id=${ID}`, pdf);
    expect(words(none)[0]).toMatch(/no readable text/);
    const broken = await runReader(`?id=${ID}`, pdf, async () => { throw new Error("x"); });
    expect(words(broken)[0]).toMatch(/no readable text/);
    expect(broken.els["pdf-status"].hidden).toBe(true);
  });
  it("D53-6: a page whose text region is missing still draws, for pages cached across a rollback", async () => {
    const r = await runReader(`?id=${ID}`, pdf, async () => ({ items: [{ str: "x", hasEOL: true }] }), { withoutText: true });
    expect(r.els["pdf-status"].hidden).toBe(true);
  });
  it("D53-6: a failed draw leaves no words from an earlier page, and the scrolling page view can be reached by keyboard", async () => {
    expect(readerSrc.indexOf("pageText?.replaceChildren(); // never")).toBeLessThan(readerSrc.indexOf("await page.render("));
    expect(readerHtml).toMatch(/id="pdf-stage"[^>]*tabindex="0"/);
  });
  it("D53-6: adds no download, print, blob URL or innerHTML path", () => {
    expect(readerSrc).not.toMatch(/innerHTML|createObjectURL|window\.print/);
    expect(readerHtml).toMatch(/<div id="pdf-text" class="visually-hidden d-print-none" role="region" aria-label="Text of this page">/);
  });
  it("student: ONE authorized GET of the PDF route; PDF.js gets bytes, never a URL", async () => {
    const r = await runReader(`?id=${ID}`, pdf);
    expect(r.fetched).toEqual([`/api/assets/${ID}/pdf`]);
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0].data).toBeInstanceOf(Uint8Array);
    expect(r.docs[0].url).toBeUndefined();
    expect(r.docs[0].isEvalSupported).toBe(false);
    // Image decoders / fonts / cmaps (JPEG 2000 + JBIG2 rendered blank without these).
    expect(r.docs[0]).toMatchObject({
      wasmUrl: "/static/vendor/pdfjs-6.3.289/wasm/",
      standardFontDataUrl: "/static/vendor/pdfjs-6.3.289/standard_fonts/",
      cMapUrl: "/static/vendor/pdfjs-6.3.289/cmaps/", cMapPacked: true,
      iccUrl: "/static/vendor/pdfjs-6.3.289/iccs/",
    });
    expect(r.pdfjsLib.GlobalWorkerOptions.workerSrc).toBe("/static/vendor/pdfjs-6.3.289/pdf.worker.min.mjs");
    expect(r.blobUrls).toHaveLength(0);
    expect(r.els["pdf-page-count"].textContent).toBe("2");
    expect(r.els["pdf-zoom-in"].disabled).toBe(false);   // zoom, paging and fullscreen work once loaded
    expect(r.els["pdf-next"].disabled).toBe(false);
    r.els["pdf-next"].handlers.click();
    expect(r.els["pdf-page-num"].textContent).toBe("2");
    expect(typeof r.els["pdf-fullscreen"].handlers.click).toBe("function");
    expect(r.window.printed).toBeUndefined();
  });

  it("D43: Ctrl/⌘+P, Ctrl/⌘+S and the canvas context menu are refused; other keys are untouched", async () => {
    const r = await runReader(`?id=${ID}`, pdf);
    const press = (init) => {
      const e = { ...init, prevented: false, preventDefault() { e.prevented = true; } };
      r.docHandlers.keydown(e);
      return e.prevented;
    };
    expect(press({ key: "p", ctrlKey: true })).toBe(true);
    expect(press({ key: "P", metaKey: true })).toBe(true);
    expect(press({ key: "s", ctrlKey: true })).toBe(true);
    for (const e of [{ key: "p" }, { key: "ArrowRight" }, { key: "Tab" }, { key: "c", ctrlKey: true }, { key: "p", ctrlKey: true, altKey: true }]) {
      expect(press(e), JSON.stringify(e)).toBe(false);
    }
    const menu = { prevented: false, preventDefault() { menu.prevented = true; } };
    r.els["pdf-canvas"].handlers.contextmenu(menu);
    expect(menu.prevented).toBe(true);
  });

  it("owner preview uses the owner-only preview route", async () => {
    const r = await runReader(`?id=${ID}&preview=1`, pdf);
    expect(r.fetched).toEqual([`/api/admin/assets/${ID}/preview`]);
  });

  it("invalid id → message, no request", async () => {
    for (const search of ["", "?id=../../x", `?id=${ID}x`]) {
      const r = await runReader(search, pdf);
      expect(r.fetched).toHaveLength(0);
      expect(r.els["pdf-status"].textContent).toBe("This study material link is not valid.");
    }
  });

  it("refusals are explained and never parsed as PDF data", async () => {
    for (const [status, text] of [[404, "may need course access"], [403, "do not have access"], [500, "temporarily unavailable"]]) {
      const r = await runReader(`?id=${ID}`, () => new Response("{}", { status }));
      expect(r.docs).toHaveLength(0);
      expect(r.els["pdf-status"].textContent).toContain(text);
      expect(r.els["pdf-zoom-in"].disabled).toBe(true);
    }
  });

  it("login gone / displaced (apiFetch returned null: page is leaving) → nothing rendered", async () => {
    const r = await runReader(`?id=${ID}`, () => null);
    expect(r.docs).toHaveLength(0);
  });
});

// Library: subject → chapter grouping (F4), reader links (F2), access labels (F3).
function runLibrary({ catalog, readable, nonce = "n-1", search = "", myCourses = [], courses = null, prices = null, owner = false }) {
  const made = [];
  const make = (tag) => {
    const n = { tag, children: [], dataset: {}, attrs: {}, className: "", textContent: "", href: "",
      append(...c) { n.children.push(...c); }, setAttribute(k, v) { n.attrs[k] = v; }, addEventListener() {} };
    made.push(n);
    return n;
  };
  const root = make("div");
  const apiCalls = [];
  const rpcCalls = [];
  const psu = {
    apiFetch: async (url) => { apiCalls.push(url); return readable === undefined ? null : readable === 500 ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(readable)); },
    rpc: async (name) => { rpcCalls.push(name); if (myCourses === 500) throw new Error("HTTP_500"); return myCourses; },
  };
  const store = new Map(nonce ? [["psu.session", nonce], ...(owner ? [["psu.owner", nonce]] : [])] : []);
  const ctx = {
    window: { location: { search }, PSU: psu }, PSU: psu, URLSearchParams, Response,
    localStorage: { getItem: (k) => store.get(k) ?? null },
    fetch: async (url) => new Response(JSON.stringify(prices && url === "/api/prices" ? prices
      : courses && url === "/api/courses" ? { courses } : catalog)),
    // Like a real document, querySelectorAll exists (the library page has no password toggles).
    document: { body: { dataset: { page: "library" } }, querySelector: (s) => (s === "#library" ? root : make("div")),
      querySelectorAll: () => [], createElement: make },
  };
  vm.runInContext(pagesSrc, vm.createContext(ctx));
  return { made, apiCalls, rpcCalls, done: new Promise((r) => setTimeout(r, 20)) };
}
const catalog = [
  { id: "a1", kind: "MCQ_PDF", title: "Partnership MCQs", chapterId: "c1", chapterTitle: "Partnership", subjectTitle: "Financial Accounting" },
  { id: "a2", kind: "SUMMARY_PDF", title: "Partnership summary", chapterId: "c1", chapterTitle: "Partnership", subjectTitle: "Financial Accounting" },
];

describe("library", () => {
  it("groups by subject then chapter and names both (F4)", async () => {
    const t = runLibrary({ catalog, readable: ["a1", "a2"] });
    await t.done;
    const texts = t.made.map((n) => n.textContent);
    expect(texts).toContain("Financial Accounting");
    expect(texts).toContain("Partnership");
  });

  it("readable items link to the in-page reader; others say 'Course access required' (F2/F3)", async () => {
    const t = runLibrary({ catalog, readable: ["a1"] });
    await t.done;
    expect(t.apiCalls).toEqual(["/api/assets/readable"]);
    const link = t.made.find((n) => n.tag === "a" && n.dataset.assetId === "a1");
    expect([link.textContent, link.href]).toEqual(["Read on Website", "/library/read/?id=a1"]);
    const locked = t.made.find((n) => n.dataset.assetId === "a2");
    expect([locked.tag, locked.textContent]).toEqual(["span", "Course access required"]);
  });

  it("readable list failing (e.g. 0004 rolled back) → safe fallback: every item links to the reader", async () => {
    const t = runLibrary({ catalog, readable: 500 });
    await t.done;
    expect(t.apiCalls).toEqual(["/api/assets/readable"]);
    expect(t.made.filter((n) => n.tag === "a" && n.textContent === "Read on Website")).toHaveLength(2);
    expect(t.made.some((n) => n.textContent === "Course access required")).toBe(false);
  });

  // D85 (0034): Previous Papers list under their Subject folders, in the owner's order; one folder draws as before.
  it("previous papers group under subject headings in subject order; a single subject adds no heading", async () => {
    const paper = (id, subjectId, subjectTitle, subjectOrder) => ({ id, kind: "PAPER_PDF", title: id,
      paper: { company: "AAI", subjectId, subjectTitle, subjectOrder } });
    const t = runLibrary({ catalog: [paper("p1", "s-g", "General", 0), paper("p2", "s-n", "NMDC", 2),
      paper("p3", "s-a", "AAI", 1), paper("p4", "s-g", "General", 0)], readable: ["p1", "p2", "p3", "p4"] });
    await t.done;
    expect(t.made.filter((n) => n.tag === "h3").map((n) => n.textContent)).toEqual(["General", "AAI", "NMDC"]);
    expect(openLinks(t)).toEqual(["p1", "p4", "p3", "p2"]);
    const one = runLibrary({ catalog: [paper("p1", "s-g", "General", 0), paper("p4", "s-g", "General", 0)], readable: ["p1", "p4"] });
    await one.done;
    expect(one.made.filter((n) => n.tag === "h3")).toEqual([]);
    expect(openLinks(one)).toEqual(["p1", "p4"]);
  });

  // "Continue Learning" from My Courses (REQ-DASH-02): ?course=<id> narrows the view (display only).
  const C1 = "11111111-2222-4333-8444-555555555555";
  const openLinks = (t) => t.made.filter((n) => n.tag === "a" && n.textContent === "Read on Website").map((n) => n.dataset.assetId);

  it("?course=<own course> shows only that course's material, titled, with a Show all link", async () => {
    const t = runLibrary({ catalog, readable: ["a1", "a2"], search: `?course=${C1}`,
      myCourses: [{ id: C1, title: "Finance PSU Complete", assetIds: ["a2"] }] });
    await t.done;
    expect(t.rpcCalls).toEqual(["my_courses"]);
    expect(openLinks(t)).toEqual(["a2"]);
    expect(t.made.map((n) => n.textContent)).toContain("Course: Finance PSU Complete");
    expect(t.made.find((n) => n.textContent === "Show all materials").href).toBe("/library/");
  });

  it("?course=<not mine> or a failing lookup → everything, with a note (never an empty page)", async () => {
    for (const myCourses of [[{ id: "other", title: "X", assetIds: [] }], 500]) {
      const t = runLibrary({ catalog, readable: ["a1", "a2"], search: `?course=${C1}`, myCourses });
      await t.done;
      expect(openLinks(t).sort()).toEqual(["a1", "a2"]);
      expect(t.made.map((n) => n.textContent)).toContain("That course is not in your courses, so all materials are shown.");
    }
  });

  it("malformed ?course or signed-out visitor → no database lookup at all", async () => {
    for (const opts of [{ search: "?course=../../x" }, { search: `?course=${C1}`, nonce: null }]) {
      const t = runLibrary({ catalog, readable: ["a1", "a2"], ...opts });
      await t.done;
      expect(t.rpcCalls).toEqual([]);
      expect(openLinks(t)).toHaveLength(2);
    }
  });

  // D71: one row per readable topic; topics that share a number stay distinct; unpublished kinds are folded into
  // one "Coming soon" line per subject instead of a row under every topic.
  it("labels topics as 'Topic N (Title)' and folds what is not published yet once per subject", async () => {
    const mqs = [
      { id: "m1", kind: "MCQ_PDF", title: "Auditing", chapterId: "t4a", chapterTitle: "Topic 4 — Auditing", subjectTitle: "Model Question Sets" },
      { id: "m2", kind: "MCQ_PDF", title: "Overheads", chapterId: "t4b", chapterTitle: "Topic 4 — Overheads", subjectTitle: "Model Question Sets" },
      { id: "m3", kind: "MCQ_PDF", title: "Auditor", chapterId: "t5", chapterTitle: "Topic 5 — Companies Act — Auditor", subjectTitle: "Model Question Sets" },
    ];
    // D88: the folder shows only inside a course's own library view; plain /library/ is Study Material (test below).
    const subjects = [{ title: "Model Question Sets", chapters: mqs.map((a) => ({ id: a.chapterId, title: a.chapterTitle, practiceQuestions: 5 })) }];
    const t = runLibrary({ catalog: mqs, readable: ["m1", "m2", "m3"], search: `?course=${C1}`,
      myCourses: [{ id: C1, title: "AAI", assetIds: ["m1", "m2", "m3"] }], courses: [{ id: C1, subjects }] });
    await t.done;
    const texts = t.made.map((n) => n.textContent);
    for (const label of ["Topic 4 (Auditing)", "Topic 4 (Overheads)", "Topic 5 (Companies Act: Auditor)"]) expect(texts).toContain(label);
    expect(t.made.filter((n) => n.className === "lib-item")).toHaveLength(3);
    expect(texts.filter((x) => x === "Coming soon")).toHaveLength(0);
    // D90 (amends D71): no "Coming soon for …" fold and no guessed "Not published yet" line when nothing is waiting.
    expect(texts.filter((x) => /^Coming soon for |^Not published yet/.test(x))).toEqual([]);
    expect(t.made.filter((n) => n.tag === "a" && n.textContent === "Read on Website")).toHaveLength(3);
    expect(t.made.filter((n) => n.tag === "a" && n.textContent === "Practice MCQs")).toHaveLength(3);
  });

  // REQ-COURSE-05: practice is linked per chapter of the course, whether or not the chapter has a document yet.
  // D90: only while it has at least one published practice question (the next test).
  it.each([["beside a topic with a document", true], ["as the subject's only topic", false]])("a course topic without a document keeps its practice link (%s)", async (_, withDocument) => {
    const subjects = [{ title: "Financial Accounting", chapters: [...(withDocument ? [{ id: "c1", title: "Partnership" }] : []), { id: "c9", title: "Topic 9 — BRS", practiceQuestions: 4 }] }];
    const t = runLibrary({ catalog, readable: ["a1", "a2"], search: `?course=${C1}`,
      myCourses: [{ id: C1, title: "Course A", assetIds: withDocument ? ["a1", "a2"] : [] }], courses: [{ id: C1, subjects }] });
    await t.done;
    const row = t.made.find((n) => n.tag === "li" && n.dataset.chapterId === "c9");
    expect(row, "the topic is listed").toBeTruthy();
    const all = (n) => [n, ...n.children.flatMap((c) => (typeof c === "string" ? [] : all(c)))];
    const link = all(row).find((n) => n.tag === "a");
    expect([link.textContent, link.href]).toEqual(["Practice MCQs", "/library/practice/?chapter=c9"]);
    expect(all(row).map((n) => n.textContent)).toContain("Topic 9 (BRS)");
    // nothing readable in the subject: no "0 topics" line, and the fold is open so the practice link is in view
    expect(t.made.some((n) => /^0 topics/.test(n.textContent))).toBe(false);
    expect(Boolean(t.made.find((n) => n.className === "lib-soon").open)).toBe(!withDocument);
  });

  it("D90: a topic with no document and no practice question is not listed, and no empty 'Coming soon for …' heading is drawn", async () => {
    const subjects = [{ title: "Financial Accounting", chapters: [{ id: "c1", title: "Partnership" }, { id: "c9", title: "Topic 9 — BRS", practiceQuestions: 0 }] }];
    const t = runLibrary({ catalog, readable: ["a1", "a2"], search: `?course=${C1}`,
      myCourses: [{ id: C1, title: "Course A", assetIds: ["a1", "a2"] }], courses: [{ id: C1, subjects }] });
    await t.done;
    expect(t.made.some((n) => n.dataset.chapterId === "c9")).toBe(false);
    expect(t.made.some((n) => n.className === "lib-soon" || /^Coming soon for /.test(n.textContent))).toBe(false);
    expect(t.made.some((n) => n.textContent === "Practice MCQs")).toBe(false);
  });

  it("signed-out visitors: no access lookup (no login redirect from a public page), reader links", async () => {
    const t = runLibrary({ catalog, readable: [], nonce: null });
    await t.done;
    expect(t.apiCalls).toHaveLength(0);
    expect(t.made.filter((n) => n.tag === "a" && n.textContent === "Read on Website")).toHaveLength(2);
  });
});

// D77 (client, 2026-11-30): inside a Study Material chapter, (a) Summary Notes, (b) MCQs (MCQ PDFs + Practice MCQs), (c) Mind Maps.
describe("D77 Study Material chapter: (a) Summary Notes, (b) MCQs, (c) Mind Maps", () => {
  const all = (n) => [n, ...n.children.flatMap((c) => (typeof c === "string" ? [] : all(c)))];
  const doc = (id, kind, title) => ({ id, kind, title, chapterId: "c1", chapterTitle: "Chapter 1", subjectTitle: "Accounts" });
  const withPractice = (n) => [{ id: "k", subjects: [{ title: "Accounts", chapters: [{ id: "c1", title: "Chapter 1", practiceQuestions: n }] }] }];
  const groupsOf = (t, chapterId = "c1") => all(t.made.find((n) => n.tag === "li" && n.dataset.chapterId === chapterId)).filter((n) => n.className === "lib-group")
    .map((g) => [g.children[0].textContent, all(g).filter((n) => n.tag === "a").map((n) => n.dataset.assetId || n.textContent)]);
  it("orders and labels the chapter's resources whatever order they were published in", async () => {
    const t = runLibrary({ catalog: [doc("m1", "MIND_MAP_PDF", "Map"), doc("q1", "MCQ_PDF", "MCQs one"), doc("n1", "STUDY_PDF", "Notes"),
      doc("s1", "SUMMARY_PDF", "Summary"), doc("q2", "MCQ_PDF", "MCQs two"), doc("o1", "OTHER_PDF", "Extra")], readable: null, courses: withPractice(3) });
    await t.done;
    expect(groupsOf(t)).toEqual([["(a) Summary Notes", ["s1", "n1"]], ["(b) MCQs", ["q1", "q2", "Practice MCQs"]], ["(c) Mind Maps", ["m1"]], ["Other", ["o1"]]]);
    const a = t.made.find((n) => n.tag === "a" && n.dataset.assetId === "m1");
    expect(a.attrs["aria-label"]).toBe("Read on Website: Map: Chapter 1");
  });
  // D90: (b) and Practice MCQs only when the chapter has an MCQ PDF or at least one published practice question.
  it("shows only the groups that have something; (b) appears for practice questions alone, never empty", async () => {
    const none = runLibrary({ catalog: [doc("s1", "SUMMARY_PDF", "Summary")], readable: null, courses: withPractice(0) });
    await none.done;
    expect(groupsOf(none)).toEqual([["(a) Summary Notes", ["s1"]]]);
    expect(none.made.some((n) => n.textContent === "Practice MCQs")).toBe(false);
    const some = runLibrary({ catalog: [doc("s1", "SUMMARY_PDF", "Summary")], readable: null, courses: withPractice(2) });
    await some.done;
    expect(groupsOf(some)).toEqual([["(a) Summary Notes", ["s1"]], ["(b) MCQs", ["Practice MCQs"]]]);
    expect(some.made.map((n) => n.textContent)).toContain("2 questions with instant feedback");
    const pdfOnly = runLibrary({ catalog: [doc("q1", "MCQ_PDF", "MCQs one")], readable: null });   // /api/courses unavailable
    await pdfOnly.done;
    expect(groupsOf(pdfOnly)).toEqual([["(b) MCQs", ["q1"]]]);
  });
  it("D90: one document per row, its title and type on the left and one action on the right", async () => {
    const t = runLibrary({ catalog: [doc("s1", "SUMMARY_PDF", "Summary"), doc("n1", "STUDY_PDF", "Notes")], readable: null });
    await t.done;
    const rows = t.made.filter((n) => n.className === "lib-doc");
    expect(rows.map((r) => r.children.map((c) => c.className))).toEqual([["lib-doc-text", "lib-doc-action"], ["lib-doc-text", "lib-doc-action"]]);
    expect(rows.map((r) => r.children[0].children.map((c) => c.textContent))).toEqual([["Summary", "Summary · PDF"], ["Notes", "Study material · PDF"]]);
    expect(rows.map((r) => r.children[1].children[0].dataset.assetId)).toEqual(["s1", "n1"]);
  });
  it("Model Question Sets folders keep their compact topic rows (no groups)", async () => {
    const set = { id: "x1", kind: "MCQ_PDF", title: "Set", chapterId: "t1", chapterTitle: "Topic 1 — Audit", subjectTitle: "Model Question Sets — NMDC" };
    const C = "11111111-2222-4333-8444-555555555555";
    const t = runLibrary({ catalog: [set], readable: ["x1"], search: `?course=${C}`, myCourses: [{ id: C, title: "NMDC", assetIds: ["x1"] }],
      courses: [{ id: C, subjects: [{ title: "Model Question Sets — NMDC", chapters: [{ id: "t1", title: "Topic 1 — Audit", practiceQuestions: 2 }] }] }] });
    await t.done;
    expect(t.made.some((n) => n.className === "lib-group")).toBe(false);
    expect(t.made.filter((n) => n.tag === "a" && n.textContent === "Practice MCQs")).toHaveLength(1);
  });

  // D88 (client bug, 2026-12-06): Study Material never shows the Model Question Sets folders; they have their own page.
  it("plain /library/ lists Study Material subjects only, never a Model Question Sets folder", async () => {
    const cat = [{ id: "m1", kind: "MCQ_PDF", title: "Set", chapterId: "t1", chapterTitle: "Topic 1 — Audit", subjectTitle: "Model Question Sets" },
      { id: "m2", kind: "MCQ_PDF", title: "Set", chapterId: "t2", chapterTitle: "Topic 1 — Audit", subjectTitle: "Model Question Sets — NMDC" },
      { id: "s1", kind: "SUMMARY_PDF", title: "Leases", chapterId: "c1", chapterTitle: "Leases", subjectTitle: "Accounting" }];
    for (const readable of [null, ["m1", "m2", "s1"]]) {
      const t = runLibrary({ catalog: cat, readable });
      await t.done;
      const headings = t.made.filter((n) => n.tag === "h2").map((n) => n.textContent);
      expect(headings).toContain("Accounting");
      expect(headings.filter((h) => /Model Question Sets/.test(h))).toEqual([]);
      expect(t.made.some((n) => n.dataset?.assetId === "m1" || n.dataset?.assetId === "m2")).toBe(false);
    }
  });
});

// D43 (supersedes D15 / P5): printing study material is not offered. The print stylesheet leaves the rendered
// page and the controls out of any printout; only the notice prints.
// D70 (client mandate 2026-11-20) restores D43 and supersedes the 9 November print permission.
describe("reader print policy (D70, restores D43)", () => {
  const css = read("static/css/site.css").toString("utf8");
  const print = css.slice(css.indexOf("@media print"), css.indexOf("\n}\n", css.indexOf("@media print")) + 2);
  it("hides everything in the viewer except the notice when printing", () => {
    // The only other print block is D68's, scoped to the owner analytics report; it never matches the reader.
    expect((css.match(/@media print/g) || []).length).toBe(2);
    expect(css.slice(css.indexOf("@media print", css.indexOf("@media print") + 1))).not.toMatch(/data-page="reader"|pdf-/);
    expect(print).toContain('body[data-page="reader"] #pdf-canvas { display: none !important; }');
    expect(print).toMatch(/body\[data-page="reader"\] #pdf-viewer > :not\(\.reader-print-notice\) \{ display: none !important; \}/);
    expect(readerHtml).toContain('<p class="reader-print-notice d-none d-print-block">Printing is not available for study material.</p>');
    expect(readerHtml.indexOf('id="pdf-viewer"')).toBeLessThan(readerHtml.indexOf("reader-print-notice"));
    expect(readerHtml.indexOf('id="pdf-viewer"')).toBeLessThan(readerHtml.indexOf('<canvas id="pdf-canvas"'));
  });
  it("no P5 print-layout rules remain (they fitted the page onto one printed sheet)", () => {
    expect(print).not.toMatch(/max-height: 97vh|break-inside: avoid/);
  });
  it("no Print control or print-only layout from the 9 November checklist remains", () => {
    expect(readerHtml).not.toContain("pdf-print");
    expect(readerHtml).not.toMatch(/Print current page|Printing uses the page/);
    expect(readerSrc).not.toMatch(/window\.print|\.print\(\)/);
    expect(print).not.toMatch(/#pdf-canvas \{ width: 100%/);
  });
  it("beforeprint blanks the canvas from script; afterprint restores it; no fetch either way", async () => {
    const r = await runReader(`?id=${ID}`, pdf);
    expect(r.els["pdf-canvas"].hidden).toBe(false);
    r.winHandlers.beforeprint();
    expect(r.els["pdf-canvas"].hidden).toBe(true);
    r.winHandlers.afterprint();
    expect(r.els["pdf-canvas"].hidden).toBe(false);
    expect(r.fetched).toEqual([`/api/assets/${ID}/pdf`]);
    expect(r.blobUrls).toEqual([]);
  });
});

// D88 (client bug, 2026-12-06): a document under a PAID chapter or subject showed "Read on Website" — the page looked only
// for a price on the document itself. Now the chapter's or subject's price locks it and offers Buy; the owner sees a note.
describe("D88 a parent's price locks its documents on the page", () => {
  const S = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const doc = { id: "d1", kind: "SUMMARY_PDF", title: "Leases notes", chapterId: "ch1", chapterTitle: "leases", subjectId: S,
    subjectTitle: "Accounting", accessPolicy: "entitled" };
  const price = (targetId) => ({ prices: [{ id: "pr1", kind: "chapter", targetId, pricePaise: 100, validityDays: 365, title: "x" }], free: [] });
  const all = (t) => t.made;
  const readLinks = (t) => all(t).filter((n) => n.tag === "a" && n.textContent === "Read on Website");
  const buyLinks = (t) => all(t).filter((n) => n.tag === "a" && /^Buy (full subject|full chapter|this file) · ₹/.test(n.textContent));

  // D90: the file row says which scope locks it; the one Buy sits on that chapter or subject and names it.
  it.each([["chapter", "ch1", "Buy full chapter · ₹1"], ["subject", S, "Buy full subject · ₹1"]])("signed out, a %s price locks the file and the header sells the whole %s — never Read on Website", async (scope, target, text) => {
    const t = runLibrary({ catalog: [doc], readable: undefined, nonce: null, prices: price(target) });
    await t.done;
    expect(readLinks(t)).toHaveLength(0);
    expect(all(t).some((n) => n.textContent === `Locked · in this ${scope}`)).toBe(true);
    expect(buyLinks(t).map((a) => [a.textContent, a.href])).toEqual([[text, "/buy/?price=pr1"]]);
    const texts = all(t).map((n) => n.textContent);
    expect(texts).toContain(scope === "subject" ? "Includes all 1 chapter (1 document)" : "Includes all 1 file in this chapter");
    expect(texts).toContain(scope === "subject" ? "Complete subject: Accounting" : "Chapter: leases");
    expect(texts).toContain("1 chapter · 1 document · Paid");
  });

  it("a file's own price: Locked · ₹9 and Buy this file · ₹9 on its row", async () => {
    const own = { prices: [{ id: "pr9", kind: "asset", targetId: "d1", pricePaise: 900, validityDays: 365, title: "x" }], free: [] };
    const t = runLibrary({ catalog: [doc], readable: undefined, nonce: null, prices: own });
    await t.done;
    expect(all(t).some((n) => n.textContent === "Locked · ₹9")).toBe(true);
    const [a] = buyLinks(t);
    expect([a.textContent, a.href, a.attrs["aria-label"]]).toEqual(["Buy this file · ₹9", "/buy/?price=pr9", "Buy this file · ₹9: Leases notes: leases"]);
  });

  it("D92: a Free chapter never shows Free over a file's own price (Locked · ₹9, Buy this file)", async () => {
    const t = runLibrary({ catalog: [doc], readable: undefined, nonce: null,
      prices: { prices: [{ id: "pr9", kind: "asset", targetId: "d1", pricePaise: 900, validityDays: 365, title: "x" }], free: [{ kind: "chapter", id: "ch1" }] } });
    await t.done;
    expect(all(t).some((n) => n.textContent === "Locked · ₹9")).toBe(true);
    expect(all(t).some((n) => n.textContent === "Free")).toBe(false);
    expect(buyLinks(t)[0].textContent).toBe("Buy this file · ₹9");
  });

  it("D92: a price beats a Public / Signed-in tier for a signed-out visitor (Locked · ₹9, no Read link)", async () => {
    for (const accessPolicy of ["public", "authenticated-free"]) {
      const t = runLibrary({ catalog: [{ ...doc, accessPolicy }], readable: undefined, nonce: null,
        prices: { prices: [{ id: "pr9", kind: "asset", targetId: "d1", pricePaise: 900, validityDays: 365, title: "x" }], free: [] } });
      await t.done;
      expect(all(t).some((n) => n.textContent === "Locked · ₹9")).toBe(true);
      expect(readLinks(t)).toHaveLength(0);
      expect(buyLinks(t)[0].textContent).toBe("Buy this file · ₹9");
    }
  });

  it("a signed-in student the server refuses gets Buy, not a dead 'Course access required'", async () => {
    const t = runLibrary({ catalog: [doc], readable: [], prices: price("ch1") });
    await t.done;
    expect(readLinks(t)).toHaveLength(0);
    expect(all(t).some((n) => n.textContent === "Course access required")).toBe(false);
    expect(buyLinks(t).length).toBeGreaterThan(0);
  });

  it("after purchase the server lists it readable: Read on Website, no Buy on the document", async () => {
    const t = runLibrary({ catalog: [doc], readable: ["d1"], prices: price("ch1") });
    await t.done;
    expect(readLinks(t)).toHaveLength(1);
    expect(buyLinks(t)).toHaveLength(0);
    expect(all(t).map((n) => n.textContent)).toContain("1 chapter · 1 document · Unlocked");
  });

  it("the owner (who opens everything) sees one line of what students see instead of a Buy", async () => {
    const t = runLibrary({ catalog: [doc], readable: ["d1"], prices: price("ch1"), owner: true });
    await t.done;
    expect(readLinks(t)).toHaveLength(1);
    expect(buyLinks(t)).toHaveLength(0);
    const notes = all(t).filter((n) => n.className === "owner-preview-badge").map((n) => n.textContent);
    expect(notes).toEqual(["Owner preview · Students see: Buy full chapter ₹1", "Owner preview · Students see: Locked · in this chapter"]);
  });
});
