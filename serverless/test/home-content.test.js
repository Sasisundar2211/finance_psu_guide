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
  // D71: the feature list, the "Coming next" heading and the row: the whole module block.
  const start = page.indexOf('<ul class="promo-grid');
  const grid = page.slice(start, page.indexOf("</ul>", page.indexOf('<ul class="promo-grid home-next"')) + 5);
  const doc = parse(hero + grid);
  doc.createElement = (tag) => new Node(tag);
  return doc;
}

function run(overrides, { image } = {}) {
  const doc = homepage();
  const window = {};
  vm.runInNewContext(src, { window, Image: image, Object, Array, String });
  window.PSUHomeContent.apply(doc, overrides);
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
    expect([c.tagName, c.getAttribute("href"), c.className]).toEqual(["A", "/library/#previous-papers", "promo-link"]);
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

describe("D71: the Coming next row heading stays true", () => {
  const heading = (doc) => doc.querySelector(".home-next-heading").textContent;
  it("reads Coming next as shipped and while every row module is still coming", () => {
    expect(heading(homepage())).toBe("Coming next");
    expect(heading(run({ "mock-tests": { title: "Timed Mocks" } }))).toBe("Coming next");
  });
  it("becomes More modules once the owner opens one of them", () => {
    expect(heading(run({ "mock-tests": { availability: "available" } }))).toBe("More modules");
  });
});

// D71: the Model Question Sets feature's live topic count and reader look, from the public catalogue.
describe("D71: reader peek on the homepage feature", () => {
  const learn = readFileSync(new URL("../public/static/js/learn.js", import.meta.url), "utf8");
  const grab = (name) => { const i = learn.indexOf(`  function ${name}(`); return learn.slice(i, learn.indexOf("\n  }\n", i) + 4); };
  function peekWith(assets, { linked = true } = {}) {
    const mk = () => ({ kids: [], hidden: true, textContent: "", className: "", append(...k) { this.kids.push(...k); }, after(n) { this.next = n; } });
    const count = mk(), ol = mk(), peek = { hidden: true, querySelector: () => ol }, link = { querySelector: () => count };
    const document = { createElement: mk, querySelector: (sel) => (sel.includes("model-question-sets") ? (linked ? link : null) : peek) };
    vm.runInNewContext(`${grab("el")}${grab("topicLabel")}${grab("readerPeek")}readerPeek(assets);`, { document, assets, Map, Array, String });
    return { count, ol, peek };
  }
  const topic = (n, chapterId = `c${n}`, kind = "MCQ_PDF") => ({ kind, chapterId, chapterTitle: `Topic ${n} — Name ${n}`, title: `Topic ${n} — Name ${n}` });

  it("counts distinct published topics, lists them as the library labels them, and says how many more past six", () => {
    const assets = [...Array(8)].map((_, i) => topic(i + 1));
    assets.push(topic(1, "c1"), topic(30, "c30", "PAPER_PDF"));   // a second document of a topic; another kind
    const { count, ol, peek } = peekWith(assets);
    expect(count.textContent).toBe("8 topics published so far.");
    expect([count.hidden, peek.hidden]).toEqual([false, false]);
    expect(ol.kids.map((k) => k.textContent)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Topic ${n} (Name ${n})`));
    expect(ol.next.textContent).toBe("and 2 more topics");
  });
  it("one topic: singular wording and no 'more' line", () => {
    const { count, ol } = peekWith([topic(3)]);
    expect(count.textContent).toBe("1 topic published so far.");
    expect(ol.next).toBeUndefined();
  });
  it("no catalogue, no question sets, or the module marked Coming Soon: everything stays hidden", () => {
    for (const [assets, opts] of [[null, {}], [[], {}], [[topic(1, "c1", "PAPER_PDF")], {}], [[topic(1)], { linked: false }]]) {
      const { count, peek, ol } = peekWith(assets, opts);
      expect([count.hidden, peek.hidden, ol.kids.length]).toEqual([true, true, 0]);
    }
  });
});

