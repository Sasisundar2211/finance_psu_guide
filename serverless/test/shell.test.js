// Phase 9C site shell: shared header/footer stamped at build time, design system,
// auth-aware nav (UX only). Guards the static-site properties the CSP and the
// page scripts depend on.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { build, listPages, pagePath, renderPage, renderPartial } from "../scripts/build-pages.mjs";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const pages = listPages().map((file) => ({ file, path: pagePath(file), html: readFileSync(file, "utf8") }));
const byPath = Object.fromEntries(pages.map((p) => [p.path, p.html]));
// Student catalogue / practice / mock / blog pages (P2b, migration 0009) run static/js/learn.js.
const LEARN_PAGES = ["/courses/", "/courses/detail/", "/mock-tests/", "/mock-tests/detail/", "/mock-tests/attempt/",
  "/my/courses/", "/my/mock-tests/", "/blog/", "/blog/post/", "/library/practice/", "/buy/"];

// IDs each page script reads (public/static/js/pages.js); a restyle must keep them.
const REQUIRED_IDS = {
  "/accounts/login/": ["message", "login-form", "email", "password", "resend", "google"],
  "/accounts/signup/": ["message", "signup-form", "username", "email", "password1", "password2"],
  "/accounts/password/reset/": ["message", "reset-form", "email"],
  "/accounts/password/reset/key/": ["message", "set-password-form", "password1", "password2"],
  "/accounts/verify-email/": ["message"],
  "/accounts/google/done/": ["message"],
  "/accounts/complete-profile/": ["message", "profile-form", "full-name", "profile-email", "mobile", "qualification", "referral"],
  "/dashboard/": ["message", "content", "who", "email", "welcome-name", "username-form", "new-username", "signout"],
};

describe("build-pages", () => {
  it("every committed page matches the current partials", () => {
    const year = Number(/&copy; (\d{4}) Finance PSU Guide/.exec(byPath["/"])[1]);
    expect(build({ check: true, year })).toEqual([]);
  });

  // D71 (owner request 2026-11-20): one header on every page; the homepage no longer gets its own navigation.
  it("the homepage and inner pages share one header", () => {
    const partials = Object.fromEntries(["header", "footer"].map(name => [name, readFileSync(new URL(`../partials/${name}.html`, import.meta.url), "utf8")]));
    const nav = (html) => html.slice(html.indexOf("<!-- psu:header -->"), html.indexOf("<!-- /psu:header -->")).replace(/ class="nav-link active" href="([^"]+)" aria-current="page"/g, ' class="nav-link" href="$1"');
    for (const path of ["/", "/accounts/login/", "/accounts/signup/", "/courses/detail/"]) {
      const html = byPath[path];
      expect(renderPage(html, path, partials, () => true, 2026)).toBe(html);
      expect(html).not.toContain('>Free AAI Finance</a>');
      expect(nav(html)).toBe(nav(byPath["/courses/detail/"]));
    }
    expect(byPath["/"]).toContain('<a class="btn btn-gold btn-sm ms-xl-1" href="/accounts/signup/">Create account</a>');
    expect(byPath["/"]).not.toContain('Courses, chapter-wise practice questions and timed mock tests');
  });

  it("drops nav items whose page does not exist yet and marks the current page", () => {
    const partial = "{{nav:/courses/:Courses}}\n{{link:/dashboard/:Dashboard}}\n";
    const none = renderPartial(partial, "/dashboard/", () => false, 2026);
    expect(none).not.toContain("/courses/");
    expect(none).toContain('class="nav-link active" href="/dashboard/" aria-current="page"');
    const some = renderPartial(partial, "/courses/x/", (h) => h === "/courses/", 2026);
    expect(some).toContain('<a class="nav-link active" href="/courses/" aria-current="page">Courses</a>');
    expect(some).toContain('<a class="nav-link" href="/dashboard/">Dashboard</a>');
  });
});

describe.each(pages)("page $path", ({ path, html }) => {
  it("uses the shared layout and design system", () => {
    expect(html).toContain('<link rel="stylesheet" href="/static/css/site.css">');
    expect(html).toContain('class="navbar navbar-expand-xl site-nav sticky-top"');
    expect(html).toContain('class="site-footer"');
    expect(html).toMatch(/<main id="main"/);
    expect(html).toContain('href="#main">Skip to main content</a>');
  });

  it("loads scripts in dependency order with no inline script or handler (CSP script-src 'self')", () => {
    const srcs = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
    for (const attrs of srcs) expect(attrs).toMatch(/\bsrc="/);
    const base = ["bootstrap.bundle.min.js", "/static/js/config.js", "/static/js/psu-auth.js", "/static/js/nav.js"];
    // The owner CMS page: psu-auth.js (PSU.apiFetch) must exist before the (deferred) module runs.
    // The reader: pinned PDF.js (a module) must precede the reader module that uses it.
    const order = path === "/admin/" ? [...base, "/admin/app.js"]
      : path === "/library/read/" ? [...base, "/static/vendor/pdfjs-6.3.289/pdf.min.mjs", "/static/js/reader.js"]
      : LEARN_PAGES.includes(path) ? [...base, "/static/js/learn.js"]   // P2b student pages (0009)
      : [...base, "/static/js/pages.js"];
    const at = order.map((s) => html.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).toMatch(/bootstrap\.bundle\.min\.js"\s+integrity="sha384-/);
  });

  it("has unique ids and keeps the ids its page script reads", () => {
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of REQUIRED_IDS[path] || []) expect(ids).toContain(id);
  });

  it("links only to pages and assets that exist", () => {
    for (const [, href] of html.matchAll(/\bhref="(\/[^"#?]*)/g)) {
      const target = href.endsWith("/") ? join(publicDir, href, "index.html") : join(publicDir, href);
      expect(existsSync(target), `${path} → ${href}`).toBe(true);
    }
  });
});

describe("missing pages", () => {
  it("ship a 404.html so Pages answers unknown URLs with HTTP 404, not the home page with 200", () => {
    const html = byPath["/404.html"];
    expect(html).toBeDefined();
    expect(html).toContain("<h1>Page not found</h1>");
    expect(html).toContain('<meta name="robots" content="noindex">');
  });
});

describe("nav.js (auth-aware links are UX only)", () => {
  const src = readFileSync(new URL("../public/static/js/nav.js", import.meta.url), "utf8");
  function run(storage) {
    const els = [{ dataset: { auth: "in" }, hidden: true }, { dataset: { auth: "out" }, hidden: false }];
    const ctx = {
      window: {}, localStorage: storage,
      document: { querySelectorAll: () => els, getElementById: () => null },
    };
    vm.runInContext(src, vm.createContext(ctx));
    return els;
  }

  it("shows signed-in links when a session marker exists", () => {
    const [inEl, outEl] = run({ getItem: () => "nonce" });
    expect([inEl.hidden, outEl.hidden]).toEqual([false, true]);
  });

  it("shows signed-out links without a marker or when storage is blocked", () => {
    for (const storage of [{ getItem: () => null }, { getItem() { throw new Error("blocked"); } }]) {
      const [inEl, outEl] = run(storage);
      expect([inEl.hidden, outEl.hidden]).toEqual([true, false]);
    }
  });

  // RC5: the Admin link shows only when the owner API answered 200 for THIS session (psu.owner === psu.session).
  function runOwner(values) {
    const els = [{ dataset: { auth: "owner" }, hidden: true }];
    const getItem = (k) => {
      if (values === "blocked") throw new Error("blocked");
      return values[k] ?? null;
    };
    const ctx = { window: {}, localStorage: { getItem }, document: { querySelectorAll: () => els, getElementById: () => null } };
    vm.runInContext(src, vm.createContext(ctx));
    return els[0];
  }

  it("owner nav shows the Admin link", () => {
    expect(runOwner({ "psu.session": "n1", "psu.owner": "n1" }).hidden).toBe(false);
  });

  it("ordinary student nav does not show the Admin link (no owner answer, or one from an older session)", () => {
    expect(runOwner({ "psu.session": "n1" }).hidden).toBe(true);
    expect(runOwner({ "psu.session": "n2", "psu.owner": "n1" }).hidden).toBe(true);
  });

  it("anonymous nav does not show the Admin link (also with a stale owner marker or blocked storage)", () => {
    expect(runOwner({}).hidden).toBe(true);
    expect(runOwner({ "psu.owner": "n1" }).hidden).toBe(true);
    expect(runOwner("blocked").hidden).toBe(true);
  });

  it("every page header carries the Admin link, hidden by default, pointing at /admin/", () => {
    const withHeader = pages.filter((p) => p.html.includes("<!-- psu:header -->"));
    expect(withHeader.length).toBeGreaterThan(10);
    for (const { file, html } of withHeader) {
      expect(html, file).toMatch(/<li class="nav-item" data-auth="owner" hidden><a class="nav-link" href="\/admin\/">Admin<\/a><\/li>/);
    }
  });
});
