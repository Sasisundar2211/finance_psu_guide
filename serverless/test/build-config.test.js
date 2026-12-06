// scripts/build-config.mjs → public/_headers: long-lived caching ONLY for the version-pinned
// PDF.js folder (finding P1), never for pages, own JS/CSS or anything authenticated, and the
// CSP keeps WebAssembly blocked (no 'wasm-unsafe-eval' / 'unsafe-eval' without approval).
// The script runs in a temporary copy so the real public/ config is never overwritten.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(root, p), "utf8");
let headers;

/** _headers → [{ path, lines[] }] */
function rules(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) out.push({ path: line.trim(), lines: [] });
    else out[out.length - 1].lines.push(line.trim());
  }
  return out;
}

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "psu-build-config-"));
  mkdirSync(join(dir, "scripts"));
  mkdirSync(join(dir, "public/static/js"), { recursive: true });
  cpSync(join(root, "scripts/build-config.mjs"), join(dir, "scripts/build-config.mjs"));
  execFileSync(process.execPath, [join(dir, "scripts/build-config.mjs")], {
    env: { ...process.env, PUBLIC_NEON_DATA_API_URL: "https://ep-x.apirest.c-4.ap-southeast-1.aws.neon.tech/neondb/rest/v1" },
  });
  headers = readFileSync(join(dir, "public/_headers"), "utf8");
});

describe("_headers caching (P1)", () => {
  it("caches the version-pinned PDF.js folder for a year, immutable", () => {
    const vendor = rules(headers).find((r) => r.path === "/static/vendor/pdfjs-6.3.289/*");
    expect(vendor?.lines).toContain("Cache-Control: public, max-age=31536000, immutable");
  });

  it("the cached folder is exactly the one the reader loads (a version bump needs a new path)", () => {
    expect(read("public/static/js/reader.js")).toContain('const VENDOR = "/static/vendor/pdfjs-6.3.289/";');
    expect(read("public/library/read/index.html")).toContain('src="/static/vendor/pdfjs-6.3.289/pdf.min.mjs"');
  });

  it("no other rule allows shared or long-lived caching", () => {
    for (const r of rules(headers)) {
      if (["/static/vendor/pdfjs-6.3.289/*", "/static/vendor/bootstrap-5.3.3/*"].includes(r.path)) continue;
      // D53-3: the four public static folders, exact paths and exact values; design-system.test.js pins them. Everything else stays strict.
      if (["/static/fonts/*", "/static/img/*", "/static/css/*", "/static/js/*"].includes(r.path)) continue;
      for (const l of r.lines.filter((x) => /^cache-control:/i.test(x))) {
        expect(l, r.path).not.toMatch(/public|immutable|max-age=[1-9]/i);
      }
    }
  });

  it("never names /api/* or the reader page (private PDFs and authenticated JSON stay no-store in code)", () => {
    const paths = rules(headers).map((r) => r.path);
    expect(paths.some((p) => p.startsWith("/api"))).toBe(false);
    expect(paths.some((p) => p.startsWith("/library"))).toBe(false);
    // Pages Functions set their own headers; the PDF and JSON responses are private, no-store.
    expect(read("lib/cms/service.mjs")).toMatch(/private, no-store/);
    expect(read("lib/cms/http.mjs")).toMatch(/'Cache-Control': 'private, no-store, max-age=0'/);
  });
});

describe("CSP (S6: WebAssembly stays blocked)", () => {
  it("Razorpay Checkout is allowed only on the three checkout pages (D86 adds /buy/), and only its script + frames (P3)", () => {
    const site = rules(headers).find((x) => x.path === "/*").lines.find((l) => l.startsWith("Content-Security-Policy: "))
      .replace(/^Content-Security-Policy: /, "");
    expect(site).not.toMatch(/razorpay|frame-src/);
    const r = rules(headers);
    for (const path of ["/courses/detail/*", "/mock-tests/detail/*", "/buy/*"]) {
      const rule = r.find((x) => x.path === path);
      expect(rule.lines[0]).toBe("! Content-Security-Policy");
      const csp = rule.lines[1].replace(/^Content-Security-Policy: /, "");
      expect(csp).toBe(site.replace("script-src 'self'", "script-src 'self' https://checkout.razorpay.com")
        .replace("; frame-ancestors", "; frame-src https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors"));
    }
    expect(r.filter((x) => x.lines.some((l) => /razorpay/.test(l))).map((x) => x.path).sort()).toEqual(["/buy/*", "/courses/detail/*", "/mock-tests/detail/*"]);
  });

  it("script-src has no 'unsafe-eval' or 'wasm-unsafe-eval'", () => {
    const csp = headers.match(/Content-Security-Policy: (.*)/)[1];
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toContain("jsdelivr");
    expect(csp).not.toMatch(/unsafe-eval/);
  });
});

describe("indexing (D47-5: only https://financepsuguide.com is indexable)", () => {
  // Cloudflare Pages: a host placeholder matches one DNS label (the period is its delimiter).
  const hostMatches = (pattern, host) =>
    new RegExp(`^${pattern.replace(/^https:\/\//, "").replace(/\/\*$/, "").replace(/\./g, "\\.").replace(/:[a-z]+/g, "[^.]+")}$`).test(host);
  const noindexRules = () => rules(headers).filter((r) => r.lines.some((l) => /^X-Robots-Tag: noindex/i.test(l)));

  it("noindex for the production pages.dev alias, branch aliases (cms-dev) and per-deployment hosts", () => {
    const hosts = noindexRules().filter((r) => r.path.startsWith("https://")).map((r) => r.path);
    expect(hosts).toEqual(["https://:project.pages.dev/*", "https://:version.:project.pages.dev/*"]);
    for (const h of ["finance-psu-guide.pages.dev", "cms-dev.finance-psu-guide.pages.dev", "137d252e.finance-psu-guide.pages.dev"]) {
      expect(hosts.some((p) => hostMatches(p, h)), h).toBe(true);
    }
  });

  it("no noindex rule can match the custom domain or its www host", () => {
    for (const r of noindexRules()) {
      for (const h of ["financepsuguide.com", "www.financepsuguide.com"]) {
        expect(r.path.startsWith("https://") ? hostMatches(r.path, h) : false, `${r.path} vs ${h}`).toBe(false);
      }
      if (!r.path.startsWith("https://")) expect(r.path).toBe("/admin/*");   // the only path-wide noindex
    }
  });
});
