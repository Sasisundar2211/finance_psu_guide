// Bulk question import (client mock-test requirement 2026-10-05): dry run, validation identical to the
// one-question form, rejected rows reported with reasons, duplicates skipped, nothing invented.
import { describe, expect, it } from "vitest";
import { mcqPayload, mockQuestionPayload } from "../public/admin/model.js";
import { MAX_ROWS, checkImport, correctPosition, mapHeader, parseCsv } from "../public/admin/question-import.js";

const H = "question,option_a,option_b,option_c,option_d,correct,explanation";

describe("CSV parsing (Excel exports)", () => {
  it("quotes, embedded commas, doubled quotes, line breaks, BOM and CRLF", () => {
    const csv = '﻿question,a,b\r\n"What is 2,000 + 1?","2,001","say ""2001""\nexactly"\r\n\r\nplain,x,y\r\n';
    expect(parseCsv(csv)).toEqual([["question", "a", "b"], ["What is 2,000 + 1?", "2,001", 'say "2001"\nexactly'], ["plain", "x", "y"]]);
  });
  it("an unterminated quote is an error, not a guess", () => {
    expect(() => parseCsv('question,a\n"open,x')).toThrow(/closing "/);
  });
});

describe("header mapping", () => {
  it("accepts option_a / A / option 1 forms and reports unknown columns", () => {
    const { map, missing } = mapHeader(["Question", "A", "option_b", "Option 3", "Correct", "Explanation", "Topic"]);
    expect(missing).toEqual([]);
    expect(map.options).toEqual([1, 2, 3]);
    expect(map.ignored).toEqual(["Topic"]);
  });
  it("names every missing required column", () => {
    expect(mapHeader(["stem", "a"]).missing).toEqual(["correct", "at least two option columns (A, B, …)"]);
  });
  it.each([["B", 1], ["b", 1], ["2", 1], ["Option D", 3], [" f ", 5], ["G", null], ["7", null], ["", null], ["B and C", null]])(
    "correct %j → %j", (raw, pos) => expect(correctPosition(raw)).toBe(pos));
});

describe("dry run", () => {
  it("accepts valid rows with exactly the form's payload (practice and mock)", () => {
    const csv = `${H}\n"Which is a debit balance?",Capital,Drawings,Sales,Creditors,B,"Drawings reduce capital."`;
    const practice = checkImport(csv, { kind: "practice", chapterId: "ch-1" });
    expect(practice.accepted).toEqual([{ line: 2, payload: mcqPayload({ chapterId: "ch-1", stem: "Which is a debit balance?",
      options: ["Capital", "Drawings", "Sales", "Creditors"], correctIndex: 1, explanation: "Drawings reduce capital." }).payload }]);
    const mock = checkImport(csv, { kind: "mock" });
    expect(mock.accepted[0].payload).toEqual(mockQuestionPayload({ stem: "Which is a debit balance?",
      options: ["Capital", "Drawings", "Sales", "Creditors"], correctIndex: 1, explanation: "Drawings reduce capital." }).payload);
  });

  it("a blank option column is dropped and the correct answer follows its option", () => {
    const r = checkImport(`${H}\nQ1,Alpha,,Gamma,Delta,C,why`, { kind: "mock" });
    expect(r.accepted[0].payload.options).toEqual(["Alpha", "Gamma", "Delta"]);
    expect(r.accepted[0].payload.correctIndex).toBe(1);
  });

  it("rejects malformed rows with a reason per line and writes nothing for them", () => {
    const csv = [H,
      "Good,a,b,,,A,ok",
      ",a,b,,,A,no question",
      "One option,a,,,,A,x",
      "Bad key,a,b,c,d,E,x",
      "Empty key,a,b,,,C,x",
      "No key,a,b,c,d,,x",
      "Practice needs why,a,b,c,d,A,"].join("\n");
    const r = checkImport(csv, { kind: "practice", chapterId: "c" });
    expect(r.accepted.map((x) => x.line)).toEqual([2]);
    expect(r.rejected.map((x) => x.line)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(r.rejected.find((x) => x.line === 5).reasons.join(" ")).toMatch(/empty option/);
    expect(r.rejected.find((x) => x.line === 7).reasons.join(" ")).toMatch(/A–F/);
    expect(r.rejected.find((x) => x.line === 8).reasons.join(" ")).toMatch(/explanation/);
    expect(checkImport(csv, { kind: "mock" }).rejected.map((x) => x.line)).toEqual([3, 4, 5, 6, 7]);  // explanation optional
  });

  it("skips repeats inside the file and questions already present (idempotent re-import)", () => {
    const csv = `${H}\nSame,a,b,,,A,x\n" same ",A,B,,,A,y\nOther,a,b,,,B,z`;
    const r = checkImport(csv, { kind: "mock", existing: [{ stem: "Other", options: ["a", "b"] }] });
    expect(r.accepted.map((x) => x.line)).toEqual([2]);
    expect(r.skipped.map((x) => x.line)).toEqual([3, 4]);
  });

  it("reports structural problems instead of guessing", () => {
    expect(checkImport("", { kind: "mock" }).error).toMatch(/header row/);
    expect(checkImport("question,a,b\nQ,x,y", { kind: "mock" }).error).toMatch(/correct/);
    const big = [H, ...Array.from({ length: MAX_ROWS + 1 }, (_, i) => `Q${i},a,b,,,A,x`)].join("\n");
    expect(checkImport(big, { kind: "mock" }).error).toMatch(/At most 500/);
    expect(checkImport(`${H},Topic\nQ,a,b,,,A,x,Ledger`, { kind: "mock" }).ignored).toEqual(["Topic"]);
  });

  it("never alters the supplied wording beyond trimming", () => {
    const r = checkImport(`${H}\n"  Is  ₹1,00,000 = 1 lakh?  ",Yes,No,,,A,"  Indian numbering.  "`, { kind: "mock" });
    expect(r.accepted[0].payload).toEqual({ stem: "Is  ₹1,00,000 = 1 lakh?", options: ["Yes", "No"], correctIndex: 0, explanation: "Indian numbering." });
  });
});
