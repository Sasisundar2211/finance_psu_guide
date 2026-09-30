// Owner CMS page helpers (public/admin/model.js): what the owner types → API payloads.
import { describe, expect, it } from "vitest";
import {
  endOfDayIso, fileProblem, formatPaise, formatValidity, moved, needsChapter, paperMeta, resourceMeta,
  rightsPayload, rupeesToPaise, typeLabel,
} from "../public/admin/model.js";

describe("money and validity", () => {
  it.each([["499", 49900], ["499.5", 49950], ["1,499.00", 149900], ["₹ 99", 9900], ["0.99", 99]])("%s → %i paise", (t, p) => {
    expect(rupeesToPaise(t)).toBe(p);
  });
  it.each(["", "abc", "-5", "1.999", "12345678"])("%j is not an amount", (t) => {
    expect(rupeesToPaise(t)).toBeNull();
  });
  it("formats paise and validity for the owner and the catalogue", () => {
    expect([formatPaise(49900), formatPaise(49950), formatPaise(15000000)]).toEqual(["₹499", "₹499.50", "₹1,50,000"]);
    expect([formatValidity(90), formatValidity(365), formatValidity(45), formatValidity(1)]).toEqual(["3 months", "1 year", "45 days", "1 day"]);
  });
});

describe("payloads", () => {
  it("resource: chapter only when chosen; default access Entitled; text trimmed", () => {
    expect(resourceMeta({ title: " Notes ", kind: "STUDY_PDF", chapterId: "c1", description: " d " }))
      .toEqual({ title: "Notes", kind: "STUDY_PDF", description: "d", accessPolicy: "entitled", chapterId: "c1" });
    expect(resourceMeta({ title: "Syllabus", kind: "OTHER_PDF", chapterId: "", accessPolicy: "public" }))
      .toEqual({ title: "Syllabus", kind: "OTHER_PDF", description: "", accessPolicy: "public" });
  });

  it("previous paper: blank optional fields stay blank (nothing invented)", () => {
    expect(paperMeta({ title: "SPMCIL 2019" })).toEqual({
      title: "SPMCIL 2019", kind: "PAPER_PDF", description: "", accessPolicy: "entitled",
      paper: { paperNumber: null, company: "", roleOrExam: "", year: null, examDate: null },
    });
    expect(paperMeta({ title: "P", paperNumber: "90", year: "2019", examDate: "2019-03-10", company: "AAI" }).paper)
      .toEqual({ paperNumber: 90, company: "AAI", roleOrExam: "", year: 2019, examDate: "2019-03-10" });
  });

  it("rights: the checkbox value 'on' counts as confirmation; anything else does not", () => {
    expect(rightsPayload({ licenseKind: "owned", evidence: " ref 1 ", attest: "on" })).toEqual({ licenseKind: "owned", evidence: "ref 1", attest: true });
    expect(rightsPayload({ licenseKind: "owned", evidence: "x", attest: null }).attest).toBe(false);
  });

  it("end date: local end of day as an instant; blank = no end date; garbage = undefined", () => {
    expect(endOfDayIso("2030-01-31", -330)).toBe("2030-01-31T18:29:59.000Z"); // IST (UTC+5:30)
    expect(endOfDayIso("")).toBeNull();
    expect(endOfDayIso("31/01/2030")).toBeUndefined();
  });
});

describe("ordering, types and file pre-checks", () => {
  it("moves one step and never past the ends", () => {
    expect(moved(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moved(["a", "b", "c"], "x", 1)).toEqual(["a", "b", "c"]);
  });

  it("chapter-bound types and labels", () => {
    expect([needsChapter("STUDY_PDF"), needsChapter("SUMMARY_PDF"), needsChapter("MIND_MAP_PDF"), needsChapter("OTHER_PDF")])
      .toEqual([true, true, true, false]);
    expect([typeLabel("MIND_MAP_PDF"), typeLabel("PAPER_PDF"), typeLabel("MCQ_PDF")]).toEqual(["Mind Map", "Previous Paper", "MCQ PDF (older upload)"]);
  });

  it("friendly file pre-checks (the server still decides by content)", () => {
    expect(fileProblem(null, "pdf")).toMatch(/Choose a file/);
    expect(fileProblem({ name: "a.docx", size: 10 }, "pdf")).toMatch(/PDF/);
    expect(fileProblem({ name: "a.pdf", size: 16 * 1024 * 1024 }, "pdf")).toMatch(/15 MB/);
    expect(fileProblem({ name: "a.pdf", size: 10 }, "pdf")).toBeNull();
    expect(fileProblem({ name: "a.gif", size: 10 }, "image")).toMatch(/JPEG/);
    expect(fileProblem({ name: "a.webp", size: 10 }, "image")).toBeNull();
  });
});
