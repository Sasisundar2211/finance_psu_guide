import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";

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

  it("every animation and lift has a reduced-motion switch", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\[aria-busy="true"\], \.home-hero-content > \* \{ animation: none/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ \.card, \.card-grid \.card:hover, \.product-card:hover, \.btn/);
  });

  it("decorative waves are inert data images, so the CSP is unchanged", () => {
    const waves = css.match(/url\("data:image\/svg\+xml[^"]*"\)/g);
    expect(waves.length).toBe(3);
    for (const w of waves) expect(w).not.toMatch(/script|href|onload/i);
  });

  it("shows the banner logo in the header, and no statistics from the unused artwork", () => {
    const home = read("index.html");
    expect(home).toContain('class="brand-logo"');
    expect(home).not.toContain('class="brand-mark"');
    expect(home).not.toMatch(/5000\+|500\+/);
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

