// RC2 release configuration (2026-10-07): production CMS storage binding and the hidden phone OTP UI.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/** Minimal reader for this file's shape: section header → raw lines until the next header. */
function sections(toml) {
  const out = {};
  let name = "";
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const h = line.match(/^\[\[?([^\]]+)\]\]?$/);
    if (h) { name = h[1]; (out[name] ??= []).push({}); continue; }
    const kv = line.match(/^([A-Za-z0-9_]+)\s*=\s*"(.*)"$/);
    if (kv) ((out[name] ??= [{}]).at(-1))[kv[1]] = kv[2];
  }
  return out;
}

describe("wrangler.toml environments", () => {
  const s = sections(read("wrangler.toml"));

  it("binds production CMS storage to the private production bucket with the prod prefix", () => {
    // D38-3: production analytics collection stays OFF until the client-approved privacy wording is live.
    // LIVE activation release (2026-11-28; security audit R1 gate): production accepts rzp_live_ keys only behind this flag.
    expect(s["vars"]).toEqual([{ ALLOWED_ORIGINS: "https://financepsuguide.com", CMS_R2_PREFIX: "prod", RAZORPAY_ALLOW_LIVE: "true", ANALYTICS_COLLECTION: "off" }]);
    expect(s["r2_buckets"]).toEqual([{ binding: "CMS_BUCKET", bucket_name: "finance-psu-content" }]);
  });

  it("keeps preview on the dev bucket and dev prefix, without live payments", () => {
    expect(s["env.preview.vars"]).toEqual([{ ALLOWED_ORIGINS: "", CMS_R2_PREFIX: "dev", ANALYTICS_COLLECTION: "on" }]);   // preview acceptance (dev DB)
    expect(s["env.preview.r2_buckets"]).toEqual([{ binding: "CMS_BUCKET", bucket_name: "finance-psu-content-dev" }]);
  });

  it("never binds the backup bucket, never configures SMS, never holds a secret", () => {
    const text = read("wrangler.toml").replace(/#.*$/gm, "");
    expect(text).not.toMatch(/finance-psu-backups/);
    expect(text).not.toMatch(/SMS_PROVIDER|MSG91/);
    expect(text).not.toMatch(/SECRET|DATABASE_URL|RAZORPAY_KEY|NEON_AUTH/);
  });
});

describe("phone OTP UI is hidden while SMS is unavailable (row 8a, option b)", () => {
  it("hides the login page's phone log-in", () => {
    expect(read("public/accounts/login/index.html")).toMatch(/<details class="phone-login mb-3" hidden>/);
  });
  it("hides the dashboard's phone linking form", () => {
    expect(read("public/dashboard/index.html")).toMatch(/<form id="phone-link-form" class="mb-3" novalidate hidden>/);
  });
});
