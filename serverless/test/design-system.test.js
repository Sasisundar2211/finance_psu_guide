import { describe, it, expect } from "vitest";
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

  it("every animation and every hover lift in the stylesheet has a reduced-motion switch", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const off = [...plain.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]).join(" ");
    const rules = [...plain.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const moving = rules.filter(([, sel, body]) => /(^|[\s;])animation:\s*(?!none)\S/.test(body) || (/:hover/.test(sel) && /transform:\s*(?!none)\S/.test(body)))
      .flatMap(([, sel]) => sel.split(",")).map((s) => s.replace(/^.*\}/, "").trim()).filter(Boolean);
    expect(moving.length).toBeGreaterThan(3);
    for (const sel of moving) expect(off, `${sel} has no reduced-motion rule`).toContain(sel);
  });

  it("decorative waves are inert data images that the unchanged CSP already allows", () => {
    const waves = css.match(/url\("data:image\/svg\+xml[^"]*"\)/g);
    expect(waves.length).toBe(3);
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
  it("image sizes match the 1200 px two-column layout, in the preload and the source alike", () => {
    const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
    expect(html.match(/(?:image)?sizes="\(min-width: 1200px\) 47vw, 100vw"/g)).toHaveLength(2);
    expect(html).not.toMatch(/\b100\+|\b500\+|\b5000\+/);
  });
});

