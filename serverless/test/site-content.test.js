// Client UI directive 2026-10-04: the homepage uses the client-supplied artwork (designated banner first),
// every image is delivered responsively without layout shift, every link resolves, and the three policy
// pages carry exactly the words of the supplied PDFs (design/client-assets/legal/*.txt = pypdf extraction).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const pub = join(root, "public");
const read = (p) => readFileSync(join(pub, p), "utf8");
const manifest = JSON.parse(read("static/img/site/manifest.json"));
const home = read("index.html");
const pageExists = (href) => existsSync(join(pub, href.split(/[?#]/)[0], href.split(/[?#]/)[0].endsWith("/") ? "index.html" : ""));
const text = (htmlFragment) => htmlFragment.replace(/<\/?(?:a|span)(?=[\s>])[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&middot;/g, "·")
  .replace(/&rarr;/g, "→").replace(/\s+/g, " ").trim();

describe("homepage: client artwork", () => {
  const imgs = [...home.matchAll(/<img\b([^>]*)>/g)].map((m) => m[1]);
  const attr = (a, name) => (a.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1];

  it("the designated Homepage Banner is the first image, eager and high priority, and preloaded", () => {
    expect(manifest["homepage-banner"].source).toBe("Finance PSU Guide_ Homepage Banner.png");
    const first = imgs[0];
    expect(attr(first, "src")).toMatch(/^\/static\/img\/site\/homepage-banner-\d+\.jpg$/);
    expect(attr(first, "loading")).toBe("eager");
    expect(attr(first, "fetchpriority")).toBe("high");
    expect(home).toMatch(/<link rel="preload" as="image" type="image\/webp" imagesrcset="[^"]*homepage-banner-2048\.webp 2048w/);
    expect(home.indexOf("homepage-banner")).toBeLessThan(home.indexOf("study-bundle"));
  });

  it("RC6.2: no unsupported quantity claim — the '130+ Previous Papers' artwork is neither shown nor delivered", () => {
    expect(home).not.toMatch(/130\+|previous-papers-/);
    expect(manifest["previous-papers"]).toBeUndefined();
    expect(existsSync(join(pub, "static/img/site/previous-papers-960.jpg"))).toBe(false);
    expect(existsSync(join(root, "design/client-assets/images/1_130+ PSU Finance Previous Papers.png"))).toBe(true);  // original kept
  });

  it("an intentional selection: each artwork at most once, every delivered image used, no gallery", () => {
    const order = ["study-bundle", "model-question-sets", "mock-tests"];   // D42 module order (Previous Papers: no artwork)
    const at = order.map((slug) => home.indexOf(`/static/img/site/${slug}-`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const css = read("static/css/site.css");
    for (const slug of Object.keys(manifest)) {
      const inPage = imgs.filter((a) => attr(a, "src").includes(`/${slug}-`)).length;
      const inCss = css.includes(`/static/img/site/${slug}-`);
      expect(inPage + (inCss ? 1 : 0), slug).toBe(1);   // used exactly once: as content or as decoration
    }
    expect(css).toContain("/static/img/site/prepare-for-success-");   // decorative background, not a content card
    expect(imgs.length).toBeLessThanOrEqual(6);
  });

  it("the obsolete exam-package poster (old WhatsApp number in the artwork) is not rendered or delivered", () => {
    // Client 2026-10-06: support number is +91 9010397696; this supplied poster shows a superseded number, so
    // it is withdrawn (not edited, not replaced). Its derived web copies must not be reachable either.
    expect(home).not.toMatch(/exam-package-poster/);
    expect(read("static/css/site.css")).not.toMatch(/exam-package-poster/);
    expect(manifest).not.toHaveProperty("exam-package-poster");
    for (const f of ["400.webp", "700.webp", "1024.webp", "700.jpg"]) {
      expect(existsSync(join(pub, "static/img/site", `exam-package-poster-${f}`)), f).toBe(false);
    }
    expect(Object.keys(manifest).sort()).toEqual(
      ["homepage-banner", "mock-tests", "model-question-sets", "prepare-for-success", "study-bundle"]);   // previous-papers withdrawn in RC6.2, aai-bundle in D42
  });

  it("every image: exact intrinsic size, alt text, lazy below the fold, WebP srcset whose files exist", () => {
    imgs.forEach((a, i) => {
      const slug = attr(a, "src").match(/site\/([a-z-]+)-\d+\.jpg$/)[1];
      const m = manifest[slug];
      expect([Number(attr(a, "width")), Number(attr(a, "height"))], slug).toEqual([m.width, m.height]);
      expect((attr(a, "alt") || "").length, slug).toBeGreaterThan(20);
      if (i > 0) expect(attr(a, "loading"), slug).toBe("lazy");
      expect(existsSync(join(pub, attr(a, "src"))), slug).toBe(true);
    });
    for (const [, srcset] of home.matchAll(/<source type="image\/webp" srcset="([^"]+)"/g)) {
      for (const part of srcset.split(", ")) {
        const [file, w] = part.split(" ");
        expect(existsSync(join(pub, file)), file).toBe(true);
        expect(w).toMatch(/^\d+w$/);
      }
    }
  });

  it("no delivered copy is larger than 300 KB, and none is upscaled", () => {
    for (const [slug, m] of Object.entries(manifest)) {
      for (const [w, f] of [...Object.entries(m.webp), ...Object.entries(m.jpeg)]) {
        expect(Number(w), f).toBeLessThanOrEqual(m.width);
        expect(readFileSync(join(pub, "static/img/site", f)).length, f).toBeLessThan(300_000);
      }
    }
  });

  it("every homepage link resolves to an existing page (no invented routes)", () => {
    const hrefs = [...home.matchAll(/<a\b[^>]*\bhref="([^"#]+)"/g)].map((m) => m[1]).filter((h) => h.startsWith("/"));
    expect(hrefs.length).toBeGreaterThan(20);
    for (const h of hrefs) expect(pageExists(h), h).toBe(true);
    for (const href of ["/library/", "/library/#previous-papers", "/model-question-sets/"]) expect(home).toContain(`class="promo-link" href="${href}"`);
  });

  it("the subjects section is the verbatim text of the supplied 'Subjects details' image", () => {
    const section = home.slice(home.indexOf('id="subjects-heading"'), home.indexOf('id="package-heading"'));
    expect(text(section)).toContain("Chapter-wise MCQs (E-Book) Professional Knowledge Financial Accounting Cost Accounting "
      + "Corporate Accounting Financial Management Taxation Auditing Business Laws etc. General Aptitude English Language "
      + "Reasoning Quantitative Aptitude GK/GS Current Affairs");
  });
});

describe("premium documents never ship as static files", () => {
  it("public/ holds no PDF at all (premium PDFs live only in private R2 behind the entitlement check)", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    expect(walk(pub).filter((f) => /\.pdf$/i.test(f))).toEqual([]);
  });
});

describe("header and footer on every page", () => {
  const pages = ["index.html", "courses/index.html", "library/index.html", "privacy-policy/index.html", "admin/index.html"];
  it.each(pages)("%s: nav keeps every destination; footer links the three policies and the contact e-mail", (p) => {
    const html = read(p);
    for (const href of ["/", "/courses/", "/mock-tests/", "/library/", "/blog/", "/dashboard/", "/my/courses/",
      "/my/mock-tests/", "/accounts/login/", "/accounts/signup/"]) {
      expect(html, href).toContain(`href="${href}"`);
    }
    for (const href of ["/privacy-policy/", "/terms-and-conditions/", "/refund-policy/"]) expect(html).toContain(`<a href="${href}">`);
    expect(html).toContain('href="mailto:financepsuguide@gmail.com"');
    expect(html).not.toMatch(/\+91|facebook|instagram|twitter|linkedin/i);   // nothing invented in the footer
  });
});

describe("policy pages = the supplied PDFs, word for word", () => {
  const fixture = (name) => readFileSync(join(root, "design/client-assets/legal", name), "utf8").replace(/\r\n/g, "\n");
  const words = (s) => s.replace(/-\n/g, "-").replace(/\s+/g, " ").trim();
  it.each([
    ["privacy-policy", "Finance_PSU_Guide_Privacy_Policy.txt", "Privacy Policy", 20],
    ["terms-and-conditions", "Finance_PSU_Guide_Terms_and_Conditions_Final.txt", "Terms &amp; Conditions", 38],
    ["refund-policy", "Finance_PSU_Guide_Refund_Cancellation_Policy.txt", "Refund &amp; Cancellation Policy", 14],
  ])("/%s/", (route, txt, title, sections) => {
    const html = read(`${route}/index.html`);
    expect(html).toContain(`<h1 id="page-title">${title}</h1>`);
    const article = html.slice(html.indexOf("<article"), html.indexOf("</article>"));
    const source = fixture(txt).split("\n").slice(1).join("\n");          // line 1 = the title (the page's h1)
    const pageText = text(article);
    expect(pageText).toBe(
      words(source).replace(/(^| )[•-] /g, "$1").replace(/\s+/g, " ").trim());
    expect([...article.matchAll(/<h2>/g)]).toHaveLength(sections);
    const numbers = [...article.matchAll(/<h2>(\d+)\./g)].map((m) => Number(m[1]));
    expect(numbers).toEqual(Array.from({ length: sections }, (_, i) => i + 1));   // order preserved, none missing
    expect(article).not.toMatch(/lorem|placeholder|TODO|TBD/i);
  });

  it("the source PDFs are the stored originals (provenance)", () => {
    for (const f of ["Finance_PSU_Guide_Privacy_Policy.pdf", "Finance_PSU_Guide_Terms_and_Conditions_Final.pdf",
      "Finance_PSU_Guide_Refund_Cancellation_Policy.pdf"]) {
      expect(readFileSync(join(root, "design/client-assets/legal", f)).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });
});

describe("D38 opt-in analytics wiring", () => {
  const pages = ["index.html", "courses/index.html", "dashboard/index.html", "library/read/index.html", "admin/index.html"];
  it.each(pages)("%s: loads the first-party analytics script (deferred) and a hidden preferences link", (p) => {
    const html = read(p);
    expect(html).toContain('<script src="/static/js/analytics.js" defer></script>');
    expect(html).toContain('<li data-analytics-prefs hidden><a href="#analytics-preferences">Analytics preferences</a></li>');
  });
  it("the script is inert unless collection is switched on, and talks only to this site", () => {
    const js = read("static/js/analytics.js");
    expect(js).toContain("const enabled = cfg.analyticsCollection === true;");
    expect(js).toMatch(/if \(!enabled\) return;/);
    expect(js).toContain('fetch("/api/analytics/collect"');
    expect(js).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);              // no third-party endpoint
    expect(js).not.toMatch(/navigator\.(userAgent|plugins|hardwareConcurrency|deviceMemory)|canvas|WebGL/i);  // no fingerprinting
  });
  it("the dashboard's optional answers say they are optional and offer 'Prefer not to say'", () => {
    const html = read("dashboard/index.html");
    expect(html).toContain("Answering is optional and does not affect your account, study access or purchases.");
    expect((html.match(/value="PREFER_NOT_TO_SAY"/g) || []).length).toBe(2);
    expect(html).not.toMatch(/date of birth|type="date"/i);
  });
});

// AAI Model Question Sets (2026-10-14): the "Model Set Questions" page shows the supplied
// "3_PSU Finance Model Question Sets.png" (and no other artwork) through the responsive pipeline.
describe("Model Set Questions page", () => {
  const href = "/courses/aai-junior-executive/model-question-sets/";
  const page = read("courses/aai-junior-executive/model-question-sets/index.html");
  const imgs = [...page.matchAll(/<img\b([^>]*)>/g)].map((m) => m[1]);
  const attr = (a, name) => (a.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1];

  it("uses the supplied Model Question Sets artwork once, at exact size, with WebP copies that exist", () => {
    const m = manifest["model-question-sets"];
    expect(m.source).toBe("3_PSU Finance Model Question Sets.png");
    expect(m.sha256).toBe("2b92d79af611ff2b47df6a12e349c5d6ca1b6f8936b623ba267a05b980d2f6d8");
    expect(imgs).toHaveLength(1);
    expect(attr(imgs[0], "src")).toBe("/static/img/site/model-question-sets-960.jpg");
    expect([Number(attr(imgs[0], "width")), Number(attr(imgs[0], "height"))]).toEqual([m.width, m.height]);
    expect((attr(imgs[0], "alt") || "").length).toBeGreaterThan(20);
    const [, srcset] = page.match(/<source type="image\/webp" srcset="([^"]+)"/);
    expect(srcset.split(", ").map((p) => p.split(" ")[0])).toEqual(Object.values(m.webp).map((f) => `/static/img/site/${f}`));
    for (const f of [...Object.values(m.webp), ...Object.values(m.jpeg)]) expect(existsSync(join(pub, "static/img/site", f)), f).toBe(true);
    expect(page).not.toMatch(/previous-papers|130\+/);
  });

  it("is a pages.js page with the listing container, reached from the examination folders, not from the top nav (D42)", () => {
    expect(page).toContain('data-page="model-question-sets"');
    expect(page).toContain('<div id="model-sets"');
    expect(page).toContain('<script src="/static/js/pages.js"></script>');
    expect(page).toContain('<li class="breadcrumb-item"><a href="/model-question-sets/">Model Question Sets</a></li>');
    expect(page.match(/aria-current="page"/g)).toHaveLength(2);   // the Courses nav link and the breadcrumb item, nothing else
    for (const p of ["index.html", "courses/index.html", "library/index.html", "privacy-policy/index.html",
      "courses/aai-junior-executive/model-question-sets/index.html", "model-question-sets/index.html"]) {
      expect(read(p), p).not.toMatch(/Model Set Questions/);
      expect(read(p).slice(0, read(p).indexOf("<!-- /psu:header -->")), p).not.toContain(href);
    }
  });
});

// D42 (client correction 2026-10-14): homepage = hero, then "Everything You Need for PSU Finance Exams" with exactly
// four modules; Popular courses, the Mock tests cards and Practice modules are no longer homepage sections.
describe("homepage modules (D42)", () => {
  const modules = home.slice(home.indexOf('id="offer-heading"'), home.indexOf('id="why-heading"'));
  const titles = [...modules.matchAll(/<span class="promo-title">([^<]+)<\/span>/g)].map((m) => m[1]);

  it("keeps the hero banner and its calls to action", () => {
    expect(home).toContain('<section class="home-hero" aria-labelledby="hero-heading">');
    for (const a of ['href="/accounts/signup/" data-auth="out">Start your preparation', 'href="/courses/">Explore courses']) expect(home).toContain(a);
  });

  it("removes Popular courses, the Mock tests cards, Practice modules and the duplicate papers teaser", () => {
    for (const gone of ["home-courses", "home-mocks", "home-practice", "Popular courses", "Practice modules", "papers-heading", "papers-teaser"]) {
      expect(home, gone).not.toContain(gone);
    }
  });

  it("one section titled 'Everything You Need for PSU Finance Exams' with exactly four modules, Mock Tests last", () => {
    expect(home.match(/Everything You Need for PSU Finance Exams/g)).toHaveLength(1);
    expect(titles).toEqual(["Study Materials", "Previous Papers", "Model Question Sets", "Mock Tests"]);
    expect(modules.match(/<li class="promo-card">/g)).toHaveLength(4);
  });

  it("Mock Tests is a 'Coming Soon' card with no link and no mock inventory; the other three link to real pages", () => {
    const mock = modules.slice(modules.indexOf('data-module="mock-tests"'));
    expect(mock).toContain("Coming Soon");
    expect(mock.slice(0, mock.indexOf("</li>"))).not.toMatch(/<a\b/);
    expect(modules).not.toContain('href="/mock-tests/');
    for (const h of ["/library/", "/model-question-sets/"]) expect(pageExists(h), h).toBe(true);
    expect(read("static/js/pages.js")).toContain('"previous-papers"');   // the library section the card's #anchor targets
  });
});

describe("Model Question Sets examination folders (D42)", () => {
  const page = read("model-question-sets/index.html");
  it("is a pages.js page with the folder container and no top-nav entry of its own", () => {
    expect(page).toContain('data-page="model-question-set-exams"');
    expect(page).toContain('<div id="exam-folders"');
    expect(page).toContain('<h1 id="page-title">Model Question Sets</h1>');
    expect(page).toContain('<script src="/static/js/pages.js"></script>');
    expect(page).not.toMatch(/aria-current="page"/);   // not a nav destination
  });
});
