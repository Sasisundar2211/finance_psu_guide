// D82: owner full delete (migration 0033; the database rules are proven in db/tests/test_0033_owner_full_delete.py) and the
// Study resources three-level drill-down (All Subjects → one subject's chapters → one chapter's four folders).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deleteWarning } from "../public/admin/model.js";
import { GROUPS, folderTypes, priceBadge } from "../public/admin/ui/resources.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("D82 delete warnings say what students lose", () => {
  it("a Free, live course with paid students and reviews", () => {
    const w = deleteWarning("course", { status: "published", freeForRegistered: true,
      deleteImpact: { students: 8, paidStudents: 1, reviews: 2 } });
    expect(w).toContain("It is live on the site now.");
    expect(w).toContain("It is Free: every registered student has it and will lose it.");
    expect(w).toContain("8 students currently have access and will lose it.");
    expect(w).toContain("1 of them paid. Their payment records are kept, so you can refund them from Razorpay.");
    expect(w).toContain("2 reviews will be removed.");
  });

  it("a mistake course says only what goes", () => {
    expect(deleteWarning("course", { status: "draft", deleteImpact: { students: 0, paidStudents: 0, reviews: 0 } }))
      .toBe("This removes the course, its prices, its subject links, its reviews and its thumbnail. Subjects, chapters and files stay in Study resources.");
  });

  it("a mock with results, a running attempt and a paid student (Paper 79 case)", () => {
    const w = deleteWarning("mock", { questionCount: 1, attemptCount: 8,
      deleteImpact: { attempts: 8, attemptStudents: 1, inProgress: 1, students: 1, paidStudents: 1 } });
    expect(w).toContain("This removes the test, its 1 question, its prices and course links.");
    expect(w).toContain("8 results from 1 student will be permanently deleted.");
    expect(w).toContain("1 student is taking it right now and will be stopped.");
    expect(w).toContain("1 student currently has access and will lose it.");
    expect(w).not.toContain("review");
  });

  it("an older record without deleteImpact still warns about attempts", () => {
    expect(deleteWarning("mock", { questionCount: 3, attemptCount: 2 })).toContain("2 results from 2 students will be permanently deleted.");
  });

  it("course and mock Delete no longer offer Unpublish / Archive fallbacks (0033 never refuses them)", () => {
    const courses = read("public/admin/ui/courses.js");
    const mocks = read("public/admin/ui/mocks.js");
    expect(courses).toContain("what: deleteWarning('course', c)");
    expect(mocks).toContain("what: deleteWarning('mock', m)");
    expect(courses).not.toContain("Unpublish instead");
    expect(mocks.slice(mocks.indexOf("const del = button('Delete'"), mocks.indexOf("}), 'outline-danger');"))).not.toContain("fallback");
  });
});

describe("D82 Study resources drill-down", () => {
  const src = read("public/admin/ui/resources.js");

  it("Level 1 badges each linked course as Free or its lowest live price", () => {
    expect(priceBadge({ title: "AAI Bundle", freeForRegistered: true })).toEqual({ text: "AAI Bundle · Free", color: "success" });
    expect(priceBadge({ title: "SPMCIL", plans: [{ pricePaise: 499900 }, { pricePaise: 49900 }, { pricePaise: 100, archivedAt: "x" }] }).text)
      .toBe("SPMCIL · ₹499");
    expect(priceBadge({ title: "New", plans: [] })).toEqual({ text: "New · No price", color: "warning" });
  });

  it("each folder uploads only its own kinds; course level leaves out chapter-only kinds", () => {
    expect(folderTypes(1, false).map((t) => t.kind)).toEqual(["MCQ_PDF"]);
    expect(folderTypes(2, false).map((t) => t.kind)).toEqual(["MIND_MAP_PDF"]);
    expect(folderTypes(0, false).map((t) => t.kind)).toEqual(GROUPS[0].kinds.filter((k) => folderTypes(0, false).some((t) => t.kind === k)));
    for (let i = 0; i < GROUPS.length; i += 1) expect(folderTypes(i, true).every((t) => !t.chapter)).toBe(true);
  });

  it("three levels with breadcrumbs, add / delete at each level, folders with Batch Upload in place", () => {
    for (const s of ["heading(root, [])", "const root = sets ? 'All Exam Folders' : 'All Subjects'", "[[root, () => go('')], [nameOf(s), null]]",   // D85a: shared with Model Question Sets
      "[[root, () => go('')], [nameOf(s), () => go(s.id)], [chapter.title, null]]",
      "'+ New Subject'", "'+ New Chapter'", "remove(ctx, 'subject', s, redraw)", "remove(ctx, 'chapter', c, redraw)",
      "'+ Batch Upload PDFs'", "aria-current", "'Set / Change Pricing'", "resourceRow(ctx, a,"]) expect(src).toContain(s);
  });

  it("keeps the D80 upload rules (PDF only, many files, unpublished first)", () => {
    expect(src).toContain("attrs: { accept: 'application/pdf,.pdf', multiple: '' }");
    expect(src).toContain("label: `${GROUPS[groupIndex(t.kind)].label}: ${t.label}`");
    expect(src).toContain("'Upload all as unpublished'");
  });

  it("cards never push their actions out: titles wrap, actions stay together", () => {
    const css = read("public/admin/admin.css");
    expect(css).toMatch(/\.resource-card \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/\.resource-card-actions \{[^}]*white-space: nowrap;/);
    expect(css).toMatch(/\.resource-folders \{[^}]*minmax\(min\(100%, 22rem\), 1fr\)/);
  });
});
