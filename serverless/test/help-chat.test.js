// D40 Finance PSU Help chat: the third-party widget runs ONLY on the separate help site; this site frames that origin.
// build-config.mjs → config.js helpOrigin + CSP frame-src (only when PUBLIC_HELP_ORIGIN is set); help-site/_headers is
// the help origin's own strict policy. Runs build-config in a temporary copy so public/ is never overwritten.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(root, p), "utf8");
const DATA = "https://ep-x.apirest.c-4.ap-southeast-1.aws.neon.tech/neondb/rest/v1";
const HELP = "https://help.financepsuguide.com";

function build(env) {
  const dir = mkdtempSync(join(tmpdir(), "psu-help-config-"));
  mkdirSync(join(dir, "scripts"));
  mkdirSync(join(dir, "public/static/js"), { recursive: true });
  cpSync(join(root, "scripts/build-config.mjs"), join(dir, "scripts/build-config.mjs"));
  const r = spawnSync(process.execPath, [join(dir, "scripts/build-config.mjs")], {
    env: { ...process.env, PUBLIC_NEON_DATA_API_URL: DATA, PUBLIC_HELP_ORIGIN: "", ...env }, encoding: "utf8",
  });
  if (r.status !== 0) return { status: r.status };
  const headers = readFileSync(join(dir, "public/_headers"), "utf8");
  const config = readFileSync(join(dir, "public/static/js/config.js"), "utf8");
  const csp = (path) => {
    const lines = headers.split("\n");
    const i = lines.findIndex((l) => l.trim() === path);
    return lines.slice(i + 1).find((l) => l.trim().startsWith("Content-Security-Policy: ")).trim()
      .replace(/^Content-Security-Policy: /, "");
  };
  return { status: 0, headers, config, csp };
}

describe("main site (D40): frames the help origin only, never loads the vendor", () => {
  it("unset (production until D40 is approved): no helpOrigin, no frame-src on the site policy", () => {
    const b = build({});
    expect(b.config).toContain('"helpOrigin":""');
    expect(b.csp("/*")).not.toMatch(/frame-src/);
    expect(b.headers).not.toMatch(/thunderbolt/i);
  });

  it("set: config names it and every page may frame exactly that origin", () => {
    const b = build({ PUBLIC_HELP_ORIGIN: HELP });
    expect(b.config).toContain(`"helpOrigin":"${HELP}"`);
    expect(b.csp("/*")).toContain(`frame-src ${HELP};`);
    for (const p of ["/courses/detail/*", "/mock-tests/detail/*"]) {
      expect(b.csp(p)).toContain(`frame-src https://api.razorpay.com https://checkout.razorpay.com ${HELP};`);
    }
    expect(b.headers).not.toMatch(/thunderbolt|unsafe-inline|unsafe-eval|\* |https: /i);
    expect(b.csp("/*")).toContain("script-src 'self' https://cdn.jsdelivr.net;");   // script policy unchanged
  });

  it("refuses anything but a separate bare https origin", () => {
    for (const bad of ["http://help.example.com", "https://help.example.com/", "https://www.thunderbolt.com",
      "https://financepsuguide.com", "https://www.financepsuguide.com", "https://cms-dev.finance-psu-guide.pages.dev",
      "https://*.example.com", "javascript:alert(1)"]) {
      expect(build({ PUBLIC_HELP_ORIGIN: bad }).status, bad).not.toBe(0);
    }
  });

  it("the launcher is first-party, lazy, cross-origin, sandboxed and sends no referrer", () => {
    const js = read("public/static/js/help.js");
    expect(js).not.toMatch(/thunderbolt|localStorage|sessionStorage|document\.cookie|postMessage/i);
    expect(js).toContain('frame.referrerPolicy = "no-referrer"');
    expect(js).toContain('"allow-scripts allow-same-origin allow-forms allow-popups"');
    expect(js).toMatch(/\/\^\\\/\(admin\|mock-tests\\\/attempt\)\\\/\//);
    expect(read("partials/footer.html")).toContain('<script src="/static/js/help.js" defer></script>');
  });
});

describe("help site (separate origin): the only place the widget runs", () => {
  const h = read("help-site/_headers");
  const csp = h.split("\n").find((l) => l.trim().startsWith("Content-Security-Policy: ")).trim()
    .replace(/^Content-Security-Policy: /, "");
  const dir = Object.fromEntries(csp.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1).join(" ")]));

  it("allows only the widget's exact origins", () => {
    expect(dir["default-src"]).toBe("'none'");
    expect(dir["script-src"]).toBe("'self' https://www.thunderbolt.com");
    expect(dir["frame-src"]).toBe("https://www.thunderbolt.com");
    expect(dir["connect-src"]).toBe("https://api.thunderbolt.com");
    // exactly one hash: the loader's own <style> for its phone/tablet chat bar (measured live); never unsafe-inline
    expect(dir["style-src"]).toBe("'self' 'sha256-i0tAZizBpv4l7ZCkExP17EBUVsEXrWsBgcM11up+JwA='");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-hashes|nonce-/);
    expect(csp).not.toMatch(/unsafe-eval|\*|https: |data:/);
  });

  it("can be framed only by the Finance PSU Guide site origins and sends no referrer", () => {
    expect(dir["frame-ancestors"]).toBe("https://financepsuguide.com https://cms-dev.finance-psu-guide.pages.dev");
    expect(h).toContain("Referrer-Policy: no-referrer");
  });

  it("the page loads the widget with our own launcher off and passes it no data", () => {
    const html = read("help-site/index.html");
    expect(html).toContain('<script defer src="https://www.thunderbolt.com/gateway/api/v1/thunderbolt-ui/embed.js" data-host-launcher="true"></script>');
    expect(read("help-site/open.js")).not.toMatch(/localStorage|sessionStorage|cookie|location|fetch/);
  });
});

it("the help site is static only: no functions, a real 404, deployed from inside its own folder", () => {
  const files = execFileSync("git", ["ls-files", "help-site"], { cwd: root, encoding: "utf8" }).trim().split(/\r?\n/).sort();
  expect(files).toEqual(["help-site/404.html", "help-site/_headers", "help-site/deploy.sh", "help-site/help.css",
    "help-site/index.html", "help-site/open.js"]);
  expect(read("help-site/deploy.sh")).toMatch(/cd "\$\(dirname "\$0"\)"[\s\S]*refusing: help-site must contain no functions/);
});

it("the site build stays independent of the help site (help-site/ is not in the Pages output)", () => {
  expect(execFileSync("git", ["ls-files", "public/help-site"], { cwd: root, encoding: "utf8" })).toBe("");
});
