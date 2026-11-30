// D76-1: MCQ PDF → questions (public/admin/pdf-mcq.js), then the SAME check as the CSV importer (question-import.js).
// Synthetic pages reproduce every pattern found in the client's 28 AAI PDFs (the PDFs themselves are not committed; the
// real run through the vendored PDF.js in Chrome is recorded with the release: 2,757 questions, all accepted).
import { describe, expect, it } from "vitest";
import { pageLines, parseMcqPages, questionsToCsv } from "../public/admin/pdf-mcq.js";
import { checkImport } from "../public/admin/question-import.js";

const HEAD = ["AAI MANAGER FINANCE", "Finance PSU Guide", "Exam-ready • Answers highlighted • Short logic"];
const page = (n, body) => [...HEAD, `Page ${n}`, ...body, `Exam-ready • Answers highlighted • Short logic Page ${n}`];
const filler = "Long enough readable text to count as a real text page, not a scan of one.";

describe("PDF.js text items → lines", () => {
  it("breaks on hasEOL or a change of baseline and joins pieces of one line", () => {
    const items = [{ str: "Q1. What", transform: [1, 0, 0, 1, 50, 700] }, { str: " is NPV?", transform: [1, 0, 0, 1, 90, 700], hasEOL: true },
      { str: "A. One", transform: [1, 0, 0, 1, 50, 680] }, { str: "B.  Two", transform: [1, 0, 0, 1, 50, 660] }, { str: "  ", transform: [1, 0, 0, 1, 50, 640] }];
    expect(pageLines(items)).toEqual(["Q1. What is NPV?", "A. One", "B. Two"]);
  });
});

describe("layout 1: Q-numbered, 'A.' options, ✓ Correct Answer, Logic", () => {
  const pages = [
    ["AAI MANAGER FINANCE", "Topic 4: Auditing", "100 Best Exam-Oriented MCQs", filler],
    page(2, ["A. SA IDENTIFICATION — THE HIGH-YIELD MAP", "Q1. The overall objectives of the independent auditor are", "addressed by:",
      "A. SA 200", "B. SA 210", "C. SA 300", "D. SA 315", "✓ Correct Answer: A", "Logic: SA 200 deals with overall objectives.",
      "Q2. Audit documentation is covered by:", "A. SA 240", "B. SA 230", "AAI Manager Finance — Topic 4: Auditing", "C. SA 300", "D. SA 560",
      "✓ Correct Answer: B", "Logic: SA 230 deals with audit", "documentation.", "B. RISK & MATERIALITY"]),
    page(3, ["Q3. A common trap: the correct answer is:", "A. SUM", "B. VLOOKUP AND HLOOKUP", "C. Neither", "D. Both", "Answer: D",
      "Explanation: Both apply. C. Renewal & Interest", "QUICK REVISION MAP", "1. 200 = Overall Objectives", "2. 210 = Engagement Terms",
      "AAI Manager Finance — Topic 4: Auditing", filler]),
  ];
  const r = parseMcqPages(pages);
  it("reads each question, its options, answer and explanation; drops page furniture, headings and the revision map", () => {
    expect(r.scanned).toBe(false);
    expect(r.questions.map((q) => [q.number, q.answer])).toEqual([[1, "A"], [2, "B"], [3, "D"]]);
    expect(r.questions[0].stem).toBe("The overall objectives of the independent auditor are addressed by:");
    expect(r.questions[1].options).toEqual(["SA 240", "SA 230", "SA 300", "SA 560"]);   // running footer inside the options dropped
    expect(r.questions[1].explanation).toBe("SA 230 deals with audit documentation.");     // ALL-CAPS heading ends it
    expect(r.questions[2].options[1]).toBe("VLOOKUP AND HLOOKUP");                         // a capitalised option is still an option
    expect(r.questions[2].explanation).toBe("Both apply.");                               // heading on the same line stripped
    expect(r.notes).toEqual([]);
  });
  it("passes the CSV importer's check unchanged (one validator)", () => {
    const chk = checkImport(questionsToCsv(r.questions), { kind: "mock" });
    expect([chk.error, chk.accepted.length, chk.rejected.length]).toEqual(["", 3, 0]);
    expect(chk.accepted[1].payload).toMatchObject({ stem: "Audit documentation is covered by:", correctIndex: 1, explanation: "SA 230 deals with audit documentation." });
  });
});

describe("layout 2: bare numbers, 'A)' options with a ✓, answers printed inline", () => {
  const pages = [
    ["EXAM PRACTICE • QUESTIONS 1–4", "1. EOQ and reverse EOQ", "2. Orders per year", filler],
    ["EXAM PRACTICE • QUESTIONS 16–20", "16. At EOQ, if annual ordering cost is ₹18,000, annual carrying cost is", "approximately:",
      " A) ₹9,000", "B) ₹27,000", "C) ✓ ₹18,000", "D) ₹36,000", "✓ Correct Answer: C", "Logic: The basic EOQ condition equates these costs.",
      "20. EOQ mainly answers the question:", "A) When to reorder", "B) How to classify A items", "C) How to value closing stock",
      "D) ✓ How much to order Correct Answer: D Logic: EOQ determines economic order", "quantity.", "B) REORDER LEVEL, MINIMUM/MAXIMUM LEVEL",
      "21. Wrongly marked:", "A) x", "B) ✓ y", "C) z", "D) w", "✓ Correct Answer: C", "Logic: z."],
  ];
  const r = parseMcqPages(pages);
  it("skips numbered topic lists, keeps inline answers out of the option, ignores an out-of-sequence lettered heading", () => {
    expect(r.questions.map((q) => q.number)).toEqual([16, 20, 21]);
    expect(r.questions[0].options).toEqual(["₹9,000", "₹27,000", "₹18,000", "₹36,000"]);
    expect(r.questions[1].options[3]).toBe("How much to order");
    expect([r.questions[1].answer, r.questions[1].explanation]).toEqual(["D", "EOQ determines economic order quantity."]);
  });
  it("warns when the ticked option and the stated answer disagree", () => {
    expect(r.notes).toContain("Question 21: the PDF ticks option B but states answer C. Check it before saving.");
    expect(r.notes.filter((n) => /ticks option/.test(n))).toHaveLength(1);   // 16 and 20 agree with their ticks
  });
});

describe("problems are shown, never fixed silently", () => {
  it("a scanned / image-only PDF is refused", () => {
    expect(parseMcqPages([["Scan"], [""], []]).scanned).toBe(true);
    expect(parseMcqPages([]).scanned).toBe(true);
  });
  it("a missing answer is kept with answer null and rejected by the check with its reason", () => {
    const r = parseMcqPages([[filler, "Q1. Stem one", "A. a", "B. b", "C. c", "D. d", "Q2. Stem two", "A. a", "B. b", "Correct Answer: B"]]);
    expect(r.questions.map((q) => q.answer)).toEqual([null, "B"]);
    const chk = checkImport(questionsToCsv(r.questions), { kind: "mock" });
    expect(chk.rejected).toEqual([{ line: 2, reasons: ["The correct answer must be A–F (or 1–6)."] }]);
    expect(chk.accepted.length).toBe(1);
  });
  it("a gap or repeat in the numbering and a ₹ read as 'I' are reported", () => {
    const q = (n, extra = "") => [`Q${n}. Stem ${n}${extra}`, "A. a", "B. b", "Correct Answer: A"];
    const r = parseMcqPages([[filler, ...q(1), ...q(3, " costs I833.33"), ...q(2)]]);
    expect(r.notes).toEqual(["Question numbers jump from 1 to 3: a question may be unreadable in the PDF.",
      "Question 2 appears again after question 3.",
      'In 1 question (3) an amount reads like "I833": the PDF\'s ₹ sign may have come out as "I". Check amounts before saving.']);
  });
  it("CSV cells are quoted so commas, quotes and line breaks survive", () => {
    const csv = questionsToCsv([{ stem: 'He said "Yes", then', options: ["a,b", "c"], answer: "A", explanation: "" }]);
    expect(checkImport(csv, { kind: "mock" }).accepted[0].payload.stem).toBe('He said "Yes", then');
  });
});
