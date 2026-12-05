// D83: a new mock test made in Admin starts with unlimited attempts (blank), so "Practice again" works; the owner can
// still type a limit. The PDF importer already saves unlimited (D76-1).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("D83 new mock tests default to unlimited attempts", () => {
  const mocks = read("public/admin/ui/mocks.js");
  it("the new-test form leaves Attempts allowed blank (= unlimited); an existing test keeps its own limit", () => {
    expect(mocks).toContain("name: 'maxAttempts', type: 'number', value: m ? (m.maxAttempts ?? '') : '',");
    expect(mocks).not.toContain(": '1', attrs: { min: '1', max: '100'");
  });
  it("the PDF importer still saves unlimited attempts", () => {
    expect(read("public/admin/ui/pdf-import.js")).toContain("maxAttempts: null");
  });
});
