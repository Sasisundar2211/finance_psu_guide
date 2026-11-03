// Interactive hero contract: test the shipped markup and the controller's actual DOM behavior.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const home = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/static/css/site.css", import.meta.url), "utf8");
const script = readFileSync(new URL("../public/static/js/hero-preview.js", import.meta.url), "utf8");
const keys = ["study", "practice", "exam", "support"];

function mockElement(dataset = {}, hidden = false) {
  const events = new Map(), attrs = new Map(), classes = new Set();
  const el = {
    dataset, hidden, focused: false,
    classList: {
      add: (x) => classes.add(x),
      remove: (x) => classes.delete(x),
      contains: (x) => classes.has(x),
      toggle: (x, force) => { if (force) classes.add(x); else classes.delete(x); },
    },
    addEventListener: (type, callback) => events.set(type, callback),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    getAttribute: (name) => attrs.get(name) ?? null,
    focus(options) { this.focused = true; this.focusOptions = options; },
    scrollIntoView(options) { this.scrolled = options; },
    click() { events.get("click")?.({ preventDefault() {} }); },
  };
  return el;
}
function runtime(mobile = false) {
  const hero = mockElement();
  const triggers = keys.map((key) => mockElement({ preview: key }));
  const panels = keys.map((key) => mockElement({ heroPanel: key }, true));
  const close = mockElement();
  const choices = ["credit", "debit", "neither"].map((key) => mockElement({ heroChoice: key }));
  const feedback = mockElement({}, true);
  const preview = mockElement({}, true);
  preview.closest = () => hero;
  preview.querySelectorAll = (selector) => selector === "[data-hero-panel]" ? panels : choices;
  preview.querySelector = (selector) => selector === ".hero-preview-close" ? close : feedback;
  const listeners = new Map();
  const document = {
    getElementById: (id) => id === "hero-feature-preview" ? preview : null,
    querySelectorAll: () => triggers,
    addEventListener: (event, cb) => listeners.set(event, cb),
  };
  vm.runInNewContext(script, { document, window: { matchMedia: (q) => ({ matches: mobile && q.includes("max-width") }) } });
  return { hero, triggers, panels, close, choices, feedback, preview, listeners };
}

describe("interactive hero", () => {
  it("preserves all four CMS-editable feature text slots and the client image as the no-JS fallback", () => {
    expect(home).toContain('src="/static/img/site/hero-art-800.jpg"');
    for (const [i, key] of keys.entries()) {
      expect(home).toContain('data-preview="' + key + '"');
      expect(home).toContain('data-hero-text="feature' + (i + 1) + '"');
      expect(home).toContain('data-hero-panel="' + key + '"');
      expect(home).toContain('id="hero-panel-title-' + key + '"');
    }
    expect(home).toContain('id="hero-feature-preview" role="region" tabindex="-1" hidden');
    expect(home).toContain('src="/static/js/hero-preview.js"');
  });

  it("opens each distinct preview, switches without stale expanded states, and toggles closed", () => {
    const { hero, triggers, panels, preview } = runtime();
    for (let i = 0; i < keys.length; i += 1) {
      triggers[i].click();
      expect(preview.hidden).toBe(false);
      expect(preview.getAttribute("aria-labelledby")).toBe("hero-panel-title-" + keys[i]);
      expect(hero.classList.contains("is-preview-open")).toBe(true);
      expect(triggers.map((x) => x.getAttribute("aria-expanded"))).toEqual(keys.map((_, n) => String(n === i)));
      expect(panels.map((x) => x.hidden)).toEqual(keys.map((_, n) => n !== i));
    }
    triggers[3].click();
    expect(preview.hidden).toBe(true);
    expect(hero.classList.contains("is-preview-open")).toBe(false);
    expect(triggers[3].focused).toBe(true);
  });

  it("restores trigger focus on close and Escape; mobile scrolling respects reduced motion", () => {
    const { triggers, close, preview, listeners } = runtime(true);
    triggers[1].click();
    expect(preview.scrolled.block).toBe("nearest");
    close.click();
    expect(preview.hidden).toBe(true);
    expect(triggers[1].focused).toBe(true);
    triggers[0].click();
    let prevented = false;
    listeners.get("keydown")({ key: "Escape", preventDefault() { prevented = true; } });
    expect(prevented).toBe(true);
    expect(preview.hidden).toBe(true);
    expect(triggers[0].focused).toBe(true);
  });

  it("responds to sample answers without recording a score or submitting an exam attempt", () => {
    const { triggers, choices, feedback } = runtime();
    triggers[1].click();
    choices[0].click();
    expect(feedback.hidden).toBe(false);
    expect(feedback.dataset.result).toBe("incorrect");
    expect(feedback.textContent).toMatch(/debit increases an asset account/i);
    choices[1].click();
    expect(feedback.dataset.result).toBe("correct");
    expect(choices[1].getAttribute("aria-pressed")).toBe("true");
    expect(choices[0].getAttribute("aria-pressed")).toBe("false");
    expect(home).toContain("not an official exam question");
    expect(script).not.toMatch(/fetch\(|localStorage|sessionStorage/);
  });

  it("uses existing destination routes, has focus and reduced-motion styles, and no new libraries", () => {
    for (const path of ["/library/", "/courses/", "/model-question-sets/", "/mock-tests/"]) {
      expect(home).toContain('href="' + path + '"');
    }
    expect(home).toContain('href="https://wa.me/919010397696"');
    expect(css).toMatch(/\.home-hero-feature:focus-visible/);
    expect(css).toMatch(/\.hero-preview-surface :is\(a, button\):focus-visible/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.hero-preview-surface/);
    expect(css).toContain(".home-hero.is-preview-open .home-hero-art");
  });
});
