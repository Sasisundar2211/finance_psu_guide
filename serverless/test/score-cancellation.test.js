import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const read = p => readFileSync(new URL(`../public/${p}`, import.meta.url), "utf8");
const source = read("static/js/learn.js");
const id = "44444444-4444-4444-8444-444444444444";
function element() {
  return { kids: [], dataset: {}, textContent: "", append(...kids) { this.kids.push(...kids); } };
}
function text(node) { return typeof node === "string" ? node : node.textContent + node.kids.map(text).join(" "); }
async function finishedAttempt(resultVisible) {
  const nodes = Object.fromEntries(["#attempt", "#page-title", "#message"].map(id => [id, element()]));
  const rpc = async () => ({ status: "submitted", mock: { id, title: "Practice" },
    submittedAt: "2026-11-09T00:00:00Z", resultVisible, solutionsVisible: false,
    score: 98765, maxScore: 99999, correct: 98, wrong: 1, unanswered: 0 });
  vm.runInNewContext(source, { URLSearchParams, document: { body: { dataset: { page: "mock-attempt" } },
    querySelector: s => nodes[s], createElement: element }, window: { location: { search: `?id=${id}` } },
    localStorage: { getItem: () => "session" }, PSU: { rpc } });
  await new Promise(resolve => setTimeout(resolve, 0));
  return text(nodes["#attempt"]);
}
describe("client cancellation of score tracking", () => {
  it.each([true, false])("keeps submission confirmation without marks or future result promises (%s)", async visible => {
    const body = await finishedAttempt(visible);
    expect(body).toContain("Your answers are saved.");
    expect(body).not.toMatch(/Score:|98765|99999|correct|wrong|results will/i);
  });
  it("removes the score-history surface while keeping course access and attempt controls", () => {
    expect(source).not.toMatch(/Your attempts|a\.score|r\.score|marks\(/);
    expect(source).toContain('api.rpc("mock_start"');
    expect(source).toContain('async "my-courses"');
  });
  it("withdraws score/progress and automatic-scoring marketing", () => {
    for (const file of ["index.html", "accounts/signup/index.html", "mock-tests/index.html"])
      expect(read(file)).not.toMatch(/score tracking|track your progress|automatic scoring|scored when you submit/i);
    expect(read("admin/ui/students.js")).not.toContain("row('Course progress'");
  });
});

// 2026-11-28 audit: the server rounds remainingSeconds up and the client starts its clock after the response, so a submit fired
// at local 0 always reached mock_submit after deadline_at and its answers were dropped. The auto-submit must fire early.
describe("mock auto-submit lands before the server deadline", () => {
  it("auto-submits a few seconds before the local clock reaches 0, after the final checkpoint", () => {
    const auto = Number(/const AUTO_SUBMIT_S = (\d+);/.exec(source)?.[1]);
    const final = Number(/const FINAL_CHECKPOINT_S = (\d+);/.exec(source)?.[1]);
    expect(auto).toBeGreaterThanOrEqual(2);
    expect(auto).toBeLessThan(final);
    expect(source).toContain("if (s <= AUTO_SUBMIT_S) submit();");
    expect(source).not.toContain("if (s === 0) submit();");
  });
});
