// D87: the client's "PSU Finance Elite" question banks (107 PDFs, Parts 65–311) through the D76-1 importer.
// Synthetic text reproduces their layout; the PDFs are not committed. Real run (vendored PDF.js 6.3.289, Node):
// 107 PDFs, 2,142 questions, every one with 4 options, an answer and an explanation; the 28 AAI PDFs parse byte-identically.
import { describe, expect, it } from "vitest";
import { pageLines, parseMcqPages, questionsToCsv } from "../public/admin/pdf-mcq.js";
import { checkImport } from "../public/admin/question-import.js";

const q = (n, stem, opts, ans, exp) => [`Q${n}. ${stem}`, ...opts.map((o, i) => `${"ABCD"[i]}. ${o}`), `Answer: ${ans}`, `Explanation: ${exp}`];
const HEAD = ["PSU Finance Elite Question Bank", "Volume 7 – Company Law | Part 65 (MCQs 1281–1300)",
  "Difficulty: AAI Manager (Finance) / ONGC / BHEL / GAIL / NFL / PGCIL Finance level"];

describe("Elite layout: 'Q1281.' numbering that runs on across parts", () => {
  const pages = [
    [...HEAD, ...q(1281, "A charge is not registered with ROC in time. Which is correct?", ["Charge is void", "Validity is affected against the liquidator", "Debt is extinguished", "Charge becomes equity"], "B", "Section 77 requires registration."),
      ...q(1282, "Issue of further shares to existing shareholders in proportion to holdings is a:", ["Private placement", "Rights issue", "Bonus issue", "Preferential issue"], "B", "Section 62(1)(a) covers rights issue.")],
    [...q(1283, "Buy-back funded from free reserves is:", ["Always prohibited", "Permitted subject to Section 68 conditions", "Automatically capitalised", "Free from approvals"], "B", "Section 68 permits it"),
      "subject to conditions."],
  ];
  const r = parseMcqPages(pages);
  it("reads every question with 4 options, the answer and the explanation; the title block is not a question", () => {
    expect(r.scanned).toBe(false);
    expect(r.questions.map((x) => [x.number, x.options.length, x.answer])).toEqual([[1281, 4, "B"], [1282, 4, "B"], [1283, 4, "B"]]);
    expect(r.questions[0].stem).toBe("A charge is not registered with ROC in time. Which is correct?");
    expect(r.questions[1].options).toEqual(["Private placement", "Rights issue", "Bonus issue", "Preferential issue"]);
    expect(r.questions[2].explanation).toBe("Section 68 permits it subject to conditions.");   // wrapped onto the next page
    expect(r.notes).toEqual([]);
  });
  it("passes the same check as a CSV import", () => {
    const chk = checkImport(questionsToCsv(r.questions), { kind: "mock" });
    expect(chk.error).toBe("");
    expect(chk.rejected).toEqual([]);
    expect(chk.accepted.map((a) => a.payload.correctIndex)).toEqual([1, 1, 1]);
  });
  it("a bare 4-digit number such as a year still never opens a question", () => {
    const p = [[...HEAD, "Q1. The Companies Act was enacted in", "2013.", "A. 2013", "B. 1956", "C. 2008", "D. 2018", "Answer: A", "Explanation: Enacted in", "2013."]];
    const x = parseMcqPages(p).questions;
    expect(x.map((y) => [y.number, y.answer])).toEqual([[1, "A"]]);
    expect(x[0].stem).toBe("The Companies Act was enacted in 2013.");
    expect(x[0].explanation).toBe("Enacted in 2013.");
  });
});

describe("Elite PDFs print ₹ as a ZapfDingbats box (PDF.js reads it as 'n')", () => {
  const at = (str, x, fontName = "f2", eol = false) => ({ str, fontName, transform: [1, 0, 0, 1, x, 700], hasEOL: eol });
  const styles = { f2: { fontFamily: "sans-serif", ascent: 0.718, descent: -0.207 }, f4: { fontFamily: "sans-serif", ascent: NaN, descent: NaN } };
  const line = [at("Profit before tax is ", 50), at("n", 150, "f4"), at("1,500 lakh; cash flow ", 160), at("n", 260, "f4"), at("(580) lakh; PV = 1/(1.10", 270),
    at("n", 380, "f4"), at(") and n1 in plain text", 390, "f2", true)];
  it("with the page's styles: ₹ before an amount (also '(580)'), the ■ the PDF shows elsewhere, a real 'n' untouched", () => {
    expect(pageLines(line, styles)).toEqual(["Profit before tax is ₹1,500 lakh; cash flow ₹(580) lakh; PV = 1/(1.10■) and n1 in plain text"]);
  });
  it("without styles (older callers) the text is exactly as before", () => {
    expect(pageLines(line)).toEqual(["Profit before tax is n1,500 lakh; cash flow n(580) lakh; PV = 1/(1.10n) and n1 in plain text"]);
  });
  it("a lone 'n' in a font with metrics is a letter, not a box", () => {
    expect(pageLines([at("x", 50), at("n", 60), at("2", 70, "f2", true)], styles)).toEqual(["xn2"]);
  });
});
