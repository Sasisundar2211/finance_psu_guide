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
