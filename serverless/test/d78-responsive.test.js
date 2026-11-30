// D78: signed-in / multi-device alignment. The browser audit (tools/d78-release/signed_in_audit.mjs, recorded with the
// release) measures the real layout at 320–1920 px, signed out / student / owner; these lock the three CSS rules it found.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), "utf8");
const site = read("static/css/site.css");
const home = read("static/css/home-mobile.css");

describe("D78 header fits signed in at every desktop width", () => {
  it("the compact link sizing of 1200–1399 px also applies from 1400 px while signed in (the container stops at 76rem)", () => {
    expect(site).toContain(":where(body:not([data-page=\"admin\"])) .container { max-width: 76rem; }");
    const block = site.slice(site.indexOf("@media (min-width: 1400px) {\n    .site-nav:has("), site.indexOf("}\n}", site.indexOf("@media (min-width: 1400px) {\n    .site-nav:has(")));
    expect(block).toContain('.site-nav:has(.nav-item[data-auth="in"]:not([hidden])) .nav-link { padding-inline: .4rem !important; font-size: .925rem; }');
    expect(site).toContain("@media (min-width: 1200px) and (max-width: 1399.98px) { .site-nav .nav-link { padding-inline: .4rem !important; font-size: .925rem; }");
  });
  it("on 320–359 px phones the brand mark, gap and text shrink so the menu button stays on the brand's row", () => {
    const block = site.slice(site.indexOf("@media (max-width: 359.98px) {"));
    expect(block).toMatch(/\.brand-logo \{ width: 2\.1rem; \}/);
    expect(block).toMatch(/\.brand-text \{ font-size: \.95rem; \}/);
  });
});

describe("D78 homepage hero words start on the brand's line", () => {
  it("the hero's two middle columns add up to the header container's content width (76rem less 2 × 1.5rem gutters)", () => {
    const cols = /grid-template-columns: minmax\(24px, 1fr\) minmax\(0, ([\d.]+)rem\) minmax\(0, ([\d.]+)rem\) minmax\(24px, 1fr\);/.exec(home);
    expect(cols).not.toBeNull();
    expect(Number(cols[1]) + Number(cols[2])).toBe(76 - 2 * 1.5);
    expect(site).toContain(":where(body:not([data-page=\"admin\"])) .container { --bs-gutter-x: 3rem; }");
  });
  it("index.html loads home-mobile.css with its current content hash (so browsers fetch the new layout)", () => {
    const v = createHash("sha256").update(home).digest("hex").slice(0, 12);
    expect(read("index.html")).toContain(`/static/css/home-mobile.css?v=${v}`);
  });
});
