// REQ-WEB-02: Support/Chat opens the client's WhatsApp support link in a new tab. Client-confirmed
// destination 2026-10-06: +91 9010397696 → https://wa.me/919010397696. One nav serves desktop and mobile
// (Bootstrap collapse), so the link must sit inside #main-nav on every built page, and in the footer.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const pub = join(root, "public");
const SUPPORT = "https://wa.me/919010397696";
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const pages = walk(pub).filter((p) => p.endsWith(".html"));
const siteFiles = walk(root).filter((p) => !/node_modules|(^|[\\/])\.|loadtest|(^|[\\/])test[\\/]/.test(relative(root, p))
  && /\.(html|js|mjs|css|json|toml)$/.test(p));
const anchors = (html) => [...html.matchAll(/<a\b[^>]*href="(https:\/\/wa\.me\/[^"]*)"[^>]*>/g)].map((m) => m[0]);

describe("REQ-WEB-02 WhatsApp support", () => {
  const withNav = pages.filter((p) => readFileSync(p, "utf8").includes('id="main-nav"'));

  it("every page with the site nav has Support inside #main-nav (desktop + collapsed mobile) and in the footer", () => {
    expect(withNav.length).toBeGreaterThan(10);
    for (const p of withNav) {
      const html = readFileSync(p, "utf8");
      const nav = html.slice(html.indexOf('id="main-nav"'), html.indexOf("</nav>", html.indexOf('id="main-nav"')));
      const foot = html.slice(html.indexOf("<footer"));
      expect(anchors(nav).length, relative(pub, p)).toBe(1);
      expect(anchors(foot).length, relative(pub, p)).toBe(1);
    }
  });

  it("each link is the exact client destination, opens a new tab, and does not leak the opener", () => {
    for (const p of withNav) {
      for (const a of anchors(readFileSync(p, "utf8"))) {
        expect(a).toContain(`href="${SUPPORT}"`);
        expect(a).toMatch(/\btarget="_blank"/);
        expect(a).toMatch(/\brel="noopener noreferrer"/);
      }
    }
  });

  it("no other WhatsApp destination or the superseded artwork number appears in site code", () => {
    for (const f of siteFiles) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/wa\.me\/(\d+)|api\.whatsapp\.com\/send\?phone=(\d+)|chat\.whatsapp\.com\/\w+/g)) {
        expect(m[0], relative(root, f)).toBe("wa.me/919010397696");
      }
      expect(s.includes("7997831371"), relative(root, f)).toBe(false);
    }
  });
});
