// D74 (client review call, 2026-11-29): Web Receptionist, hero copy and stillness, the site-wide announcement bar
// and the admin guide to the four site sections. The real files run in a minimal DOM shim; layout, focus, axe and
// reflow are covered by the browser run recorded with the release.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { listPages, pagePath } from "../scripts/build-pages.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const home = read("public/index.html");
const css = read("public/static/css/site.css");
const rcp = read("public/static/js/receptionist.js");
const ux = read("public/static/js/ux.js");
const pages = listPages().map((f) => [pagePath(f), readFileSync(f, "utf8")]);

// Just enough DOM for receptionist.js and ux.js: elements record children, attributes and listeners.
function element(tag) {
  const n = { tagName: tag.toUpperCase(), children: [], attrs: {}, dataset: {}, listeners: {}, hidden: false, className: "", textContent: "",
    append(...k) { this.children.push(...k); }, replaceChildren(...k) { this.children = k; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, focus() {}, scrollIntoView() {} };
  return n;
}
const texts = (n) => [n.textContent, ...n.children.flatMap(texts)].filter(Boolean);
const links = (n) => [...(n.tagName === "A" ? [n] : []), ...n.children.flatMap(links)];

function runReceptionist(page, catalog = []) {
  const body = element("body");
  body.dataset.page = page;
  const fetched = [];
  const window = {};
  const document = { body, createElement: element };
  const fetch = async (url) => { fetched.push(url); return { ok: true, json: async () => catalog }; };
  vm.runInNewContext(rcp, { window, document, fetch, encodeURIComponent, String, Map, Object, Array });
  return { api: window.PSUReceptionist, body, fetched };
}

describe("D74-2 hero copy and stillness", () => {
  it("the hero action and note name Model Question Sets, not AAI", () => {
    const hero = home.slice(home.indexOf('<section class="home-hero"'), home.indexOf('class="container home-hero-capabilities"'));
    expect(hero).toContain('href="/courses/aai-junior-executive/model-question-sets/">Try Free Model Question Sets</a>');
    expect(hero).toContain("Free model question sets for registered students. No payment required.");
    expect(hero).not.toMatch(/AAI/);
  });
  it("the hero has no entrance animation; other motion keeps respecting reduced motion", () => {
    expect(css).not.toMatch(/\.home-hero[^{]*\{[^}]*animation:(?!\s*none)/);
    expect(css).not.toContain("psu-fade-in");
    expect(css).toContain("/* D74-2: no hero entrance animation");
  });
});

describe("D74-3 announcement bar at the very top of every page", () => {
  it("every page carries one hidden bar inside the shared header, first after the skip link", () => {
    for (const [path, html] of pages) {
      expect(html.match(/id="announce-strip"/g), path).toHaveLength(1);
      const header = html.slice(html.indexOf("<!-- psu:header -->"), html.indexOf("<!-- /psu:header -->"));
      expect(header, path).toMatch(/Skip to main content<\/a>\n\s*<!-- D36-1, D74-3[^\n]*\n\s*<aside id="announce-strip" class="announce-strip"[^>]*hidden>/);
    }
  });
  function runBar(items, page = "courses") {
    const slot = element("p");
    const strip = element("aside");
    strip.hidden = true;
    strip.querySelector = () => slot;
    const fetched = [];
    const body = element("body");
    body.dataset.page = page;
    const window = { localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: true }) };
    let onReady = () => {};
    Object.assign(window, { addEventListener() {}, scrollY: 0, innerHeight: 800 });
    const document = { documentElement: { setAttribute() {}, getAttribute: () => null }, body, readyState: "loading",
      addEventListener: (t, f) => { if (t === "DOMContentLoaded") onReady = f; }, querySelector: () => null,
      getElementById: (id) => (id === "announce-strip" ? strip : null), createElement: element };
    window.document = document;
    vm.runInNewContext(ux, { window, document, Date, JSON, Math, String, Boolean, WeakMap, Map, Set, Object, Array,
      fetch: (u) => { fetched.push(u); return Promise.resolve({ ok: true, json: async () => ({ announcements: items }) }); } });
    return { bar: window.PSUUX.announcementBar, strip, slot, fetched, ready: () => onReady() };
  }
  it("draws the highest-priority announcement and only links a site path or https URL", () => {
    const { bar, strip, slot } = runBar();
    bar([{ id: "a", kind: "important", title: "Exam notified", shortMessage: "Apply by 5 Dec", linkUrl: "//evil.example" }]);
    expect(strip.hidden).toBe(false);
    expect(texts(slot)).toEqual(["Important", "Exam notified", "Apply by 5 Dec"]);
    expect(links(slot)).toHaveLength(0);
  });
  it("stays hidden with no announcement and draws once", () => {
    const { bar, strip, slot } = runBar();
    bar([]);
    expect(strip.hidden).toBe(true);
    bar([{ id: "a", kind: "nope", title: "One", shortMessage: "m", linkUrl: "/courses/" }]);
    bar([{ id: "b", kind: "general", title: "Two", shortMessage: "m" }]);
    expect(texts(slot)[0]).toBe("Update");
    expect(links(slot)[0].href).toBe("/courses/");
    expect(slot.dataset.announcementId).toBe("a");
  });
  it("on any other page it reads /api/announcements ({ announcements: [...] }) and draws the bar", async () => {
    const { strip, slot, fetched, ready } = runBar([{ id: "x", kind: "course", title: "New course", shortMessage: "Open now" }], "library");
    ready();
    await new Promise((r) => setTimeout(r, 0));
    expect(fetched).toEqual(["/api/announcements"]);
    expect(strip.hidden).toBe(false);
    expect(texts(slot)).toEqual(["Course", "New course", "Open now"]);
  });
  it("the homepage and a timed attempt make no announcements read of their own", async () => {
    for (const page of ["home", "mock-attempt"]) {
      const { fetched, ready } = runBar([{ id: "x", title: "t", shortMessage: "m" }], page);
      ready();
      await new Promise((r) => setTimeout(r, 0));
      expect(fetched, page).toEqual([]);
    }
  });
  it("every page reads the never-cached /api/announcements (D76-3: the homepage too); a timed attempt never shows it", () => {
    expect(ux).toContain('fetch("/api/announcements", { credentials: "same-origin", cache: "no-store" })');
    expect(ux).toMatch(/page === "home" \|\| page === "mock-attempt"/);   // the homepage reads it in learn.js home(): one read per page
    const learn = read("public/static/js/learn.js");
    expect(learn).toContain('api.publicJson("/api/announcements").then((d) => (d && Array.isArray(d.announcements) ? d.announcements : null)).catch(() => null)');
    // the uncached read never delays the banner and cards: they are applied before it is awaited
    expect(learn.indexOf("content.apply(document, home ? home.homepage")).toBeLessThan(learn.indexOf("const fresh = await freshRead;"));
    expect(learn).toContain("const ann = fresh || (home && Array.isArray(home.announcements) ? home.announcements : []);");
    expect(learn).toContain("window.PSUUX?.announcementBar(ann);");
    expect(read("public/static/js/learn.js")).not.toContain("function announcementStrip");
  });
});

describe("D74-1 Web Receptionist", () => {
  it("is loaded by the shared footer on every page, from this site only", () => {
    for (const [path, html] of pages) {
      expect(html, path).toContain('<script src="/static/js/receptionist.js" defer></script>');
      for (const m of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) expect(m[1], path).toMatch(/^\/(?![/\\])/);
      expect(html, path).not.toMatch(/<iframe/);
    }
  });
  it("talks to no third party and stores nothing", () => {
    expect([...rcp.matchAll(/https?:\/\/[^\s"'`]+/g)].map((m) => m[0])).toEqual(["https://wa.me/919010397696"]);
    expect([...rcp.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1])).toEqual(['"/api/catalog"']);
    expect(rcp).not.toMatch(/localStorage|sessionStorage|document\.cookie|innerHTML|insertAdjacentHTML|eval\(|new Function/);
  });
  it("stays off the reader, a timed attempt and the owner pages", () => {
    for (const page of ["reader", "mock-attempt", "admin"]) {
      const { api, body } = runReceptionist(page);
      expect(api, page).toBeUndefined();
      expect(body.children, page).toHaveLength(0);
    }
  });
  it("adds a labelled launcher and a closed, labelled panel", () => {
    const { body } = runReceptionist("home");
    const [panel, launcher] = body.children;
    expect(launcher.textContent).toBe("Ask us");
    expect(launcher.attrs).toMatchObject({ "aria-expanded": "false", "aria-controls": "rcp-panel" });
    expect(panel.hidden).toBe(true);
    expect(panel.attrs).toMatchObject({ role: "dialog", "aria-labelledby": "rcp-title" });
    expect(links(panel).map((a) => a.href)).toEqual(["https://wa.me/919010397696"]);
  });
  it("answers from the FAQs, finds published topics and hands anything else to WhatsApp with the question", () => {
    const { api } = runReceptionist("courses");
    expect(api.bestFaq("Is it free?").href).toBe("/courses/aai-junior-executive/model-question-sets/");
    expect(api.bestFaq("how to register with google").href).toBe("/accounts/signup/");
    expect(api.bestFaq("are previous papers available").href).toBe("/library/");
    expect(api.bestFaq("hello there")).toBeNull();
    const topics = [{ title: "Taxation", href: "/library/", section: "Study Materials" }, { title: "Cost Accounting", href: "/x/", section: "y" }];
    expect(api.matchTopics("do you have taxation?", topics).map((t) => t.title)).toEqual(["Taxation"]);
    expect(api.matchTopics("tax", topics)).toEqual([]);
    expect(api.whatsapp("Is BHEL coming?")).toBe("https://wa.me/919010397696?text=Is%20BHEL%20coming%3F");
    expect(api.whatsapp("")).toBe("https://wa.me/919010397696");
  });
  it("the panel fits a 320px screen and print leaves it out", () => {
    expect(css).toContain("width: min(23rem, calc(100vw - 2rem))");
    expect(css).toMatch(/\.toast-region, \.rcp-launcher, \.rcp-panel \{ display: none !important; \}/);
  });
});

describe("D74-4 admin guide to the four site sections", () => {
  const admin = read("public/admin/index.html");
  it("names I–IV in order, each pointing at an existing tab, and is shown with the tabs", () => {
    const guide = admin.slice(admin.indexOf('<details id="pillar-guide"'), admin.indexOf("</details>"));
    expect(guide).toContain('<ol class="pillar-list" type="I">');
    const order = ["Study Resources", "Previous Papers", "Model Question Sets", "Mock Tests"]   // D85a: the four product tabs
     .map((t) => guide.indexOf(`<strong>${t}</strong>`));
    expect(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1]))).toBe(true);
    for (const t of ["Summary", "Mind Map", "exam folder"]) expect(guide).toContain(t);
    const tabs = [...admin.matchAll(/data-tab="[a-z-]+">([^<]+)</g)].map((m) => m[1]);
    for (const t of [...guide.matchAll(/<em>([^<]+)<\/em>/g)].map((m) => m[1])) expect(tabs.concat(["Add subject"])).toContain(t);
    expect(read("public/admin/app.js")).toContain("document.getElementById('pillar-guide').hidden = false;");
  });
});

describe("D74-5 owner page edges line up", () => {
  it("the shared header, bar and footer use the owner workspace box", () => {
    expect(css).toContain('body[data-page="admin"] main > .page-header > .container, body[data-page="admin"] main > .page-body { max-width: 100rem; padding-inline: clamp(1rem, 3vw, 2.5rem); }');
    expect(css).toContain('body[data-page="admin"] :is(.site-nav, .announce-strip, .site-footer) > .container { max-width: 100rem; padding-inline: clamp(1rem, 3vw, 2.5rem); }');
  });
});
