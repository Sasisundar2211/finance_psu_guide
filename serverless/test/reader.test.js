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

async function runReader(search, respond, getTextContent, { withoutText = false, renderPromise } = {}) {
  const ids = ["pdf-viewer", "pdf-stage", "pdf-canvas", "pdf-status", "pdf-prev", "pdf-next", "pdf-zoom-out",
    "pdf-zoom-in", "pdf-fullscreen", "pdf-page-num", "pdf-page-count", "pdf-text", "pdf-print"];
  const els = Object.fromEntries(ids.map((id) => [id, element()]));
  if (withoutText) delete els["pdf-text"];
  const fetched = [];
  const docs = [];
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    getDocument(args) {
      docs.push(args);
      const page = { getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }), render: () => ({ promise: renderPromise || Promise.resolve() }), getTextContent: getTextContent || (async () => ({ items: [] })) };
      return { promise: Promise.resolve({ numPages: 2, getPage: async () => page }) };
    },
  };
  const window = {
    location: { search }, devicePixelRatio: 1, print() { window.printed = true; },
    PSU: { apiFetch: async (url) => { fetched.push(url); return respond(url); } },
  };
  const blobUrls = [];
  const docHandlers = {};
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
  return { els, fetched, docs, blobUrls, window, pdfjsLib, docHandlers };
}
const pdf = () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });

describe("reader page", () => {
  it("Page, zoom, fullscreen and current-page print controls; no PDF download path", () => {
    for (const id of ["pdf-prev", "pdf-next", "pdf-zoom-in", "pdf-zoom-out", "pdf-fullscreen", "pdf-print"]) {
      expect(readerHtml).toContain(`id="${id}"`);
    }
    expect(readerHtml).toContain('id="pdf-print" disabled>Print current page</button>');
    expect(readerHtml).not.toMatch(/download/i);
    expect(readerSrc).not.toMatch(/createObjectURL|\.download\b|location\.href\s*=/);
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
  it("D53-6: adds no download, blob URL or innerHTML path", () => {
    expect(readerSrc).not.toMatch(/innerHTML|createObjectURL/);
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

  it("Printing shortcuts are allowed; Save and canvas context-menu deterrence remain", async () => {
    const r = await runReader(`?id=${ID}`, pdf);
    const press = (init) => {
      const e = { ...init, prevented: false, preventDefault() { e.prevented = true; } };
      r.docHandlers.keydown(e);
      return e.prevented;
    };
    expect(press({ key: "p", ctrlKey: true })).toBe(false);
    expect(press({ key: "P", metaKey: true })).toBe(false);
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
function runLibrary({ catalog, readable, nonce = "n-1", search = "", myCourses = [] }) {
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
  const store = new Map(nonce ? [["psu.session", nonce]] : []);
  const ctx = {
    window: { location: { search }, PSU: psu }, PSU: psu, URLSearchParams, Response,
    localStorage: { getItem: (k) => store.get(k) ?? null },
    fetch: async () => new Response(JSON.stringify(catalog)),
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

  it("signed-out visitors: no access lookup (no login redirect from a public page), reader links", async () => {
    const t = runLibrary({ catalog, readable: [], nonce: null });
    await t.done;
    expect(t.apiCalls).toHaveLength(0);
    expect(t.made.filter((n) => n.tag === "a" && n.textContent === "Read on Website")).toHaveLength(2);
  });
});

// Client checklist 2026-11-09 supersedes only D43's print restriction.
describe("authorized current-page printing", () => {
  const css = read("static/css/site.css").toString("utf8");
  it("prints only after the authorized canvas is ready, without another fetch or object URL", async () => {
    const r = await runReader(`?id=${ID}`, pdf);
    expect(r.els["pdf-print"].disabled).toBe(false);
    r.els["pdf-print"].handlers.click();
    expect(r.window.printed).toBe(true);
    expect(r.fetched).toEqual([`/api/assets/${ID}/pdf`]);
    expect(r.blobUrls).toEqual([]);
  });
  it("cannot print while the page is rendering or after authorization failure", async () => {
    let finish;
    const gate = new Promise(resolve => { finish = resolve; });
    const r = await runReader(`?id=${ID}`, pdf, undefined, { renderPromise: gate });
    expect(r.els["pdf-print"].disabled).toBe(true);
    r.els["pdf-print"].handlers.click();
    expect(r.window.printed).toBeUndefined();
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(r.els["pdf-print"].disabled).toBe(false);
    const denied = await runReader(`?id=${ID}`, () => new Response("", { status: 403 }));
    denied.els["pdf-print"].handlers.click();
    expect(denied.window.printed).toBeUndefined();
  });
  it("keeps the canvas printable and removes chrome, controls and the old blocking notice", () => {
    expect(css).not.toContain('#pdf-viewer > :not(.reader-print-notice)');
    expect(css).toContain('body[data-page="reader"] #pdf-canvas { width: 100% !important; max-width: 100%; height: auto !important; }');
    expect(css).toContain('body[data-page="reader"] > header');
    expect(readerHtml).not.toContain('Printing is not available');
    expect(readerHtml).toContain('pdf-toolbar d-print-none');
  });
});
