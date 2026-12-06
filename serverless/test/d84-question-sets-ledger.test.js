// D84: Model Question Sets lists drawn as an editorial ledger (CSS only; same DOM, data and links as D45/D79-4).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../public/static/css/site.css", import.meta.url), "utf8");
const d84 = css.slice(css.indexOf("/* D84:"));
const SCOPE = ":is(#model-sets, #exam-folders, #paper-folders)";   // D85: Previous Papers reuse the ledger

describe("D84 question-set ledger", () => {
  it("styles only the Model Question Sets and Previous Papers lists", () => {
    const rules = d84.slice(0, d84.indexOf("@media (max-width")).split("\n").filter((l) => /^[:#]/.test(l));
    expect(rules.length).toBeGreaterThan(10);
    for (const line of rules) expect(line.startsWith(SCOPE) || line.startsWith("#exam-folders ")).toBe(true);
  });

  it("is a single column with hairlines, no card box, and the index on the left", () => {
    expect(d84).toContain(`${SCOPE} .card-grid { grid-template-columns: minmax(0, 1fr); gap: 0;`);
    expect(d84).toMatch(/:is\(#model-sets, #exam-folders, #paper-folders\) \.card \{[^}]*border-bottom: 1px solid var\(--psu-border\);[^}]*box-shadow: none;/);
    expect(d84).toMatch(/\.card > \.card-num \{ grid-area: num; position: static;/);
  });

  it("keeps the whole row clickable, a 44px target, and a drawn decorative arrow screen readers skip", () => {
    expect(d84).toContain(".card-footer .btn::before { content: \"\"; position: absolute; inset: 0; }");
    expect(d84).toMatch(/\.card-footer \.btn \{[^}]*min-height: 2\.75rem;/);
    expect(d84).toMatch(/\.btn::after \{ content: ""; [^}]*mask: url\("\/static\/img\/arrow-right\.svg"\)/);   // drawn arrow, not a glyph; empty content so screen readers skip it
  });

  it("introduces no colour literals: theme tokens only, so light and dark both follow", () => {
    const block = d84.slice(0, d84.indexOf("\n/*", 10));
    expect(block).toContain("prefers-reduced-motion");   // the slice really holds the whole D84 block
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
