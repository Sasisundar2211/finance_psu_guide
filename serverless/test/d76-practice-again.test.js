// D76-2: after submitting, each answer is marked right or wrong with its explanation (when the test's rules show
// solutions), and "Practice again" starts a fresh attempt whenever the server allows one. No score is ever shown
// (score tracking cancelled 9 Nov 2026; test/score-cancellation.test.js).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../public/static/js/learn.js", import.meta.url), "utf8");
const ID = "44444444-4444-4444-8444-444444444444";
const NEW = "55555555-5555-4555-8555-555555555555";

function element(tag = "div") {
  return { tagName: tag.toUpperCase(), kids: [], dataset: {}, textContent: "", className: "", listeners: {}, disabled: false,
    append(...k) { this.kids.push(...k); }, setAttribute(k, v) { this[k] = v; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } };
}
const text = (n) => (typeof n === "string" ? n : n.textContent + n.kids.map(text).join(" "));
const all = (n) => (typeof n === "string" ? [] : [n, ...n.kids.flatMap(all)]);

async function result({ review, detail }) {
  const nodes = Object.fromEntries(["#attempt", "#page-title", "#message"].map((s) => [s, element()]));
  const calls = [];
  const location = { search: `?id=${ID}`, assign(u) { this.to = u; } };
  const rpc = async (fn, args) => {
    calls.push([fn, args]);
    if (fn === "mock_attempt") return { status: "submitted", mock: { id: ID, title: "Auditing" }, submittedAt: "2026-11-30T00:00:00Z",
      resultVisible: true, solutionsVisible: Boolean(review), review, score: 98765, maxScore: 99999, correct: 1, wrong: 1, unanswered: 1 };
    if (fn === "mock_test_detail") return detail;
    if (fn === "mock_start") return { attemptId: NEW };
    throw new Error(fn);
  };
  vm.runInNewContext(source, { URLSearchParams, setTimeout, document: { body: { dataset: { page: "mock-attempt" } }, querySelector: (s) => nodes[s], createElement: element },
    window: { location }, localStorage: { getItem: () => "session" }, PSU: { rpc } });
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
  return { root: nodes["#attempt"], calls, location };
}

const REVIEW = [
  { id: "q1", stem: "Planning an audit is SA", options: ["300", "315"], correctIndex: 0, yourAnswer: 0, explanation: "SA 300 is planning." },
  { id: "q2", stem: "Materiality is SA", options: ["320", "330"], correctIndex: 0, yourAnswer: 1, explanation: "SA 320." },
  { id: "q3", stem: "Fraud is SA", options: ["240", "250"], correctIndex: 0, yourAnswer: null, explanation: "" },
];
const OPEN = { access: true, attempts: [{ status: "submitted" }], maxAttempts: null, attemptsUsed: 3 };

describe("D76-2 answers marked right or wrong, no score", () => {
  it("marks each question Correct / Wrong / Not answered, shows the right option and the explanation", async () => {
    const { root } = await result({ review: REVIEW, detail: OPEN });
    const items = all(root).filter((n) => n.dataset.verdict);
    expect(items.map((n) => n.dataset.verdict)).toEqual(["correct", "wrong", "not-answered"]);
    const body = text(root);
    expect(body).toContain("A. 320 ✓ correct");
    expect(body).toContain("B. 330 ✗ your answer");
    expect(body).toContain("SA 300 is planning.");
    expect(body).not.toMatch(/98765|99999|Score|marks/i);
  });
});

describe("D76-2 Practice again", () => {
  const again = (root) => all(root).find((n) => n.dataset && "practiceAgain" in n.dataset);
  it("offers a fresh attempt (unlimited) and starts it with mock_start", async () => {
    const { root, calls, location } = await result({ review: REVIEW, detail: OPEN });
    const b = again(root);
    expect(b.textContent).toBe("Practice again");
    expect(text(root)).toContain("Fresh attempt, unlimited retakes");
    await b.listeners.click[0]();
    expect(calls.filter(([f]) => f === "mock_start")).toEqual([["mock_start", { p_mock: ID }]]);
    expect(location.to).toBe(`/mock-tests/attempt/?id=${NEW}`);
  });
  it("counts down when attempts are limited, and says so when they are used up", async () => {
    expect(text((await result({ review: REVIEW, detail: { ...OPEN, maxAttempts: 5, attemptsUsed: 3 } })).root)).toContain("2 left");
    const { root } = await result({ review: REVIEW, detail: { ...OPEN, maxAttempts: 3, attemptsUsed: 3 } });
    expect(again(root)).toBeUndefined();
    expect(text(root)).toContain("You have used all 3 attempts for this test.");
  });
  it("is not offered without access or while another attempt is running", async () => {
    for (const detail of [{ ...OPEN, access: false }, { ...OPEN, attempts: [{ status: "running" }] }, null]) {
      expect(again((await result({ review: null, detail })).root)).toBeUndefined();
    }
  });
});
