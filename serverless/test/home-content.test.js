// D48: public/static/js/home-content.js applied to the REAL homepage markup (public/index.html hero + module grid).
// A tiny parser + DOM shim (no jsdom in this project) is enough for the few selectors the script uses.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../public/static/js/home-content.js", import.meta.url), "utf8");
const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const ID = "77777777-7777-4777-8777-777777777777";
const VOID = new Set(["img", "source", "br", "meta", "link", "input", "hr"]);

class Node {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.attrs = new Map(); this.childNodes = []; this.parent = null; }
  get className() { return this.attrs.get("class") || ""; }
  set className(v) { this.attrs.set("class", v); }
  get textContent() { return this.childNodes.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  set textContent(v) { this.replaceChildren(String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  removeAttribute(k) { this.attrs.delete(k); }
  hasAttribute(k) { return this.attrs.has(k); }
  append(...nodes) {
    for (const n of nodes) {
      if (n instanceof Node) { n.remove(); n.parent = this; }
      this.childNodes.push(n);
    }
  }
  replaceChildren(...nodes) { for (const c of this.childNodes) if (c instanceof Node) c.parent = null; this.childNodes = []; this.append(...nodes); }
  remove() {
    if (!this.parent) return;
    this.parent.childNodes = this.parent.childNodes.filter((c) => c !== this);
    this.parent = null;
  }
  replaceWith(other) {
    const p = this.parent;
    other.remove();
    p.childNodes[p.childNodes.indexOf(this)] = other;
    other.parent = p;
    this.parent = null;
  }
  *all() { for (const c of this.childNodes) if (c instanceof Node) { yield c; yield* c.all(); } }
  matches(simple) {
    const tag = /^[a-z]+/.exec(simple)?.[0];
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    for (const [, cls] of simple.matchAll(/\.([\w-]+)/g)) if (!this.className.split(/\s+/).includes(cls)) return false;
    for (const [, k, v] of simple.matchAll(/\[([\w-]+)="([^"]*)"\]/g)) if (this.getAttribute(k) !== v) return false;
    for (const [, k] of simple.matchAll(/\[([\w-]+)\]/g)) if (!this.hasAttribute(k)) return false;
    return true;
  }
  querySelectorAll(selector) {
    const parts = selector.trim().split(/\s+/);
    const hits = [];
    for (const n of this.all()) {
      if (!n.matches(parts.at(-1))) continue;
      let i = parts.length - 2;
      for (let a = n.parent; a && i >= 0; a = a.parent) if (a.matches(parts[i])) i -= 1;
      if (i < 0) hits.push(n);
    }
    return hits;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function parse(html) {
  const root = new Node("root");
  const stack = [root];
  for (const [, close, tag, attrs, txt] of html.matchAll(/<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g)) {
    if (txt !== undefined) { if (txt.trim()) stack.at(-1).append(txt.replace(/&rarr;/g, "→").replace(/&amp;/g, "&")); continue; }
    if (close) { stack.pop(); continue; }
    const n = new Node(tag);
    for (const [, k, v] of attrs.matchAll(/([a-zA-Z_:][\w:.-]*)(?:="([^"]*)")?/g)) n.attrs.set(k, v ?? "");
    stack.at(-1).append(n);
    if (!VOID.has(tag.toLowerCase()) && !attrs.endsWith("/")) stack.push(n);
  }
  return root;
}

function homepage() {
  const hero = page.slice(page.indexOf('<section class="home-hero"'), page.indexOf("</section>") + 10);
  // D85a: the one row of four module cards.
  const start = page.indexOf('<ul class="promo-grid');
  const grid = page.slice(start, page.indexOf("</ul>", page.indexOf('<ul class="promo-grid home-pillars"')) + 5);
  const pkgStart = page.indexOf('<section class="section section-tint" aria-labelledby="package-heading"');
  const pkg = page.slice(pkgStart, page.indexOf("</section>", pkgStart) + 10);   // D75: the package section follows the cards
  const doc = parse(hero + grid + pkg);
  doc.createElement = (tag) => new Node(tag);
  return doc;
}

function load(image) {
  const window = {};
  vm.runInNewContext(src, { window, Image: image, Object, Array, String, Set, Number });
  return window.PSUHomeContent;
}
function run(overrides, { image, counts } = {}) {
  const doc = homepage();
  load(image).apply(doc, overrides, counts);
  return doc;
}

const card = (doc, slot) => doc.querySelector(`.promo-card [data-module="${slot}"]`);
const snapshot = (doc) => JSON.stringify([...doc.all()].map((n) => [n.tagName, [...n.attrs], n.childNodes.filter((c) => typeof c === "string")]));

describe("homepage owner changes (D48)", () => {
  it("nothing changed (empty, null, array or junk) → the shipped markup exactly", () => {
    const shipped = snapshot(homepage());
    for (const o of [{}, null, [], "x", { hero: "x", "mock-tests": [] }, { footer: { title: "x" } }]) {
      expect(snapshot(run(o)), JSON.stringify(o)).toBe(shipped);
    }
  });

  it("Coming Soon → Available: a link to the fixed target, Available badge, CTA; same artwork node kept", () => {
    const before = homepage();
    const pic = card(before, "previous-papers").querySelector("picture");
    expect(pic).not.toBeNull();
    const doc = run({ "previous-papers": { availability: "available" } });
    const c = card(doc, "previous-papers");
    expect([c.tagName, c.getAttribute("href"), c.className]).toEqual(["A", "/previous-papers/", "promo-link"]);
    expect(c.querySelector(".promo-badge").className).toBe("badge promo-badge promo-badge-live");
    expect(c.querySelector(".promo-badge").textContent).toBe("Available Now");
    expect(c.querySelector(".promo-cta").textContent).toBe("Explore Previous Papers →");
    expect(c.querySelector(".promo-cta span").getAttribute("aria-hidden")).toBe("true");
    expect(c.querySelector("picture img").getAttribute("src")).toBe("/static/img/site/previous-papers-960.jpg");
    expect(doc.querySelectorAll(".promo-card").length).toBe(4);
  });

  it.each([["study-material", "/library/"], ["mock-tests", "/mock-tests/"]])("%s Available → %s", (slot, href) => {
    expect(card(run({ [slot]: { availability: "available" } }), slot).getAttribute("href")).toBe(href);
  });

  it("Available → Coming Soon: not a link, Coming Soon badge, no CTA", () => {
    const c = card(run({ "model-question-sets": { availability: "coming-soon" } }), "model-question-sets");
    expect([c.tagName, c.hasAttribute("href"), c.className]).toEqual(["DIV", false, "promo-link promo-soon"]);
    expect(c.querySelector(".promo-badge").textContent).toBe("Coming Soon");
    expect(c.querySelector(".promo-cta")).toBeNull();
  });

  it("a link sent by the server is never used; the target is fixed per card", () => {
    const c = card(run({ "mock-tests": { availability: "available", href: "https://evil.example", link: "javascript:alert(1)" } }), "mock-tests");
    expect(c.getAttribute("href")).toBe("/mock-tests/");
  });

  it("title and short text replace the shipped wording as plain text; the CTA follows the title", () => {
    const doc = run({ "model-question-sets": { title: "<b>PSU Question Sets</b>", subtitle: "AAI and NMDC sets." } });
    const c = card(doc, "model-question-sets");
    expect(c.querySelector(".promo-title").textContent).toBe("<b>PSU Question Sets</b>");
    expect(c.querySelector(".promo-title").childNodes.every((n) => typeof n === "string")).toBe(true);
    expect(c.querySelector(".promo-sub").textContent).toBe("AAI and NMDC sets.");
    expect(c.querySelector(".promo-cta").textContent).toBe("Explore <b>PSU Question Sets</b> →");
  });

  it("over-long or blank text is ignored (the shipped wording stays)", () => {
    const c = card(run({ "study-material": { title: "x".repeat(61), subtitle: "  " } }), "study-material");
    expect(c.querySelector(".promo-title").textContent).toBe("Study Material");
    expect(c.querySelector(".promo-sub").textContent).toMatch(/^Upcoming notes/);
  });

  it("required original artwork stays visible across availability changes; owner image fields still work", () => {
    for (const slot of ["model-question-sets", "previous-papers", "study-material", "mock-tests"]) {
      expect(card(homepage(), slot).querySelector("picture").hasAttribute("hidden")).toBe(false);
      expect(card(run({ [slot]: { availability: "available" } }), slot).querySelector("picture").hasAttribute("hidden")).toBe(false);
      expect(card(run({ [slot]: { availability: "coming-soon" } }), slot).querySelector("picture").hasAttribute("hidden")).toBe(false);
      expect(card(run({ [slot]: { imageId: ID, imageAlt: "Approved replacement" } }), slot).querySelector("picture").hasAttribute("hidden")).toBe(false);
    }
  });

  it("card artwork: responsive defaults removed, owner image + description, marked for the fixed shape", () => {
    const img = card(run({ "mock-tests": { imageId: ID, imageAlt: "Mock test artwork" } }), "mock-tests").querySelector("picture img");
    expect(card(run({ "mock-tests": { imageId: ID, imageAlt: "x" } }), "mock-tests").querySelectorAll("source")).toHaveLength(0);
    expect([img.getAttribute("src"), img.getAttribute("alt"), img.hasAttribute("srcset"), img.hasAttribute("data-cms-image")])
      .toEqual([`/api/thumbs/${ID}`, "Mock test artwork", false, true]);
  });

  it("an image id that is not a uuid never becomes a URL", () => {
    for (const bad of ["../admin", "javascript:alert(1)", `${ID}/x`, 7]) {
      const img = card(run({ "mock-tests": { imageId: bad, imageAlt: "x" } }), "mock-tests").querySelector("picture img");
      expect(img.getAttribute("src")).toBe("/static/img/site/mock-tests-960.jpg");
    }
  });

  it("D51 hero text: only the fixed places change, set as text; unknown or oversized values are ignored", () => {
    const place = (doc, k) => doc.querySelector(`.home-hero [data-hero-text="${k}"]`).childNodes.join("");
    const doc = run({ hero: { heroText: { line1: "Your Path to", feature4: "<img src=x onerror=alert(1)>", tag9: "x", line2: "y".repeat(41), tag1: 7 } } });
    expect(place(doc, "line1")).toBe("Your Path to");
    expect(place(doc, "feature4")).toBe("<img src=x onerror=alert(1)>");   // text, not markup
    expect(doc.querySelectorAll(".home-hero-features img")).toHaveLength(0);
    expect(place(doc, "line2")).toBe("Exam Faster.");
    expect(place(doc, "tag1")).toBe("Structured, topic-wise question sets");
    for (const bad of [null, "x", [], 3]) expect(snapshot(run({ hero: { heroText: bad } }))).toBe(snapshot(homepage()));
  });

  it("hero: swapped only after the new banner has loaded; a failed load keeps the shipped banner", () => {
    const probes = [];
    class Image { constructor() { probes.push(this); } }
    const doc = run({ hero: { imageId: ID, imageAlt: "New banner" } }, { image: Image });
    const img = doc.querySelector(".home-hero picture img");
    expect(img.getAttribute("src")).toBe("/static/img/site/hero-art-full-800.jpg");   // not yet loaded
    expect(probes[0].src).toBe(`/api/thumbs/${ID}`);
    probes[0].onload();
    expect([img.getAttribute("src"), img.getAttribute("alt")]).toEqual([`/api/thumbs/${ID}`, "New banner"]);
    expect(doc.querySelectorAll(".home-hero source")).toHaveLength(0);
    // a banner that never loads: nothing changes
    const kept = run({ hero: { imageId: ID, imageAlt: "x" } }, { image: class { } });
    expect(kept.querySelector(".home-hero picture img").getAttribute("src")).toBe("/static/img/site/hero-art-full-800.jpg");
  });
});

describe("returning visitors paint the last owner hero text first (D51 review, first-render flash)", () => {
  const store = (init) => { const m = new Map(init ? [["psu.heroText.sixSections", init]] : []); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), has: (k) => m.has(k), get: (k) => m.get(k) }; };
  const boot = (saved) => { const doc = homepage(); const window = { localStorage: store(saved) }; vm.runInNewContext(src, { window, document: doc, Object, Array, String, JSON }); return { doc, window }; };
  const line1 = (doc) => doc.querySelector('.home-hero [data-hero-text="line1"]').textContent;
  const SHIPPED = line1(homepage());

  it("a first visit has nothing saved and keeps the shipped wording", () => {
    expect(line1(boot().doc)).toBe(SHIPPED);
  });
  it("a returning visitor sees the saved text before any server answer; a failed answer leaves it", () => {
    expect(line1(boot(JSON.stringify({ line1: "Saved words" })).doc)).toBe("Saved words");
  });
  it("the server always wins and updates the saved copy", () => {
    const { doc, window } = boot(JSON.stringify({ line1: "Old words" }));
    window.PSUHomeContent.apply(doc, { hero: { heroText: { line1: "New words" } } });
    expect(line1(doc)).toBe("New words");
    expect(JSON.parse(window.localStorage.get("psu.heroText.sixSections")).line1).toBe("New words");
  });
  it("once the owner restores the original, the shipped wording returns and the copy is removed", () => {
    const { doc, window } = boot(JSON.stringify({ line1: "Old words" }));
    window.PSUHomeContent.apply(doc, {});
    expect(line1(doc)).toBe(SHIPPED);
    expect(window.localStorage.has("psu.heroText.sixSections")).toBe(false);
  });
  it("a corrupt or hostile saved copy changes nothing and never becomes markup", () => {
    expect(line1(boot("{nope").doc)).toBe(SHIPPED);
    expect(line1(boot("[1,2]").doc)).toBe(SHIPPED);
    const { doc } = boot(JSON.stringify({ line1: "<b>x</b>", nav: "y" }));
    expect(line1(doc)).toBe("<b>x</b>");
    expect(doc.querySelector('.home-hero [data-hero-text="line1"]').childNodes.every((c) => typeof c === "string")).toBe(true);
  });
  it("blocked site data (reading localStorage throws) still applies every owner change", () => {
    const doc = homepage();
    const window = { get localStorage() { throw new Error("SecurityError"); } };
    vm.runInNewContext(src, { window, document: doc, Object, Array, String, JSON });
    window.PSUHomeContent.apply(doc, { hero: { heroText: { line1: "Owner words" } } });
    expect(line1(doc)).toBe("Owner words");
  });
  it("ignores cached D60 wording when the text places change meaning", () => {
    const doc = homepage();
    const window = { localStorage: { getItem: (key) => key === "psu.heroText" ? JSON.stringify({ line1: "Your Guide to" }) : null } };
    vm.runInNewContext(src, { window, document: doc, Object, Array, String, JSON });
    expect(line1(doc)).toBe("Pass Your PSU Finance");
  });

  it("keeps session, price and PDF data out of the saved copy: hero words only", () => {
    expect(src.match(/localStorage\.setItem\(SAVED_HERO, JSON\.stringify\(heroText\)\)/g)).toHaveLength(1);
  });
});

// D75: the four module cards follow what is published (public catalogue + mock tests) unless the owner set a status.
describe("D75: module cards follow published content", () => {
  const asset = (kind, chapterId, subjectTitle = kind === "MCQ_PDF" ? "Model Question Sets" : "Accounts") => ({ kind, chapterId, subjectTitle, title: `${kind} ${chapterId}` });
  const count = (c) => c.querySelector(".promo-count");
  const none = { "previous-papers": 0, "study-material": 0, "model-question-sets": 0, "mock-tests": 0 };

  it("pillarCounts counts each card's published items; an unread list gives null", () => {
    const catalog = [asset("PAPER_PDF", "p1"), asset("PAPER_PDF", "p2"), asset("SUMMARY_PDF", "a"), asset("MIND_MAP_PDF", "a"),
      asset("STUDY_PDF", "b"), asset("MCQ_PDF", "c1"), asset("MCQ_PDF", "c1"), asset("MCQ_PDF", "c2", "Model Question Sets — NMDC"),
      asset("MCQ_PDF", "s9", "Accounts"), asset("MODEL_PDF", "x"), null, "junk"];   // D77: an MCQ PDF in a Study Material subject counts there
    expect({ ...load().pillarCounts(catalog, [{ id: 1 }, { id: 2 }, { id: 3 }]) })
      .toEqual({ "previous-papers": 2, "study-material": 4, "model-question-sets": 2, "mock-tests": 3, paid: null });
    expect({ ...load().pillarCounts(null, null, null) })
      .toEqual({ "previous-papers": null, "study-material": null, "model-question-sets": null, "mock-tests": null, paid: null });
    expect(load().pillarCounts([], [], [])).toEqual({ ...none, paid: { n: 0, fromPaise: null } });
    const courses = [{ plans: [] }, { plans: [{ pricePaise: 499900 }, { pricePaise: 299900 }] }, { plans: [{ pricePaise: 0 }] }, null, { plans: [{ pricePaise: 100 }] }];
    expect(load().pillarCounts([], [], courses).paid).toEqual({ n: 2, fromPaise: 100 });
  });

  it("no counts, or every list unread, leaves the shipped markup exactly", () => {
    const shipped = snapshot(homepage());
    expect(snapshot(run(null, { counts: undefined }))).toBe(shipped);
    expect(snapshot(run(null, { counts: load().pillarCounts(null, null) }))).toBe(shipped);
  });

  it("a first published previous paper opens the card: link, Available Now, count, truthful short text", () => {
    const doc = run(null, { counts: { ...none, "model-question-sets": 26, "previous-papers": 3 } });
    const c = card(doc, "previous-papers");
    expect([c.tagName, c.getAttribute("href"), c.className]).toEqual(["A", "/previous-papers/", "promo-link"]);
    expect(c.querySelector(".promo-badge").textContent).toBe("Available Now");
    expect([count(c).textContent, count(c).getAttribute("hidden")]).toEqual(["3 previous papers published.", null]);
    expect(c.querySelector(".promo-sub").textContent).toBe("Previous PSU Finance papers, open in the library.");
    expect(c.querySelector(".promo-cta").textContent).toBe("Explore Previous Papers →");
  });

  it.each([["study-material", 1, "1 study resource published.", "/library/"], ["mock-tests", 1, "1 mock test published.", "/mock-tests/"],
    ["mock-tests", 4, "4 mock tests published.", "/mock-tests/"]])("%s with %i published → %s", (slot, n, line, href) => {
    const c = card(run(null, { counts: { ...none, [slot]: n } }), slot);
    expect([c.getAttribute("href"), count(c).textContent]).toEqual([href, line]);
  });

  it("Model Question Sets keeps its shipped text and shows the live topic count", () => {
    const c = card(run(null, { counts: { ...none, "model-question-sets": 26 } }), "model-question-sets");
    expect([c.tagName, count(c).textContent, count(c).getAttribute("hidden")]).toEqual(["A", "26 topics published so far.", null]);
    expect(c.querySelector(".promo-sub").textContent).toBe("Published AAI Finance question-set PDFs. Free for registered students.");
    expect(count(card(run(null, { counts: { ...none, "model-question-sets": 1 } }), "model-question-sets")).textContent).toBe("1 topic published so far.");
  });

  it("everything unpublished: every card is Coming Soon, no link, no count, no untrue text", () => {
    const doc = run(null, { counts: none });
    for (const slot of ["previous-papers", "study-material", "model-question-sets", "mock-tests"]) {
      const c = card(doc, slot);
      expect([c.tagName, c.hasAttribute("href"), c.querySelector(".promo-badge").textContent], slot).toEqual(["DIV", false, "Coming Soon"]);
      expect(c.querySelector(".promo-cta"), slot).toBeNull();
    }
    const mqs = card(doc, "model-question-sets");
    expect([mqs.querySelector(".promo-sub").textContent, count(mqs).getAttribute("hidden")]).toEqual(["Not available yet.", ""]);
  });

  it("the owner's status in Admin → Homepage wins over the count, both ways", () => {
    const closed = card(run({ "previous-papers": { availability: "coming-soon" } }, { counts: { ...none, "previous-papers": 5 } }), "previous-papers");
    expect([closed.tagName, closed.querySelector(".promo-badge").textContent]).toEqual(["DIV", "Coming Soon"]);
    const open = card(run({ "mock-tests": { availability: "available" } }, { counts: none }), "mock-tests");
    expect([open.tagName, open.getAttribute("href"), open.querySelector(".promo-count")]).toEqual(["A", "/mock-tests/", null]);
    const counted = card(run({ "mock-tests": { availability: "available" } }, { counts: { ...none, "mock-tests": 2 } }), "mock-tests");
    expect(count(counted).textContent).toBe("2 mock tests published.");
  });

  it("the owner's own short text and title are kept when the card opens by itself", () => {
    const c = card(run({ "study-material": { title: "Notes", subtitle: "Owner words." } }, { counts: { ...none, "study-material": 2 } }), "study-material");
    expect([c.tagName, c.querySelector(".promo-title").textContent, c.querySelector(".promo-sub").textContent]).toEqual(["A", "Notes", "Owner words."]);
    expect(c.querySelector(".promo-cta").textContent).toBe("Explore Notes →");
  });

  it("an unreadable /api/home with counts never touches the hero", () => {
    const hero = (doc) => snapshot({ all: () => doc.querySelector(".home-hero").all() });
    expect(hero(run(null, { counts: { ...none, "previous-papers": 1 } }))).toBe(hero(homepage()));
  });

  it("learn.js reads the catalogue and the published mock tests and hands the counts to the cards", () => {
    const learn = readFileSync(new URL("../public/static/js/learn.js", import.meta.url), "utf8");
    expect(learn).toContain('api.publicJson("/api/mock-tests").then((d) => (d && Array.isArray(d.mocks) ? d.mocks : null)).catch(() => null)');
    expect(learn).toContain('api.publicJson("/api/courses").then((d) => (d && Array.isArray(d.courses) ? d.courses : null)).catch(() => null)');
    expect(learn).toContain("content.apply(document, home ? home.homepage : null, content.pillarCounts?.(catalog, mocks, courses));");
    expect(learn).not.toMatch(/function topicCount|readerPeek|reader-peek/);
  });

  describe("the package section follows the cards and the courses on sale", () => {
    const soon = (doc) => doc.querySelector(".package-list-soon").querySelectorAll("li").map((li) => li.getAttribute("data-module"));
    const now = (doc) => doc.querySelector(".package-list-now").querySelectorAll("li").map((li) => li.textContent);
    const note = (doc) => doc.querySelector("[data-paid-note]").textContent;
    it("shipped: three modules coming next and no paid course", () => {
      const doc = homepage();
      expect([soon(doc), note(doc)]).toEqual([["study-material", "previous-papers", "mock-tests"], "No paid courses or prices are available yet."]);
    });
    it("a published module moves to Available now; the Coming next heading hides once nothing is left", () => {
      let doc = run(null, { counts: { ...none, "model-question-sets": 26, "previous-papers": 1 } });
      expect(soon(doc)).toEqual(["study-material", "mock-tests"]);
      expect(now(doc).at(-1)).toBe("Previous papers");
      expect(doc.querySelector(".package-next-heading").getAttribute("hidden")).toBeNull();
      doc = run(null, { counts: { "model-question-sets": 1, "previous-papers": 1, "study-material": 1, "mock-tests": 1 } });
      expect(soon(doc)).toEqual([]);
      expect([doc.querySelector(".package-list-soon").getAttribute("hidden"), doc.querySelector(".package-next-heading").getAttribute("hidden")]).toEqual(["", ""]);
    });
    it("the owner's Coming Soon keeps the module in Coming next; the owner's Available moves it", () => {
      expect(soon(run({ "mock-tests": { availability: "coming-soon" } }, { counts: { ...none, "mock-tests": 3 } }))).toContain("mock-tests");
      expect(soon(run({ "mock-tests": { availability: "available" } }))).not.toContain("mock-tests");
    });
    it("a course on sale replaces the no-paid-courses line with the count and lowest price; unread or none keeps it", () => {
      expect(note(run(null, { counts: { ...none, paid: { n: 1, fromPaise: 499900 } } }))).toBe("1 paid course is on sale now, from ₹4,999.");
      expect(note(run(null, { counts: { ...none, paid: { n: 3, fromPaise: 99950 } } }))).toBe("3 paid courses are on sale now, from ₹999.5.");
      for (const paid of [null, { n: 0, fromPaise: null }]) expect(note(run(null, { counts: { ...none, paid } }))).toBe("No paid courses or prices are available yet.");
    });
    it("an older cached home-content.js (no pillarCounts, as before D75) gets the new call with no counts and no error", () => {
      const old = { apply: load().apply };   // the pre-D75 module exported apply only
      const doc = homepage(), shipped = snapshot(homepage());
      expect(() => old.apply(doc, {}, old.pillarCounts?.([], [], []))).not.toThrow();
      expect(snapshot(doc)).toBe(shipped);
      expect(readFileSync(new URL("../public/static/js/learn.js", import.meta.url), "utf8")).toContain("content.pillarCounts?.(catalog, mocks, courses)");
    });
  });
});

// D89: the homepage follows publishing on its own. The production case: "Accounting" published, its only file a draft
// (nothing in /api/catalog) → Study Material stays Coming Soon; publishing the file opens it; unpublishing closes it again.
describe("D89 every card follows publish / unpublish automatically", () => {
  const MQS = Array.from({ length: 3 }, (_, i) => ({ kind: "MCQ_PDF", subjectTitle: "Model Question Sets", chapterId: `t${i}` }));
  const accounting = { kind: "SUMMARY_PDF", subjectTitle: "Accounting", chapterId: "leases" };
  const paper = { kind: "PAPER_PDF", subjectTitle: null, chapterId: null };
  const state = (doc, slot) => {
    const c = card(doc, slot);
    return [c.tagName, c.getAttribute("href"), c.querySelector(".promo-badge").textContent, c.querySelector(".promo-count")?.hasAttribute("hidden") === false ? c.querySelector(".promo-count").textContent : null];
  };
  const page = (catalog, mocks = []) => run({}, { counts: load().pillarCounts(catalog, mocks, []) });

  it("subject published but its file a draft: Study Material Coming Soon; Model Question Sets never counted as Study Material", () => {
    const doc = page(MQS);
    expect(state(doc, "study-material")).toEqual(["DIV", null, "Coming Soon", null]);
    expect(state(doc, "model-question-sets")).toEqual(["A", "/model-question-sets/", "Available Now", "3 topics published so far."]);
  });

  it("the file is published: Study Material opens on /library/ with the live count; unpublished: Coming Soon again", () => {
    expect(state(page([...MQS, accounting]), "study-material")).toEqual(["A", "/library/", "Available Now", "1 study resource published."]);
    expect(state(page([...MQS, accounting]), "model-question-sets")[3]).toBe("3 topics published so far.");
    expect(state(page(MQS), "study-material")[2]).toBe("Coming Soon");
  });

  it.each([
    ["previous-papers", [paper], [], "/previous-papers/", "1 previous paper published."],
    ["mock-tests", [], [{ id: "m1" }], "/mock-tests/", "1 mock test published."],
    ["model-question-sets", MQS.slice(0, 1), [], "/model-question-sets/", "1 topic published so far."],
  ])("%s opens the moment one item is published and closes when none is", (slot, catalog, mocks, href, line) => {
    expect(state(page(catalog, mocks), slot)).toEqual(["A", href, "Available Now", line]);
    expect(state(page([], []), slot).slice(0, 3)).toEqual(["DIV", null, "Coming Soon"]);
  });

  it("an owner pin in Admin → Homepage still wins over the automatic state", () => {
    const doc = run({ "study-material": { availability: "coming-soon" } }, { counts: load().pillarCounts([accounting], [], []) });
    expect(state(doc, "study-material")[2]).toBe("Coming Soon");
  });
});
