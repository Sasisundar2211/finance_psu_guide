// Client UI directive 2026-10-04: the homepage uses the client-supplied artwork (designated banner first),
// every image is delivered responsively without layout shift, every link resolves, and the three policy
// pages carry exactly the words of the supplied PDFs (design/client-assets/legal/*.txt = pypdf extraction).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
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

  it("the image-led stylesheet uses a content version so cached old cropping cannot reappear", () => {
    const version = createHash("sha256").update(read("static/css/home-mobile.css")).digest("hex").slice(0, 12);
    expect(home).toContain(`href="/static/css/home-mobile.css?v=${version}"`);
    expect(home).not.toContain('href="/static/css/home-mobile.css"');
  });

  it("the designated Homepage Banner's picture is the first image, eager and high priority, and preloaded", () => {
    expect(manifest["hero-art"].source).toBe("Finance PSU Guide_ Homepage Banner.png");
    const first = imgs[0];
    expect(attr(first, "src")).toMatch(/^\/static\/img\/site\/hero-art-full-\d+\.jpg$/);
    expect(attr(first, "loading")).toBe("eager");
    expect([manifest["hero-art"].width, manifest["hero-art"].height]).toEqual([2048, 768]);
    expect(Object.values(manifest["hero-art"].webp).every(file => file.startsWith("hero-art-full-"))).toBe(true); // cached legacy crops must not be reused
    expect(attr(first, "fetchpriority")).toBe("high");
    expect(home).toMatch(/<link rel="preload" as="image" type="image\/webp" imagesrcset="[^"]*hero-art-full-2048\.webp 2048w/);
    expect(home.indexOf("hero-art")).toBeLessThan(home.indexOf("study-bundle"));
  });

  it("client previous-paper artwork remains visible while upcoming access stays disabled", () => {
    expect(manifest["previous-papers"].source).toBe("1_130+ PSU Finance Previous Papers.png");
    const card = home.slice(home.indexOf('data-module="previous-papers"'));
    const cardHtml = card.slice(0, card.indexOf("</li>"));
    expect(cardHtml).toContain("Coming Soon");
    expect(cardHtml).toContain("<picture>");
    expect(cardHtml).not.toMatch(/<picture[^>]*\bhidden|<img[^>]*\bhidden/);
    expect(home).not.toMatch(/130\+/); // promotional count stays inside original pixels, never a live inventory claim
    expect(cardHtml).not.toMatch(/<a\b|href=/);   // never links to an unavailable collection
    const outside = home.replace(cardHtml, "");
    expect(outside).not.toMatch(/130\+|previous-papers-/);   // the number appears nowhere else on the page
  });

  it("an intentional selection: each artwork at most once, every delivered image used, no gallery", () => {
    const order = ["model-question-sets", "previous-papers", "study-bundle", "mock-tests"];   // D43 module order
    const at = order.map((slug) => home.indexOf(`/static/img/site/${slug}-`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const slug of Object.keys(manifest)) {
      const inPage = imgs.filter((a) => attr(a, "src").includes(`/${slug}-`)).length;
      expect(inPage, slug).toBe(1);   // every required original has one visible content image
    }
    expect(read("static/css/home-mobile.css")).toMatch(/\.home-why::before\s*\{[^}]*display:\s*none/); // original is now visible content, not a faded duplicate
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
      ["hero-art", "mock-tests", "model-question-sets", "prepare-for-success", "previous-papers", "study-bundle"]);   // aai-bundle withdrawn in D42; previous-papers back in D43
  });

  it("every image: exact intrinsic size, alt text, lazy below the fold, WebP srcset whose files exist", () => {
    imgs.forEach((a, i) => {
      const [slug, m] = Object.entries(manifest).find(([, item]) => Object.values(item.jpeg).some(file => attr(a, "src").endsWith("/" + file)));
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
    expect(home).toContain('class="promo-link" href="/model-question-sets/"');   // D43: the one available module
  });

  it("distinguishes selected published finance topics from proposed aptitude syllabus areas", () => {
    const section = home.slice(home.indexOf('id="subjects-heading"'), home.indexOf('id="package-heading"'));
    for (const topic of ["Subjects in the Free AAI Question Sets", "Professional Knowledge", "General Aptitude", "Financial Accounting", "Cost Accounting", "Corporate Accounting", "Financial Management", "Taxation", "Auditing", "Business Laws", "English Language", "Reasoning", "Quantitative Aptitude", "GK / GS", "Current Affairs"]) expect(section).toContain(topic);
    // D71 (owner, 2026-11-21): the homepage splits Available now / Planned; Corporate Accounting and the aptitude areas
    // sit under Planned, and every per-subject caveat moved verbatim to /courses/#coverage.
    const [available, planned] = section.split('class="subject-group subject-group-planned"');
    expect(available).toContain("<h3>Available now</h3>");
    expect(available).toContain("Professional Knowledge, selected topics:");
    expect(available).not.toMatch(/Corporate Accounting|English Language/);
    expect(planned).toContain("<h3>Planned</h3>");
    for (const later of ["Corporate Accounting", "General Aptitude", "Current Affairs"]) expect(planned).toContain(later);
    expect(section).toContain('href="/courses/#coverage">What each subject covers');
    expect(section).not.toMatch(/Every Subject Covered/);
    expect(section).not.toContain("etc.");
    const coverage = readFileSync(join(pub, "courses/index.html"), "utf8");
    const moved = coverage.slice(coverage.indexOf('id="coverage"'), coverage.indexOf("</section>", coverage.indexOf('id="coverage"')));
    for (const caveat of ["Planned — no question sets yet:", "Corporate Accounting — planned; no question sets yet",
      "are on the syllabus but have no question sets yet", "other tax coverage is not verified",
      "Taxation — Income Tax question sets; other tax coverage is not verified",
      "Financial Accounting — selected PDF topics, including bank reconciliation and final accounts"]) expect(moved, caveat).toContain(caveat);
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
    expect(html.match(/<footer[\s\S]*?<\/footer>/)?.[0]).not.toMatch(/\+91|facebook|instagram|twitter|linkedin/i); // nothing invented in the footer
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

  // D67-7: the owner-approved PIN Code section is an amendment applied by build_legal_pages.py; the PDF stays the original.
  it("the owner-approved PIN Code amendment appears verbatim on /privacy-policy/ with the new Last Updated date", () => {
    const amendment = fixture("Finance_PSU_Guide_Privacy_Policy.amendment-2026-11-14.md");
    const html = read("privacy-policy/index.html");
    const article = text(html.slice(html.indexOf("<article"), html.indexOf("</article>")));
    expect(html).toContain("<h3>Collection and Use of Postal PIN Code</h3>");
    expect(article).toContain(words(amendment.replace(/^### /m, "")));
    expect(article).toContain("Last Updated: 14 November 2026");
    expect(article).not.toContain("3 October 2026");
    const at = (s) => article.indexOf(s);   // placement: section 1, after Account Information, before Contact Information
    expect(at("Account Information") < at("Collection and Use of Postal PIN Code")).toBe(true);
    expect(at("Collection and Use of Postal PIN Code") < at("Contact Information")).toBe(true);
    expect(at("Collection and Use of Postal PIN Code") < at("2. ")).toBe(true);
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
describe("Model Question Sets pages (D42/D43): clean, image-free browsing", () => {
  const href = "/courses/aai-junior-executive/model-question-sets/";
  const aai = read("courses/aai-junior-executive/model-question-sets/index.html");
  const folders = read("model-question-sets/index.html");

  it("no promotional poster (or any image) on the folder or topic pages; the artwork stays on the homepage card only", () => {
    for (const [name, page] of [["folders", folders], ["aai", aai]]) {
      expect(page, name).not.toMatch(/<img\b|<picture\b|model-question-sets-\d+\.(webp|jpg)/);
    }
    expect(manifest["model-question-sets"].sha256).toBe("2b92d79af611ff2b47df6a12e349c5d6ca1b6f8936b623ba267a05b980d2f6d8");
    expect(home).toContain("/static/img/site/model-question-sets-960.jpg");
    expect(read("static/css/site.css")).not.toContain(".mqs-art");
  });

  it("AAI page: pages.js listing with a Home → Model Question Sets → AAI breadcrumb, not a top-nav item", () => {
    expect(aai).toContain('data-page="model-question-sets"');
    expect(aai).toContain('<div id="model-sets"');
    expect(aai).toContain('<script src="/static/js/pages.js"></script>');
    expect(aai).toMatch(/<a href="\/">Home<\/a><\/li>\s*<li class="breadcrumb-item"><a href="\/model-question-sets\/">Model Question Sets<\/a><\/li>\s*<li class="breadcrumb-item active" aria-current="page">AAI Junior Executive<\/li>/);
    for (const p of ["index.html", "courses/index.html", "library/index.html", "privacy-policy/index.html",
      "courses/aai-junior-executive/model-question-sets/index.html", "model-question-sets/index.html"]) {
      expect(read(p), p).not.toMatch(/Model Set Questions/);
      // the stamped site header (nav) only; <head> may name the page's own canonical URL (D47)
      const header = read(p).slice(read(p).indexOf("<!-- psu:header -->"), read(p).indexOf("<!-- /psu:header -->"));
      expect(header, p).not.toContain(href);   // D71: no page's header carries it; the homepage hero does
      expect(header, p).not.toContain('href="/model-question-sets/"');
    }
  });

  it("folder page: pages.js page with the folder container, Home breadcrumb, no nav entry of its own", () => {
    expect(folders).toContain('data-page="model-question-set-exams"');
    expect(folders).toContain('<div id="exam-folders"');
    expect(folders).toContain('<h1 id="page-title">Model Question Sets</h1>');
    expect(folders).toContain('<script src="/static/js/pages.js"></script>');
    expect(folders).toContain('<li class="breadcrumb-item active" aria-current="page">Model Question Sets</li>');
    expect(folders.slice(0, folders.indexOf("<!-- /psu:header -->"))).not.toMatch(/aria-current="page"/);
  });
});

// D43 (client 2026-10-15): homepage = hero, then "Everything You Need for PSU Finance Exams" with exactly four modules:
// 130+ Previous Papers, Study Material, Model Question Sets (the one available module), Mock Tests.
describe("homepage modules (D43)", () => {
  const modules = home.slice(home.indexOf('id="offer-heading"'), home.indexOf('id="why-heading"'));
  const titles = [...modules.matchAll(/<span class="promo-title">([^<]+)<\/span>/g)].map((m) => m[1]);
  const card = (name) => { const c = modules.slice(modules.indexOf(`data-module="${name}"`)); return c.slice(0, c.indexOf("</li>")); };

  it("keeps the hero banner and its calls to action", () => {
    expect(home).toContain('<section class="home-hero" aria-labelledby="hero-heading">');
    for (const a of ['href="/courses/aai-junior-executive/model-question-sets/">Try Free Model Question Sets', 'href="/courses/">Browse Courses', 'href="/accounts/login/">Log in']) expect(home).toContain(a);
    // D71 (owner, 2026-11-21): the free sets are the hero's only button; Browse Courses is a text link; no hero signup.
    const actions = home.slice(home.indexOf('class="d-flex flex-wrap align-items-center gap-3 home-actions"'), home.indexOf('class="home-hero-note'));
    expect(actions.match(/class="btn\b/g)).toHaveLength(1);
    expect(actions).toContain('<a class="btn btn-gold btn-lg" href="/courses/aai-junior-executive/model-question-sets/">');
    expect(actions).toContain('<a class="home-secondary" href="/courses/">Browse Courses');
    expect(actions).not.toContain("/accounts/signup/");
  });

  it("D71: the closing band has one gold signup button plus the WhatsApp link", () => {
    const cta = home.slice(home.indexOf('<section class="home-cta"'), home.indexOf("</section>", home.indexOf('<section class="home-cta"')));
    expect(cta.match(/<a\b/g)).toHaveLength(2);
    expect(cta).toContain('<a class="btn btn-gold btn-lg" href="/accounts/signup/">Create Your Free Account</a>');
    expect(cta).toContain('href="https://wa.me/919010397696"');
  });

  it("D51: the hero's words are real text in fixed editable places, in the approved banner's order", () => {
    const hero = home.slice(home.indexOf('<section class="home-hero"'), home.indexOf("</section>"));
    expect(hero.match(/<h1\b/g)).toHaveLength(1);
    expect(hero).toMatch(/<h1 id="hero-heading"[^>]*>.*Pass Your PSU Finance.*Exam Faster\..*<\/h1>/);
    const places = [...hero.matchAll(/data-hero-text="(\w+)">([^<]+)</g)].map((m) => [m[1], m[2]]);
    expect(places).toEqual([["line1", "Pass Your PSU Finance"], ["line2", "Exam Faster."], ["tag1", "Structured, topic-wise question sets"], ["tag2", "for exam-focused PSU finance"], ["tag3", "preparation, with WhatsApp help."], ["feature1", "Structured study resources"], ["feature2", "Topic-wise practice question sets"], ["feature3", "Exam-focused preparation"], ["feature4", "WhatsApp assistance"]]);
    expect(places.every(([, value]) => value.length <= 40)).toBe(true);
    expect(hero).not.toMatch(/\bstyle=|homepage-banner|<script/);
  });

  it("no Popular courses, homepage mock inventory, Practice modules or papers teaser", () => {
    for (const gone of ["home-courses", "home-mocks", "home-practice", "Popular courses", "Practice modules", "papers-heading", "papers-teaser"]) {
      expect(home, gone).not.toContain(gone);
    }
    expect(modules).not.toMatch(/data-mock-id|data-course-id|data-chapter-id/);
  });

  it("exactly four modules in the client's order, each with its supplied artwork", () => {
    expect(home.match(/Four Ways to Prepare for Finance PSU Exams/g)).toHaveLength(1);
    expect(titles).toEqual(["Model Question Sets", "Previous Papers", "Study Material", "Mock Tests"]);
    expect(modules.match(/<li class="promo-card">/g)).toHaveLength(4);
    // D71 (owner, 2026-11-21): Model Question Sets is the one feature; the three upcoming modules follow, in order,
    // in a "Coming next" row.
    const feature = modules.slice(modules.indexOf('class="promo-grid home-feature"'), modules.indexOf('class="home-next-heading"'));
    const row = modules.slice(modules.indexOf('class="promo-grid home-next"'));
    expect(feature.match(/data-module="([\w-]+)"/g)).toEqual(['data-module="model-question-sets"']);
    expect(modules).toContain('<h3 class="home-next-heading" id="next-heading">Coming next</h3>');
    expect([...row.matchAll(/data-module="([\w-]+)"/g)].map((m) => m[1])).toEqual(["previous-papers", "study-material", "mock-tests"]);
    expect(feature).toContain('<span class="promo-count" data-topic-count hidden></span>');   // filled from /api/catalog
    expect(home).not.toMatch(/reader-peek|data-reader-peek/);   // D73: the reader look beside the card is removed
    for (const [name, slug] of [["previous-papers", "previous-papers"], ["study-material", "study-bundle"],
      ["model-question-sets", "model-question-sets"], ["mock-tests", "mock-tests"]]) {
      expect(card(name), name).toContain(`src="/static/img/site/${slug}-960.jpg" width="1672" height="941"`);
    }
  });

  it("three Coming Soon cards without links; Model Question Sets is the one available, linked module", () => {
    for (const name of ["previous-papers", "study-material", "mock-tests"]) {
      expect(card(name), name).toContain('<span class="badge promo-badge promo-badge-soon">Coming Soon</span>');
      expect(card(name), name).not.toMatch(/<a\b|href=/);
    }
    expect(modules.match(/Coming Soon<\/span>/g)).toHaveLength(3);
    expect(modules).toContain('<a class="promo-link" href="/model-question-sets/" data-module="model-question-sets">');
    expect(modules.match(/<a\b/g)).toHaveLength(1);   // the only link among the four modules
    expect(card("model-question-sets")).toContain("Available");
    expect(pageExists("/model-question-sets/")).toBe(true);
  });
});

// D70 (restores D43): no student-facing page or script offers a Print or Download action (the admin area's CSV
// template and analytics export and the client's verbatim policy prose are not document readers; vendor PDF.js is never given a UI).
describe("no print or download controls anywhere students read (D70)", () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const files = walk(pub).filter((f) => /\.(html|js|mjs)$/.test(f) && !/[\\/](admin|vendor)[\\/]/.test(f))
    .map((f) => f.slice(pub.length + 1));
  it("covers the reader and every generated page", () => {
    expect(files.some((f) => /library[\\/]read[\\/]index\.html$/.test(f))).toBe(true);
    expect(files.length).toBeGreaterThan(25);
  });
  it.each(files)("%s", (rel) => {
    const src = readFileSync(join(pub, rel), "utf8");
    expect(src).not.toMatch(/window\.print|\.print\(\)|id="pdf-print"|\bdownload\s*=|\.download\s*=/);
    expect(src).not.toMatch(/<(button|a)\b[^>]*>\s*(Print|Download)\b/i);
  });
});

// Latest owner editorial brief supersedes Option B; availability remains evidence-based.
describe("six-section homepage revision", () => {
  it("keeps the six requested headings in order and one exact headline", () => {
    const headings = ['Pass Your PSU Finance', 'Four Ways to Prepare for Finance PSU Exams',
      'Study Topic by Topic.', 'Subjects in the Free AAI Question Sets',
      'What You Get in the Finance PSU Guide Package', 'Start Practicing With a Free Account Today'];
    const positions = headings.map(h => home.indexOf(h));
    expect(positions.every(p => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(home.match(/<h1\b/g)).toHaveLength(1);
    expect(home).not.toContain('Stop Guessing the Syllabus.');
  });
  it("uses the approved free/signup/course/support destinations and qualifies incomplete coverage", () => {
    for (const link of [
      'href="/courses/aai-junior-executive/model-question-sets/">Try Free Model Question Sets',
      'href="/courses/">Browse Courses', 'href="/courses/">View Available Courses',
      'href="/accounts/signup/">Create Your Free Account']) expect(home).toContain(link);
    expect(home).toContain('https://wa.me/919010397696');
    expect(home).toContain('Free model question sets for registered students. No payment required.');
    expect(home).toContain('No paid courses or prices are available yet.');
    expect(home).not.toContain('View Courses and Prices'); // no prices are configured
    expect(home).toContain('<p class="subject-lead">No question sets yet:</p>');   // D71: the full caveats are on /courses/#coverage
    expect(home).toContain('<figcaption>The phone number in this artwork is out of date. Message us through the WhatsApp link in the footer.</figcaption>');
    expect(home).toContain('Coming next: study material (notes, summaries and mind maps), previous papers and mock tests.');
    expect(home).toContain('they are not an interactive or scored test');
    expect(home).not.toMatch(/30 seconds|Track Your Score</);
    const soon = home.slice(home.indexOf('<h3 class="h6 mt-3 package-next-heading">Coming next</h3>'), home.indexOf('No paid courses'));
    for (const item of ['Study material: notes, summaries and mind maps', 'Previous papers', 'Mock tests']) expect(soon).toContain(item);
    // D71 naming (owner, 2026-11-21): one name for the free PDFs; "e-book", "chapter-wise" and the unoffered
    // "instant answer explanations" are retired from public pages.
    for (const page of ["index.html", "courses/index.html", "library/index.html"]) expect(read(page), page).not.toMatch(/e-?book|chapter-wise|instant answer/i);
    for (const js of ["static/js/learn.js", "static/js/pages.js"]) {
      const code = read(js).split("\n").filter((l) => !/^\s*\/\//.test(l));   // comments are not shown to anyone
      expect(code.filter((l) => /e-?book|chapter-wise/i.test(l)), js).toEqual([]);
    }
    expect(home).not.toMatch(/130\+|guaranteed|first-attempt|instant answers/);
    expect(home).not.toMatch(/<picture[^>]*\bhidden/);
    for (const slug of ["model-question-sets", "previous-papers", "study-bundle", "mock-tests"]) {
      expect(home).toContain(`/static/img/site/${slug}-960.jpg`);
    }
  });
});


describe("final checklist availability and metadata", () => {
  it("uses verified AAI-only footer copy on every rendered page", () => {
    const partial = readFileSync(new URL("../partials/footer.html", import.meta.url), "utf8");
    expect(partial).toContain("AAI Finance question-set PDFs for focused revision. Free for registered students.");
    expect(partial).not.toContain("timed mock tests");
  });
  it("shares the original full-aspect hero and has no score-tracking SEO promise", () => {
    expect(home).toContain('property="og:image" content="https://financepsuguide.com/static/img/site/hero-art-full-800.jpg"');
    expect(home).not.toMatch(/track your progress|score tracking|automatic scoring/i);
  });
  it("keeps password recovery reachable from the account panel", () => {
    expect(readFileSync(join(pub, "dashboard/index.html"), "utf8")).toContain('href="/accounts/password/reset/">Reset your password');
  });
});
