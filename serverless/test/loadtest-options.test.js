// k6 harness (capacity-plan-5000.md): each virtual student keeps its cookie jar across iterations, so the
// Neon Auth session survives the claim (2026-09-30 open harness issue: 401s after the claim).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../loadtest/main.js", import.meta.url), "utf8");

describe("k6 options", () => {
  it("keep each VU's cookie jar across iterations (noCookiesReset)", () => {
    const options = src.slice(src.indexOf("export const options = {"), src.indexOf("};", src.indexOf("export const options = {")));
    expect(options).toMatch(/\bnoCookiesReset:\s*true\b/);
  });
});

describe("k6 client", () => {
  it("treats only 200/404 as expected for a PDF open (401/409/5xx still fail)", () => {
    const client = readFileSync(new URL("../loadtest/lib/client.js", import.meta.url), "utf8");
    const at = client.indexOf("export function openPdf");
    const fn = client.slice(at, client.indexOf("\n}", at));
    expect(fn).toMatch(/expectedStatuses\(200, 404\)/);
  });
});
