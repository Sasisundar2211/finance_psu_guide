// D47 technical SEO: one canonical host (https://financepsuguide.com), a sitemap of the public indexable pages only,
// canonical + unique description on exactly those pages, robots.txt pointing at the sitemap, and the brand favicon.
// The pages.dev noindex rules live in _headers (build-config.test.js).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";

const pub = fileURLToPath(new URL("../public", import.meta.url));
const read = (p) => readFileSync(join(pub, p), "utf8");
const ORIGIN = "https://financepsuguide.com";

// The public, indexable pages (D47-1). Everything else is private, per-user, a dynamic ?id= page or a utility page.
const INDEXABLE = ["/", "/courses/", "/model-question-sets/", "/previous-papers/", "/courses/aai-junior-executive/model-question-sets/",
  "/mock-tests/", "/library/", "/blog/", "/privacy-policy/", "/terms-and-conditions/", "/refund-policy/"];
const PRIVATE = /^\/(accounts|admin|dashboard|my)\//;

function pages(dir = pub) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return pages(p);
    return e.name.endsWith(".html") ? [p] : [];
  });
}
const pathOf = (file) => `/${relative(pub, file).split(sep).join("/")}`.replace(/index\.html$/, "");
const ALL = pages().map((f) => ({ path: pathOf(f), html: readFileSync(f, "utf8") }));
const head = (html) => html.slice(0, html.indexOf("</head>"));
const all = (html, re) => [...head(html).matchAll(re)].map((m) => m[1]);
const canonicals = (html) => all(html, /<link rel="canonical" href="([^"]*)">/g);
const descriptions = (html) => all(html, /<meta name="description" content="([^"]*)">/g);
const robotsMeta = (html) => all(html, /<meta name="robots" content="([^"]*)">/g);

describe("sitemap.xml (D47-1)", () => {
  // read inside each test so a missing file fails every test instead of crashing the whole file
  let xml, locs;
  beforeEach(() => {
    xml = read("sitemap.xml");
    locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  });

  it("is a well-formed sitemaps.org urlset: XML declaration, namespace, one <loc> per <url>", () => {
    expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\r?\n/);   // CRLF on a Windows checkout is valid XML
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml.trim().endsWith("</urlset>")).toBe(true);
    expect((xml.match(/<url>/g) || []).length).toBe(locs.length);
    expect((xml.match(/<\/url>/g) || []).length).toBe(locs.length);
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);   // no unescaped entities
  });

  it("lists exactly the indexable pages, each once, on the canonical host", () => {
    expect(locs).toEqual(INDEXABLE.map((p) => ORIGIN + p));
    expect(new Set(locs).size).toBe(locs.length);
  });

  it("never lists a private, authenticated, dynamic or non-existent page", () => {
    for (const loc of locs) {
      const path = loc.slice(ORIGIN.length);
      expect(loc.startsWith(`${ORIGIN}/`), loc).toBe(true);
      expect(path, loc).not.toMatch(PRIVATE);
      expect(path, loc).not.toMatch(/[?#]|\/(read|practice|attempt|detail|post)\//);
      expect(existsSync(join(pub, ...path.split("/").filter(Boolean), "index.html")), loc).toBe(true);
    }
  });
});

describe("canonical URLs and descriptions (D47-2, D47-3)", () => {
  it("every indexable page has exactly one canonical: its own path on https://financepsuguide.com", () => {
    for (const p of INDEXABLE) {
      const page = ALL.find((x) => x.path === p);
      expect(page, p).toBeDefined();
      expect(canonicals(page.html), p).toEqual([ORIGIN + p]);
    }
  });

  it("no other page declares a canonical (a wrong canonical is worse than none)", () => {
    for (const { path, html } of ALL.filter((x) => !INDEXABLE.includes(x.path))) {
      expect(canonicals(html), path).toEqual([]);
    }
  });

  it("every indexable page has exactly one description, 50–160 characters, unique across pages", () => {
    const seen = new Map();
    for (const p of INDEXABLE) {
      const d = descriptions(ALL.find((x) => x.path === p).html);
      expect(d.length, p).toBe(1);
      expect(d[0].length, p).toBeGreaterThanOrEqual(50);
      expect(d[0].length, p).toBeLessThanOrEqual(160);
      expect(seen.has(d[0]), `${p} repeats ${seen.get(d[0])}`).toBe(false);
      seen.set(d[0], p);
    }
  });

  it("indexable pages are not noindexed; admin and 404 keep their noindex", () => {
    for (const p of INDEXABLE) expect(robotsMeta(ALL.find((x) => x.path === p).html), p).toEqual([]);
    expect(robotsMeta(ALL.find((x) => x.path === "/admin/").html)).toEqual(["noindex,nofollow"]);
    expect(robotsMeta(ALL.find((x) => x.path === "/404.html").html)).toEqual(["noindex"]);
  });

  it("every indexable page keeps exactly one <title> and one <h1>", () => {
    for (const p of INDEXABLE) {
      const html = ALL.find((x) => x.path === p).html;
      expect((head(html).match(/<title>/g) || []).length, p).toBe(1);
      expect((html.match(/<h1[\s>]/g) || []).length, p).toBe(1);
    }
  });
});

describe("robots.txt (D47-1)", () => {
  it("only adds the sitemap location: no Disallow, no user-agent group (Cloudflare's managed block owns the rules)", () => {
    const txt = read("robots.txt");
    const directives = txt.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(directives).toEqual([`Sitemap: ${ORIGIN}/sitemap.xml`]);
  });
});

describe("favicon (D47-4)", () => {
  it("favicon.ico is a valid ICO with 16, 32 and 48 px PNG frames", () => {
    const b = readFileSync(join(pub, "favicon.ico"));
    expect([...b.subarray(0, 4)]).toEqual([0, 0, 1, 0]);   // reserved 0, type 1 = icon
    const count = b.readUInt16LE(4);
    const sizes = [];
    for (let i = 0; i < count; i++) {
      const e = 6 + 16 * i;
      const [size, off] = [b.readUInt32LE(e + 8), b.readUInt32LE(e + 12)];
      expect(off + size).toBeLessThanOrEqual(b.length);
      expect(b.subarray(off, off + 8).toString("latin1")).toBe("\x89PNG\r\n\x1a\n");
      sizes.push(b[e]);
    }
    expect(sizes).toEqual([16, 32, 48]);
  });

  it("favicon.svg is the site's brand mark (navy tile, gold FP) with no script or external reference", () => {
    const svg = read("favicon.svg");
    expect(svg).toContain('fill="#0b1f3a"');
    expect(svg).toContain('fill="#f2b01e"');
    expect(svg).toMatch(/>FP<\/text>/);
    expect(svg).not.toMatch(/<script|href=|url\((?!#)/i);
    const css = read("static/css/site.css");
    expect(css).toContain("--psu-navy: #0b1f3a;");
    expect(css).toContain("--psu-gold: #f2b01e;");
  });

  it("every page links both icons from its own origin", () => {
    for (const { path, html } of ALL) {
      expect(head(html), path).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
      expect(head(html), path).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
    }
  });
});
