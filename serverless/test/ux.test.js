// D50 shared UX (public/static/js/ux.js): only exact public paths are cached, a failed refresh never invents data,
// protected paths cannot enter "recently viewed", and the shell loads it without weakening CSP. A minimal DOM shim
// runs the real file; layout, focus and contrast are covered by the browser run recorded with the release.
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { commandMatches } from "../public/admin/model.js";
import { listPages } from "../scripts/build-pages.mjs";

const src = readFileSync(new URL("../public/static/js/ux.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/static/css/site.css", import.meta.url), "utf8");
const auth = readFileSync(new URL("../public/static/js/psu-auth.js", import.meta.url), "utf8");

function load(seed = {}) {
  const store = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), dump: () => Object.fromEntries(m) };
  };
  const attrs = {};
  const window = { localStorage: store(seed.local), sessionStorage: store(seed.session) };
  const document = {
    documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] },
    readyState: "loading", addEventListener() {}, getElementById: () => null,
  };
  window.document = document;
  vm.runInNewContext(src, { window, document, Date, JSON, Math, String, Boolean, WeakMap, Map, Set });
  return { ux: window.PSUUX, window, attrs };
}

describe("theme and text size apply before first paint", () => {
  it("defaults to the client's light brand, with no system-preference override", () => {
    const { attrs } = load();
    expect(attrs["data-bs-theme"]).toBe("light");
    expect(attrs["data-text-size"]).toBe("normal");
    expect(src).not.toMatch(/prefers-color-scheme/);
  });
  it("starts light, honours a stored dark choice and shows the toggle (D53-1, client approved)", () => {
    expect(src).toContain("const DARK_MODE_ENABLED = true;");
    expect(load({ local: {} }).attrs["data-bs-theme"]).toBe("light");
    expect(load({ local: { "psu.theme": "dark" } }).attrs["data-bs-theme"]).toBe("dark");
    expect(load({ local: { "psu.theme": "something-else" } }).attrs["data-bs-theme"]).toBe("light");
    const button = { hidden: true, setAttribute() {}, getAttribute: () => "Switch to dark mode", addEventListener: vi.fn() };
    const window = { localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null }, addEventListener() {} };
    const attrs = {};
    const document = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] }, readyState: "complete", createElement: () => ({ setAttribute() {}, addEventListener() {}, append() {} }),
      getElementById: (id) => (id === "theme-toggle" ? button : null), querySelector: () => null, body: { dataset: { page: "reader" }, append() {} }, addEventListener() {} };
    window.document = document;
    vm.runInNewContext(src, { window, document, Date, JSON, Math, String, Boolean, WeakMap, Map, Set });
    expect(button.hidden).toBe(false);
    expect(button.addEventListener).toHaveBeenCalledTimes(1);
  });
  it("still starts light when browser storage is blocked", () => {
    const attrs = {}; const window = {}; Object.defineProperty(window, "localStorage", { get() { throw new Error("SecurityError"); } }); Object.defineProperty(window, "sessionStorage", { get() { throw new Error("SecurityError"); } });
    const document = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] }, readyState: "loading", getElementById: () => null, querySelector: () => null, body: { dataset: {} }, addEventListener() {} };
    window.document = document;
    expect(() => vm.runInNewContext(src, { window, document, Date, JSON, Math, String, Boolean, WeakMap, Map, Set })).not.toThrow();
    expect(attrs["data-bs-theme"]).toBe("light");
  });
  it("keeps a stored text size and ignores unknown values", () => {
    expect(load({ local: { "psu.textSize": "large" } }).attrs["data-text-size"]).toBe("large");
    expect(load({ local: { "psu.textSize": "huge" } }).attrs["data-text-size"]).toBe("normal");
  });
});

describe("swr (D50-3)", () => {
  const data = [{ id: "a" }];
  it("never stores or replays a path outside the public allow-list", async () => {
    for (const path of ["/api/assets/readable", "/api/assets/x/pdf", "/api/admin/catalog", "/api/session/claim", "/api/catalog?x=1", "/api/blog/slug"]) {
      const { ux, window } = load({ session: { [`psu.swr:${path}`]: JSON.stringify({ at: Date.now(), data }) } });
      const draw = vi.fn();
      await ux.swr(path, async () => ["fresh"], draw);
      expect(draw).toHaveBeenCalledTimes(1);
      expect(JSON.parse(JSON.stringify(draw.mock.calls[0][0]))).toEqual(["fresh"]);
      expect(Object.keys(window.sessionStorage.dump())).toEqual([`psu.swr:${path}`]);   // only the planted row, unchanged
      expect(JSON.parse(window.sessionStorage.dump()[`psu.swr:${path}`]).data).toEqual(data);
    }
  });
  it("first visit: one draw, then stored", async () => {
    const { ux, window } = load();
    const draw = vi.fn();
    await ux.swr("/api/catalog", async () => data, draw);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(draw.mock.calls[0][1]).toBe(false);
    expect(JSON.parse(window.sessionStorage.dump()["psu.swr:/api/catalog"]).data).toEqual(data);
  });
  const seeded = (age = 0) => ({ session: { "psu.swr:/api/catalog": JSON.stringify({ at: Date.now() - age, data }) } });
  it("same answer: painted once from the copy", async () => {
    const { ux } = load(seeded());
    const draw = vi.fn();
    await ux.swr("/api/catalog", async () => [{ id: "a" }], draw);
    expect(draw).toHaveBeenCalledTimes(1);
  });
  it("changed answer: redraws with the clear flag", async () => {
    const { ux } = load(seeded());
    const draw = vi.fn();
    await ux.swr("/api/catalog", async () => [{ id: "b" }], draw);
    expect(draw.mock.calls.map((c) => c[1])).toEqual([false, true]);
  });
  it("failed refresh keeps a copy on screen; with no copy the caller sees the error", async () => {
    const { ux } = load(seeded());
    const draw = vi.fn();
    await ux.swr("/api/catalog", async () => { throw new Error("down"); }, draw);
    expect(draw).toHaveBeenCalledTimes(1);
    await expect(load().ux.swr("/api/catalog", async () => { throw new Error("down"); }, draw)).rejects.toThrow("down");
  });
  it("ignores a copy older than ten minutes and a corrupt copy", async () => {
    for (const seed of [seeded(11 * 60 * 1000), { session: { "psu.swr:/api/catalog": "{nope" } }]) {
      const draw = vi.fn();
      await load(seed).ux.swr("/api/catalog", async () => ["fresh"], draw);
      expect(draw).toHaveBeenCalledTimes(1);
      expect(draw.mock.calls[0][1]).toBe(false);
    }
  });
});

describe("recently viewed (D50-4)", () => {
  const id = "aaaaaaaa-0000-4000-8000-000000000001";
  it("is off until the client approves it", () => {
    expect(load().ux.recentEnabled).toBe(false);
  });
  it("refuses every path but a public course or article", () => {
    const { ux, window } = load();
    for (const path of ["/library/read/?id=x", "/admin/", "/dashboard/", "/blog/post/?preview=" + id, "/mock-tests/attempt/?id=" + id, "/courses/detail/?id=x"]) ux.rememberRecent(path, "T");
    expect(window.localStorage.dump()["psu.recent"]).toBeUndefined();
    ux.rememberRecent(`/courses/detail/?id=${id}`, "Course");
    ux.rememberRecent("/blog/post/?slug=a-post", "Post");
    ux.rememberRecent(`/courses/detail/?id=${id}`, "Course");
    expect(JSON.parse(JSON.stringify(ux.recentItems())).map((r) => r.title)).toEqual(["Course", "Post"]);
  });
  it("drops planted rows and keeps at most five", () => {
    const planted = JSON.stringify([{ path: "javascript:alert(1)", title: "x" }, { path: "/admin/", title: "y" }, { path: "/blog/post/?slug=ok", title: "ok" }]);
    const { ux } = load({ local: { "psu.recent": planted } });
    expect(ux.recentItems()).toHaveLength(1);
    for (let i = 0; i < 8; i += 1) ux.rememberRecent(`/blog/post/?slug=p${i}`, `P${i}`);
    expect(ux.recentItems()).toHaveLength(5);
  });
});

describe("small helpers", () => {
  it("reading time is at least a minute at 200 words a minute", () => {
    const { ux } = load();
    expect(ux.readingMinutes("few words")).toBe(1);
    expect(ux.readingMinutes(Array(1000).fill("w").join(" "))).toBe(5);
  });
  it("search needs every word, in any order and case", () => {
    const { ux } = load();
    expect(ux.matches("Topic 4 Auditing", "auditing TOPIC")).toBe(true);
    expect(ux.matches("Topic 4 Auditing", "auditing tax")).toBe(false);
    expect(ux.matches("anything", "   ")).toBe(true);
  });
  it("command menu filters by every word and keeps listed order", () => {
    const list = [{ label: "Go to Blog" }, { label: "New blog post" }, { label: "Go to Courses" }];
    expect(commandMatches(list, "blog").map((c) => c.label)).toEqual(["Go to Blog", "New blog post"]);
    expect(commandMatches(list, "go courses").map((c) => c.label)).toEqual(["Go to Courses"]);
    expect(commandMatches(list, "")).toHaveLength(3);
  });
});

describe("owner UI modules", () => {
  // These files only run in a browser: a missing import stops a whole tab, and nothing else here would see it.
  it("every helper a module uses from common.js is imported", () => {
    const common = readFileSync(new URL("../public/admin/ui/common.js", import.meta.url), "utf8");
    const exported = [...common.matchAll(/export function (\w+)/g)].map((m) => m[1]);
    for (const file of readdirSync(new URL("../public/admin/ui/", import.meta.url)).filter((f) => f.endsWith(".js") && f !== "common.js")) {
      const code = readFileSync(new URL(`../public/admin/ui/${file}`, import.meta.url), "utf8");
      const imported = new Set(([...code.matchAll(/import \{([^}]+)\} from '\.\/common\.js'/g)].flatMap((m) => m[1].split(","))).map((n) => n.trim()));
      for (const name of exported) if (new RegExp(`(^|[^.\\w])${name}\\(`).test(code)) expect(imported.has(name), `${file} uses ${name}`).toBe(true);
    }
  });
});

describe("shell, CSP and sign-out", () => {
  const pages = listPages().filter((f) => !/\b404\.html$/.test(f)).map((f) => readFileSync(f, "utf8")).filter((h) => h.includes("<!-- psu:header -->"));
  it("every page loads ux.js, not deferred, before its page scripts, and offers the theme control", () => {
    expect(pages.length).toBeGreaterThan(20);
    for (const html of pages) {
      expect(html).toContain('<script src="/static/js/ux.js"></script>');
      expect(html.indexOf("/static/js/ux.js")).toBeLessThan(html.indexOf("/static/js/psu-auth.js"));
      expect(html).toMatch(/id="theme-toggle" hidden>/);
    }
  });
  it("adds no inline style or handler, and skeleton motion respects reduced motion", () => {
    expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setAttribute\("style"/);
    expect(css).not.toMatch(/@view-transition/);   // withheld: raises page errors when a protected page redirects (D50-9)
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ \.skeleton-card \{ animation: none/);
  });
  it("ux.js touches no session, entitlement or PDF path, and registers no service worker or Cache Storage", () => {
    expect(src).not.toMatch(/psu\.session|psu\.owner|serviceWorker|caches\.|indexedDB|\/api\/assets/);
  });
  it("sign-out and both forced exits clear owner drafts", () => {
    expect(auth.match(/clearDrafts\(\);/g)).toHaveLength(3);
    expect(auth).toContain('key.startsWith("psu.draft.")');
  });
});
