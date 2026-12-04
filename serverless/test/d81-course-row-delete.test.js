// D81: Delete straight from the "Your courses" list. The row and the editor share one deleteCourse() that hands the D80
// safeDelete dialog (tested in d80-admin-self-service.test.js) the exact course, the 0032 delete call and the fallback.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const seen = [];
vi.mock("../public/admin/ui/common.js", async (orig) => ({ ...(await orig()), safeDelete: vi.fn(async (_ctx, opts) => { seen.push(opts); }) }));
const { deleteCourse } = await import("../public/admin/ui/courses.js");

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const course = (status) => ({ id: "c-1", version: 7, title: "Accounting", status });
const api = () => ({ deleteCourse: vi.fn(async () => ({ deleted: true })), setCourseStatus: vi.fn(async () => ({})) });

describe("D81 shared course delete", () => {
  it("names the exact course and deletes it through the D80 route with its version", async () => {
    const ctx = { api: api() };
    await deleteCourse(ctx, course("draft"), "btn");
    const o = seen.at(-1);
    expect(o.title).toBe('"Accounting"');
    expect(o.target).toBe("btn");
    expect(await o.run()).toBe('"Accounting" deleted.');
    expect(ctx.api.deleteCourse).toHaveBeenCalledWith("c-1", 7);
  });

  it("when 0032 refuses: a published course offers Unpublish, a draft offers Archive, an archived one nothing", async () => {
    const ctx = { api: api() };
    await deleteCourse(ctx, course("published"), null);
    expect(seen.at(-1).fallback.label).toBe("Unpublish instead");
    await seen.at(-1).fallback.run();
    expect(ctx.api.setCourseStatus).toHaveBeenLastCalledWith("c-1", 7, "draft");
    await deleteCourse(ctx, course("draft"), null);
    expect(seen.at(-1).fallback.label).toBe("Archive instead");
    await seen.at(-1).fallback.run();
    expect(ctx.api.setCourseStatus).toHaveBeenLastCalledWith("c-1", 7, "archived");
    await deleteCourse(ctx, course("archived"), null);
    expect(seen.at(-1).fallback).toBeNull();
  });
});

describe("D81 the Your courses row", () => {
  const src = read("public/admin/ui/courses.js");
  const list = src.slice(src.indexOf("function drawList()"), src.indexOf("function drawEditor()"));

  it("every row has a Delete button, named for its course, next to the status badge", () => {
    expect(list).toContain("button('Delete', () => deleteCourse(ctx, c, del), 'outline-danger')");
    expect(list).toContain("del.setAttribute('aria-label', `Delete ${c.title}`)");
    expect(list).toContain("side.append(badge(label, color), del)");
  });

  it("the editor's Delete is the same action (one behaviour, one refusal text)", () => {
    expect(src.match(/deleteCourse\(ctx, c, del\)/g)).toHaveLength(2);
    expect(src.match(/ctx\.api\.deleteCourse\(/g)).toHaveLength(1);
  });

  it("the badge and Delete never wrap apart; a long title wraps by words and is never squeezed", () => {
    const css = read("public/admin/admin.css");
    expect(css).toMatch(/\.course-row \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/\.course-row-actions \{[^}]*flex: 0 0 auto;[^}]*white-space: nowrap;/);
    expect(css).toMatch(/\.course-row > \.btn-link \{[^}]*flex: 1 1 9rem;[^}]*overflow-wrap: break-word;/);   // never squeezed to a few letters
  });
});
