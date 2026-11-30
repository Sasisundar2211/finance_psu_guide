// D76-5: /mock-tests/ groups published tests Subject -> Chapter (migration 0031's subject / chapter), in the owner's order.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const learn = readFileSync(new URL("../public/static/js/learn.js", import.meta.url), "utf8");
const grab = (name) => { const i = learn.indexOf(`  function ${name}(`); return learn.slice(i, learn.indexOf("\n  }\n", i) + 4); };
const mockGroups = vm.runInNewContext(`${grab("mockGroups")}; mockGroups`, { Map, String });
const S = (id, title, sortOrder) => ({ id, title, sortOrder });
const m = (id, subject, chapter) => ({ id, title: id, subject, chapter });

describe("D76-5 mock tests grouped Subject -> Chapter", () => {
  const acc = S("s1", "Accounts", 0), tax = S("s2", "Taxation", 1), ch1 = S("c1", "Chapter 1", 0), ch2 = S("c2", "Chapter 2", 1);
  it("orders subjects and chapters by sortOrder, subject-wide tests first, unplaced last as Other", () => {
    const g = mockGroups([m("t-ch2", acc, ch2), m("tax", tax, null), m("free", null, null), m("t-ch1a", acc, ch1), m("t-whole", acc, null), m("t-ch1b", acc, ch1)]);
    expect(g.map((x) => x.subject && x.subject.title)).toEqual(["Accounts", "Taxation", null]);
    expect(g[0].chapters.map((c) => [c.chapter && c.chapter.title, c.mocks.map((x) => x.id)]))
      .toEqual([[null, ["t-whole"]], ["Chapter 1", ["t-ch1a", "t-ch1b"]], ["Chapter 2", ["t-ch2"]]]);
    expect(g[2].chapters[0].mocks.map((x) => x.id)).toEqual(["free"]);
  });
  it("the page keeps the plain grid when nothing is placed, and searches across groups (headings included)", () => {
    expect(learn).toContain("if (!mocks.some((m) => m.subject)) {");
    expect(learn).toContain('groups: [".mock-chapter", ".mock-subject"], titleOf: cardTitle');
  });
});
