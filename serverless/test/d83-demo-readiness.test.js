// D83: demo readiness before the client walkthrough.
//  1. The homepage module cards never flash the shipped "Coming Soon" over an open module: the grid ships pending
//     (status lines hidden, space kept) and home-content.js lifts it once the live state is applied, or after 4 s.
//  2. A new mock test made in Admin starts with unlimited attempts (blank), so "Practice again" works; the owner can
//     still type a limit.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

class El {
  constructor(attrs = {}) { this.attrs = new Map(Object.entries(attrs)); }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
}
function fakeDoc(pending) {
  return { querySelector: (s) => (s === "[data-cards-pending]" && pending.hasAttribute("data-cards-pending") ? pending : null),
    querySelectorAll: () => [] };
}
function load({ document, setTimeout } = {}) {
  const window = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const ctx = { window, Object, Array, String, Set, Number, JSON };
  if (document) ctx.document = document;
  if (setTimeout) ctx.setTimeout = setTimeout;
  vm.runInNewContext(read("public/static/js/home-content.js"), ctx);
  return window.PSUHomeContent;
}

describe("D83 homepage cards: no Coming Soon flash", () => {
  const home = read("public/index.html");
  const css = read("public/static/css/home-mobile.css");

  it("the module section ships pending, and only that section", () => {
    expect(home).toContain('<section class="section" aria-labelledby="offer-heading" data-cards-pending>');
    expect(home.match(/data-cards-pending/g)).toHaveLength(1);
  });

  it("the hiding rule needs scripts on (.psu-js, set in ux.js in the head) and keeps the space (visibility, not display)", () => {
    expect(css).toContain('.psu-js body[data-page="home"] [data-cards-pending] :is(.promo-badge, .promo-sub, .promo-count, .promo-cta, .home-next-heading) { visibility: hidden; }');
    expect(read("public/static/js/ux.js")).toContain('root.classList?.add("psu-js");');
    expect(home.indexOf('<script src="/static/js/ux.js"></script>')).toBeLessThan(home.indexOf("</head>"));
    const v = createHash("sha256").update(css).digest("hex").slice(0, 12);
    expect(home).toContain(`/static/css/home-mobile.css?v=${v}`);
  });

  it("apply() lifts the pending mark once the cards are set, including when every list failed (shipped state shows)", () => {
    for (const counts of [{ "mock-tests": 1 }, undefined]) {
      const pending = new El({ "data-cards-pending": "" });
      const content = load();
      content.apply(fakeDoc(pending), null, counts);
      expect(pending.hasAttribute("data-cards-pending")).toBe(false);
    }
  });

  it("a slow or stuck load is lifted after 4 s by itself", () => {
    const pending = new El({ "data-cards-pending": "" });
    const timers = [];
    load({ document: fakeDoc(pending), setTimeout: (fn, ms) => timers.push([fn, ms]) });
    expect(timers.map(([, ms]) => ms)).toEqual([4000]);
    expect(pending.hasAttribute("data-cards-pending")).toBe(true);
    timers[0][0]();
    expect(pending.hasAttribute("data-cards-pending")).toBe(false);
  });
});

describe("D83 new mock tests default to unlimited attempts", () => {
  const mocks = read("public/admin/ui/mocks.js");
  it("the new-test form leaves Attempts allowed blank (= unlimited); an existing test keeps its own limit", () => {
    expect(mocks).toContain("name: 'maxAttempts', type: 'number', value: m ? (m.maxAttempts ?? '') : '',");
    expect(mocks).not.toContain(": '1', attrs: { min: '1', max: '100'");
  });
  it("the PDF importer still saves unlimited attempts", () => {
    expect(read("public/admin/ui/pdf-import.js")).toContain("maxAttempts: null");
  });
});
