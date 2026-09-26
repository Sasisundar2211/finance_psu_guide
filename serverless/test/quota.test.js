// Guards the measured Workers-quota cost of each auth journey (serverless/QUOTA.md).
// A regression here means more requests against the shared 100,000/day Free quota.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("Workers quota per journey (real client + real handlers)", () => {
  const out = join(mkdtempSync(join(tmpdir(), "psu-quota-")), "q.json");
  execFileSync(process.execPath, ["scripts/measure-quota.mjs", "--json", out], { cwd: root });
  const byJourney = Object.fromEntries(JSON.parse(readFileSync(out, "utf8")).results.map((r) => [r.journey, r]));
  const cost = (j) => byJourney[j].workerRequests;

  it("login costs exactly the proxy call plus the claim", () => {
    expect(cost("log in (email + password, incl. session claim)")).toBe(2);
    expect(cost("Google sign-in: complete (incl. session claim)")).toBe(2);
  });

  it("protected page views cost no Worker request while the JWT is valid", () => {
    expect(cost("protected page view #1 after login")).toBe(0);
    expect(cost("protected page views #2-#10 (same tab, JWT valid)")).toBe(0);
    expect(byJourney["protected page views #2-#10 (same tab, JWT valid)"].dataApiRequests).toBe(9);
  });

  it("a new tab or an expired JWT costs exactly one token request", () => {
    expect(cost("protected page view in a NEW tab")).toBe(1);
    expect(cost("protected page view after JWT expiry")).toBe(1);
  });

  it("no single invocation approaches the 50-subrequest limit", () => {
    for (const r of Object.values(byJourney)) {
      expect(r.upstreamSubrequests).toBeLessThanOrEqual(r.workerRequests * 3);
    }
  });
});
