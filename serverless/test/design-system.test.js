import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { listPages } from "../scripts/build-pages.mjs";

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), "utf8");
const css = read("static/css/site.css");

// D52: the premium layer stays self-hosted, on brand and honest.
describe("premium visual system (D52)", () => {
  it("self-hosts Poppins, small, with its licence and no font CDN", () => {
    for (const w of [600, 700]) {
      const f = new URL(`../public/static/fonts/poppins-latin-${w}-normal.woff2`, import.meta.url);
      expect(existsSync(f)).toBe(true);
      expect(statSync(f).size).toBeLessThan(12000);
      expect(css).toContain(`/static/fonts/poppins-latin-${w}-normal.woff2`);
    }
    expect(read("static/fonts/OFL-Poppins.txt")).toContain("SIL Open Font License");
    expect(css).not.toMatch(/fonts\.(googleapis|gstatic)/);
    expect(read("index.html")).not.toMatch(/fonts\.(googleapis|gstatic)/);
  });

  it("keeps the approved navy and gold tokens", () => {
    expect(css).toContain("--psu-navy: #0b1f3a");
    expect(css).toContain("--psu-gold: #f2b01e");
  });

  it("every animation and every hover lift has a reduced-motion rule that switches that property off", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
    const reduce = /@media \(prefers-reduced-motion: reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g;
    const parse = (text) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sels: sel.split(",").map((x) => x.trim()).filter(Boolean), body }));
    const off = [...plain.matchAll(reduce)].flatMap((m) => parse(m[1]));
    const rules = parse(plain.replace(reduce, "").replace(/@media[^{]*\{/g, ""));
    const switched = (prop) => new Set(off.filter((r) => new RegExp(`(^|[\\s;])${prop}:\\s*none`).test(r.body)).flatMap((r) => r.sels));
    const animated = rules.filter((r) => /(^|[\s;])animation(-name)?:\s*(?!none)\S/.test(r.body)).flatMap((r) => r.sels);
    const lifted = rules.filter((r) => /(^|[\s;])(transform|translate|scale|rotate):\s*(?!none)\S/.test(r.body)).flatMap((r) => r.sels.filter((x) => x.includes(":hover")));
    expect(animated.length).toBeGreaterThan(1);
    expect(lifted.length).toBeGreaterThan(1);
    for (const sel of animated) expect(switched("animation").has(sel), `${sel} keeps animating under reduced motion`).toBe(true);
    for (const sel of lifted) expect(switched("transform").has(sel), `${sel} keeps lifting under reduced motion`).toBe(true);
  });

  it("decorative waves are inert data images that the unchanged CSP already allows", () => {
    const waves = css.match(/url\("data:image\/svg\+xml[^"]*"\)/g);
    expect(waves.length).toBe(5); // three, plus the dark versions of two (D53)
    for (const w of waves) expect(w).not.toMatch(/script|href|onload/i);
    const policy = readFileSync(new URL("../scripts/build-config.mjs", import.meta.url), "utf8");
    expect(policy).toContain("img-src 'self' data:");
    expect(policy).toContain("default-src 'self'");   // self-hosted fonts fall under default-src
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|font-src/);
  });

  it("shows the banner logo in the header, and no statistics from the unused artwork", () => {
    const home = read("index.html");
    expect(home).toContain('class="brand-logo"');
    expect(home).not.toContain('class="brand-mark"');
  });

  it("no public page states a statistic from the unused artwork", () => {
    for (const file of listPages()) expect(readFileSync(file, "utf8").replace(/<script[\s\S]*?<\/script>/g, ""), file).not.toMatch(/\b(100|500|5000)\+/);
  });

  it("the plan table's action column has a name", () => {
    expect(read("static/js/learn.js")).toContain('el("span", "visually-hidden", "Action")');
  });
});

describe("hero geometry rules (D51 review: clipped at 1920 px and wider)", () => {
  const stage = /\.home-hero-stage \{ display: flex;[^}]*\}/.exec(css);
  it("the desktop stage grows with its content instead of clipping it", () => {
    expect(stage[0]).toContain("min-height: min(37.5vw, 45rem)");
    expect(stage[0]).not.toMatch(/[^-]height:/);
  });
  it("owner text can never widen the page", () => {
    expect(css).toMatch(/\[data-hero-text\] \{ overflow-wrap: break-word; min-width: 0; max-width: 100%; \}/);
  });
  it("full original banner sizes match its uncropped full-bleed width (D72), preload and source alike", () => {
    const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
    const preload = html.match(/<link rel="preload" as="image"[^>]*imagesizes="([^"]+)"/)[1];
    const source = html.match(/<source type="image\/webp" srcset="[^"]*hero-art-[^"]*" sizes="([^"]+)"/)[1];
    expect(preload).toBe("100vw");
    expect(source).toBe(preload);
    expect(html).toContain('width="2048" height="768"');
    expect(html).not.toMatch(/\b100\+|\b500\+|\b5000\+/);
  });
  it("D72: the unified hero keeps the banner whole and puts its navy scrim on the hero, never on the image", () => {
    const home = readFileSync(new URL("../public/static/css/home-mobile.css", import.meta.url), "utf8");
    const d72 = home.slice(home.indexOf("/* D72"));
    expect(d72).toMatch(/\.home-hero::after \{[^}]*grid-area: 1 \/ 1 \/ -1 \/ -1;[^}]*linear-gradient\(90deg, #0b1f3a 0%/);
    expect(d72).toMatch(/\.home-hero-art \{ grid-area: 1 \/ 1 \/ -1 \/ -1;[^}]*width: 100%;/);
    expect(home).toContain("aspect-ratio: 2048 / 768; object-fit: contain;");
    expect(home).not.toMatch(/home-hero-img[^{]*\{[^}]*(object-fit: cover|clip-path|mask-image: linear|filter: brightness)/);
  });
});

describe("D53 dark mode, components and caching", () => {
  const css = readFileSync(new URL("../public/static/css/site.css", import.meta.url), "utf8");
  const ux = readFileSync(new URL("../public/static/js/ux.js", import.meta.url), "utf8");
  const build = readFileSync(new URL("../scripts/build-config.mjs", import.meta.url), "utf8");
  it("offers dark mode, approved by the client (D53-1)", () => {
    expect(ux).toMatch(/const DARK_MODE_ENABLED = true;/);
  });
  it("serves Bootstrap from this site, matching the published integrity hashes (D53-7)", () => {
    for (const [file, hash] of [["bootstrap.min.css", "QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH"], ["bootstrap.bundle.min.js", "YvpcrYf0tY3lHB60NNkmXc5s9fDVZLESaAA55NDzOxhy9GkcIdslK1eN7N6jIeHz"]]) {
      const bytes = readFileSync(new URL(`../public/static/vendor/bootstrap-5.3.3/${file}`, import.meta.url));
      expect(createHash("sha384").update(bytes).digest("base64")).toBe(hash);
    }
    for (const path of listPages()) expect(readFileSync(path, "utf8"), path).not.toContain("cdn.jsdelivr.net");
  });
  it("does not invert Bootstrap's already light dark-mode menu icon", () => {
    expect(css).not.toMatch(/\.navbar-toggler-icon\s*\{[^}]*invert/);
  });
  it("gives the hero, its logo and its waves their own dark colours", () => {
    for (const rule of [/\[data-bs-theme="dark"\] \.home-hero \{[^}]*--hero-navy: #eaf0f9/, /\[data-bs-theme="dark"\] \.brand-logo-navy \{/, /\[data-bs-theme="dark"\] \.home-hero-wave-light \{/]) expect(css).toMatch(rule);
  });
  it("draws the PDF page on white in either theme, and dark mode never overrides it", () => {
    expect(css).toMatch(/#pdf-canvas \{[^}]*background: #fff/);
    expect(css).not.toMatch(/\[data-bs-theme="dark"\][^{]*#pdf-canvas/);
  });
  it("danger text and outline danger buttons reach AA on the dark ground (hosted run: 4.06:1)", () => {
    expect(css).toMatch(/\[data-bs-theme="dark"\] \.text-danger \{ color: #f28b95 !important; \}/);
    expect(css).toMatch(/\[data-bs-theme="dark"\] \.text-success \{ color: #75d9a7 !important; \}/);
    expect(css).toMatch(/\[data-bs-theme="dark"\] \.btn-outline-danger \{ --bs-btn-color: #f28b95/);
  });
  it("the consent banner follows dark mode", () => {
    expect(css).toMatch(/\[data-bs-theme="dark"\] \.analytics-banner\.bg-white \{ background: #16233a !important; \}/);
  });
  it("sets the theme in <head> on every page, so no light flash before the body", () => {
    for (const path of listPages()) {
      const html = readFileSync(path, "utf8");
      const script = html.indexOf('<script src="/static/js/ux.js"></script>');
      expect(script, path).toBeGreaterThan(0);
      expect(script, path).toBeLessThan(html.indexOf("</head>"));
      expect(html.indexOf('<script src="/static/js/ux.js"></script>', script + 1), path).toBe(-1);
    }
  });
  it("caches only static folders: never pages, /api or PDFs, and nothing with a stable name is immutable", () => {
    const rules = [...build.matchAll(/^(\/\S*)\n {2}Cache-Control: (public[^\n]*)$/gm)].map((m) => [m[1], m[2]]);
    expect(rules.map(([path]) => path).sort()).toEqual(["/static/css/*", "/static/fonts/*", "/static/img/*", "/static/js/*", "/static/vendor/bootstrap-5.3.3/*", "/static/vendor/pdfjs-6.3.289/*"]);
    for (const [path, value] of rules) if (!path.includes("vendor")) expect(value).not.toMatch(/immutable/);
    expect(rules.find(([path]) => path === "/static/js/*")[1]).toBe("public, max-age=300");
  });
});

describe("D71 page grid", () => {
  it("leaves the owner admin's container alone (its tab bar is offset by the gutter)", () => {
    // D74-5: the owner page's shared header/bar/footer take its workspace box; that rule sets no gutter and no <main> box.
    const shell = 'body[data-page="admin"] :is(.site-nav, .announce-strip, .site-footer) > .container {';
    const rules = read("static/css/site.css").match(/^.*\.container \{ (?:--bs-gutter-x|max-width)[^}]*\}/gm).filter((r) => !r.startsWith(shell));
    expect(read("static/css/site.css").match(/^body\[data-page="admin"\] :is\(\.site-nav[^\n]*$/m)[0]).not.toContain("--bs-gutter-x");
    expect(rules).toHaveLength(2);
    for (const r of rules) expect(r).toContain(':where(body:not([data-page="admin"])) .container');
  });
});
