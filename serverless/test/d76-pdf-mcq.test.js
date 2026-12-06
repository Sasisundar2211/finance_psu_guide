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

// D85a: the client's Dec 2026 sample PDFs, reproduced as synthetic text only (the PDFs hold a named candidate's details
// and are not committed). Real run through PDF.js: the 150-question booklet yields 149 (Q101 is not in its text layer),
// all answered from the key; the 120-question response sheet yields 120, answers left for the owner.
describe("D85a: online-exam response sheet (Q.1, 'Ans 1.' options, Chosen Option)", () => {
  const sheet = (n, opts, chosen) => [`Q.${n} Select the most appropriate option to fill in the blank.`, `The blank after ${opts[0]} goes here: ____.`,
    `Ans 1. ${opts[0]}`, `2. ${opts[1]}`, `3. ${opts[2]}`, `4. ${opts[3]}`, `Question ID : 63068013505${n}`,
    ...opts.map((_, i) => `Option ${i + 1} ID : 6306805230${n}${i}`), "Status : Answered", `Chosen Option : ${chosen}`];
  const pages = [
    [...sheet(1, ["at", "by", "with", "on"], 4), ...sheet(2, ["3", "8", "1", "4"], 2), "Section : English and Comprehension"],
    [...sheet(3, ["Yielding", "Dogged", "Persistent", "Tenacious"], 3), "Q.4 A clock shows 8 o'clock. How far does the hour hand turn by 10?",
      "Ans 1.", "2.", "3.", "4.", "Question ID : 630680127071", "Status : Answered", "Chosen Option : 1", "Section : Reasoning Ability"],
    [...sheet(1, ["Thursday", "Monday", "Sunday", "Saturday"], 2), "Section : Numerical Ability"],
  ];
  const r = parseMcqPages(pages);
  it("reads every question with numeric options as A–D; '2. 8' is an option, never a new question", () => {
    expect(r.questions.map((q) => q.number)).toEqual([1, 2, 3, 4, 1]);
    expect(r.questions[0].options).toEqual(["at", "by", "with", "on"]);
    expect(r.questions[1].options).toEqual(["3", "8", "1", "4"]);       // "Ans 1. 3" repeats on pages: never page furniture
    expect(r.questions[0].stem).toBe("Select the most appropriate option to fill in the blank. The blank after at goes here: ____.");
    expect(r.questions[3].options).toEqual(["", "", "", ""]);           // image-only options: kept for the owner to see
  });
  it("never takes 'Chosen Option' as the answer, and says why every answer is missing", () => {
    expect(r.questions.every((q) => q.answer === null)).toBe(true);
    expect(r.notes.join(" ")).toMatch(/response sheet.*tick images.*Chosen Option/);
    expect(r.notes.join(" ")).not.toMatch(/appears again/);           // numbering back at 1 is a new section
  });
});

describe("D85a: booklet with inline options and an answer key table at the end", () => {
  const pages = [
    ["Page 2 of 4", "Part- I (01-50)", "1. Fill in the blank with the appropriate tense form of the verb.",
      "The magazine _______ on the 5", "th", "of every month.",
      "A) is mailed, did not received B) mails, have received", "C) is mailing, does not receive D) is mailed, do not receive",
      "2. Choose the correct option to complete the sentence. (a) one and (b) two are given.",
      "A) the, no article B) no article, no article", "C) a, the D) no article, the", filler],
    ["Page 3 of 4", "36. Find the ODD one out from the given figures.", "A) B)", "C) D)",
      "48.श्रृंखला का अवलोकन कीजिए। / Find the missing letters.", "A) R P R T R B) P R S T U", "C) R P T R S D) R S T U P",
      "82. Ministry of Corporate Affairs enforced the LLP Act, with effect from:", "A) 31", "st", "March, 2018 B) 1", "st",
      "April, 2008", "C) 31 March, 2009 D) 1 April, 2009", filler],
    ["Page 4 of 4", "150.", "The main focus for a manager overseeing cash should be:", "A) Maximization of profit",
      "B) Maximization of liquid assets", "C) Acceptable return on investment", "D) Liquidity and safety", filler],
    ["Page 5 of 5", "*E stands for grace marks", "Question", "No", "Answer", "keys", "1 D 51 A 101 E", "2 A 52 D 102 A",
      "36 D 86 C 136 A", "48 B 98 C 148 D", "82 C 132 A 149 C", "150 D"],
  ];
  const r = parseMcqPages(pages);
  const by = Object.fromEntries(r.questions.map((q) => [q.number, q]));
  it("splits several options on one line, keeps the answer key out of the questions, and fills answers from it", () => {
    expect(r.questions.map((q) => [q.number, q.answer])).toEqual([[1, "D"], [2, "A"], [36, "D"], [48, "B"], [82, "C"], [150, "D"]]);
    expect(by[1].options).toEqual(["is mailed, did not received", "mails, have received", "is mailing, does not receive", "is mailed, do not receive"]);
    expect(by[1].stem).toBe("Fill in the blank with the appropriate tense form of the verb. The magazine _______ on the 5 th of every month.");
    expect(by[2].stem).toMatch(/\(a\) one and \(b\) two are given\.$/);      // "(a)/(b)" inside a stem is never an option
    expect(by[2].options).toEqual(["the, no article", "no article, no article", "a, the", "no article, the"]);
  });
  it("reads '48.श…' (no space), a lone '150.', figure-only options and an option wrapped by a superscript", () => {
    expect(by[48].options).toHaveLength(4);
    expect(by[150].stem).toBe("The main focus for a manager overseeing cash should be:");
    expect(by[36].options).toEqual(["", "", "", ""]);
    expect(by[82].options).toEqual(["31 st March, 2018", "1 st April, 2008", "31 March, 2009", "1 April, 2009"]);
  });
  it("leaves a grace-marked ('E') answer for the owner and reports it", () => {
    const g = parseMcqPages([pages[0], ["101. A question.", "A) w", "B) x", "C) y", "D) z", filler], pages[3]]);
    expect(g.questions.find((q) => q.number === 101).answer).toBeNull();
    expect(g.notes.join(" ")).toMatch(/grace mark.*101/);
  });
  it("passes the CSV importer's checks except the figure question", () => {
    const chk = checkImport(questionsToCsv(r.questions), { kind: "mock" });
    expect(chk.accepted).toHaveLength(5);
    expect(chk.rejected.map((x) => x.line - 2)).toEqual([2]);                // question 36, index 2
  });
});

describe("D85a: inline 'Ans: (B)' / 'Answer: 2' and explanations that mention options", () => {
  const r = parseMcqPages([["Q1) What is NPV?", "(A) one", "(B) two", "(C) three", "(D) four", "Ans: (B)",
    "Q2. Which is a liability?", "a) Cash b) Loan c) Stock d) Land", "Correct Answer: B",
    "Explanation: A) is an asset and B) is owed to others.", "3) Pick one.", "A. w", "B. x", "C. y", "D. z", "Answer: 3", filler]]);
  it("reads answers in every listed form and never splits an explanation into options", () => {
    expect(r.questions.map((q) => [q.number, q.answer])).toEqual([[1, "B"], [2, "B"], [3, "C"]]);
    expect(r.questions[1].options).toEqual(["Cash", "Loan", "Stock", "Land"]);
    expect(r.questions[1].explanation).toBe("A) is an asset and B) is owed to others.");
  });
});

// D85a review fixes (PR #74): every case below put a wrong answer or a wrong option into the import, or dropped
// questions without a word, before the fix.
describe("D85a review: answer keys never give a question someone else's answer", () => {
  const q = (n, extra = []) => [`${n}. Question number ${n} of this section?`, "A) w", "B) x", "C) y", "D) z", ...extra];
  it("numbering restarts per section: the key's second '1' answers the second question 1", () => {
    const r = parseMcqPages([[filler, "Section A", ...q(1), ...q(2), ...q(3), "Section B", ...q(1), ...q(2), ...q(3),
      "Answer Key", "1 A", "2 B", "3 C", "1 D", "2 A", "3 B"]]);
    expect(r.questions.map((x) => [x.number, x.answer])).toEqual([[1, "A"], [2, "B"], [3, "C"], [1, "D"], [2, "A"], [3, "B"]]);
  });
  it("a repeated question number with only one key entry is left for the owner, with a note", () => {
    const r = parseMcqPages([[filler, ...q(1), ...q(2), ...q(1), "Answer Key", "1 A", "2 B", "3 C"]]);
    expect(r.questions.map((x) => [x.number, x.answer])).toEqual([[1, null], [2, "B"], [1, null]]);
    expect(r.notes.join(" ")).toMatch(/question 1 appears 2 times but the answer key gives it 1 answer/i);
  });
  it("three number-letter lines inside a question, with no key header, are question text: later questions stay", () => {
    const r = parseMcqPages([[filler, "1. Match the codes:", "1 A", "2 B", "3 C", "A) one", "B) two", "C) three", "D) four", "Answer: B",
      ...q(2, ["Answer: C"])]]);
    expect(r.questions.map((x) => [x.number, x.answer])).toEqual([[1, "B"], [2, "C"]]);
    expect(r.questions[0].stem).toBe("Match the codes: 1 A 2 B 3 C");
  });
  it("a headed key in the middle fills its own section and the questions after it are still read", () => {
    const r = parseMcqPages([[filler, ...q(1), ...q(2), ...q(3), "Answer Key", "1 C", "2 D", "3 A", "Part II", ...q(4, ["Answer: B"])]]);
    expect(r.questions.map((x) => [x.number, x.answer])).toEqual([[1, "C"], [2, "D"], [3, "A"], [4, "B"]]);
    expect(r.questions[2].options).toEqual(["w", "x", "y", "z"]);
  });
  it("a note just above the key header never joins the last option", () => {
    const r = parseMcqPages([[filler, ...q(1), ...q(2), "*E stands for grace marks", "Answer Key", "1 A", "2 E", "3 C"]]);
    expect(r.questions[1].options).toEqual(["w", "x", "y", "z"]);
    expect(r.questions.map((x) => x.answer)).toEqual(["A", null]);
  });
  it("E and F are real answers for five- and six-option questions; E on a four-option question is not", () => {
    const five = ["1. Five options?", "A) a", "B) b", "C) c", "D) d", "E) e"];
    const six = ["2. Six options?", "A) a", "B) b", "C) c", "D) d", "E) e", "F) f"];
    const r = parseMcqPages([[filler, ...five, ...six, ...q(3), "Answer Key", "1 E", "2 F", "3 E"]]);
    expect(r.questions.map((x) => [x.number, x.answer])).toEqual([[1, "E"], [2, "F"], [3, null]]);
    expect(r.notes.join(" ")).toMatch(/no usable answer.*question 3\b/);
  });
  it("when the paper says E means a grace mark, E is never taken as an answer, even with five options", () => {
    const r = parseMcqPages([[filler, "1. Five options?", "A) a", "B) b", "C) c", "D) d", "E) e", "*E stands for grace marks",
      "Answer Key", "1 E", "2 A", "3 B"]]);
    expect(r.questions[0].answer).toBeNull();
  });
});

describe("D85a review: options are never made from stem labels or from prose that names an option", () => {
  it("(a)/(b) statements in the stem stay in the stem when the real options follow as A)–D)", () => {
    const r = parseMcqPages([[filler, "Q1. Consider the statements:", "(a) Cash is an asset.", "(b) Loan is a liability.",
      "Which are correct?", "A) Only (a)", "B) Only (b)", "C) Both", "D) Neither", "Answer: C"]]);
    expect(r.questions[0].stem).toBe("Consider the statements: (a) Cash is an asset. (b) Loan is a liability. Which are correct?");
    expect(r.questions[0].options).toEqual(["Only (a)", "Only (b)", "Both", "Neither"]);
    expect(r.questions[0].answer).toBe("C");
  });
  it("the same when the statements sit on one line and the options on one line", () => {
    const r = parseMcqPages([[filler, "Q1. Consider:", "(a) Cash is an asset (b) Loan is a liability", "A) Only (a) B) Only (b)",
      "C) Both D) Neither", "Answer: D"]]);
    expect(r.questions[0].stem).toBe("Consider: (a) Cash is an asset (b) Loan is a liability");
    expect(r.questions[0].options).toEqual(["Only (a)", "Only (b)", "Both", "Neither"]);
  });
  it("a wrapped option that mentions the next option by its label stays one option", () => {
    const r = parseMcqPages([[filler, "Q1. Pick the right statement.", "(A) Revenue is recognised when earned, as", "explained in (B) below.",
      "(B) Revenue is recognised on receipt.", "(C) Both", "(D) Neither", "Answer: A"]]);
    expect(r.questions[0].options).toEqual(["Revenue is recognised when earned, as explained in (B) below.", "Revenue is recognised on receipt.",
      "Both", "Neither"]);
  });
  it("a reference written in another label style is never a cut, even in the last option", () => {
    const r = parseMcqPages([[filler, "Q1. Pick one.", "A) w", "B) x", "C) y", "D) neither of the above, as said", "in (E) of the rules.",
      "Answer: D"]]);
    expect(r.questions[0].options).toEqual(["w", "x", "y", "neither of the above, as said in (E) of the rules."]);
  });
});

describe("D85a review: a wrapped line that only looks like a label", () => {
  it("an initial such as 'A. K. Sen' wrapping an option stays in that option", () => {
    const r = parseMcqPages([[filler, "Q1. Who chaired the committee?", "A) R. Rao", "B) S. Iyer", "C) M. Das", "D) Committee chaired by",
      "A. K. Sen", "Answer: D"]]);
    expect(r.questions[0].options).toEqual(["R. Rao", "S. Iyer", "M. Das", "Committee chaired by A. K. Sen"]);
    expect(r.questions[0].stem).toBe("Who chaired the committee?");
  });
});
