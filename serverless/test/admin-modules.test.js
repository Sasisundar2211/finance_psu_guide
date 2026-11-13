// Owner page modules: every ui/*.js links (all imports resolve to real exports) and only
// admin/model.js talks to the server (no fetch/XMLHttpRequest in DOM code).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = new URL("../public/admin/ui/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
const TABS = ["courses", "resources", "papers", "practice", "mocks", "blog", "announcements", "homepage", "students", "analytics"];

describe("owner page modules", () => {
  it.each(files)("%s imports resolve (module links)", async (f) => {
    await expect(import(new URL(f, dir).href)).resolves.toBeTruthy();
  });

  it.each(files.filter((f) => TABS.includes(f.replace(".js", ""))))("tab %s exports render()", async (f) => {
    expect(typeof (await import(new URL(f, dir).href)).render).toBe("function");
  });

  it.each([...files.map((f) => `ui/${f}`), "app.js"])("%s never calls the network directly", (f) => {
    const src = readFileSync(new URL(`../public/admin/${f}`, import.meta.url), "utf8");
    expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon/);
    expect(src).not.toMatch(/\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/);
  });
});

// D57 follow-up: "Reveal number" in the directory. The list only ever holds the database-masked number; the full one
// comes solely from the owner-only, audited student record (cms_student_detail via /details, no-store).
describe("owner directory: reveal and copy a student's number", () => {
  const src = readFileSync(new URL("../public/admin/ui/students.js", import.meta.url), "utf8");
  const reveal = src.slice(src.indexOf("function phoneReveal("), src.indexOf("// Read-only student record"));

  it("reveal fetches the audited student record, nothing else", () => {
    expect(reveal).toContain("ctx.api.studentDetail(s.id)");
    expect(reveal.match(/ctx\.api\.\w+/g)).toEqual(["ctx.api.studentDetail"]);
    expect(src).toContain("studentDetail");
  });

  // key is 'phone' (auth schema, D57) or 'mobile' (D63 profile answer); both are masked in the list.
  it("the row shows the masked list value until the reveal succeeds", () => {
    expect(reveal).toContain("node('span', 'font-monospace', s[key])");
    expect(reveal).toContain("num.textContent = d[key]");
    expect(src).toContain("phoneReveal(s, 'mobile')");
    expect(src).toContain("phoneReveal(s, 'phone')");
  });

  it("controls are named buttons and the copy result is announced", () => {
    expect(reveal).toContain("aria-label', `Reveal the full mobile number of ${who}`");
    expect(src).toContain("aria-label', `Copy the mobile number of ${who}`");
    expect(src).toContain("setAttribute('role', 'status')");
    expect(src).toContain("navigator.clipboard.writeText(phone)");
  });

  it("never logs or stores a number in the browser", () => {
    expect(src).not.toMatch(/console\.|localStorage|sessionStorage|indexedDB/);
  });
});
