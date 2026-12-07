// D91: a priced Mock Test shows "Locked · ₹X" and "Buy Mock Test · ₹X" (never Start / Enroll) to visitors and to students
// who do not hold it; a student the server says may take it (my_mock_tests) sees no lock; the owner sees one preview line.
// Display only: the lock itself is the server's (0037 cms_can_take_mock refuses mock_start with 42501).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../public/static/js/learn.js", import.meta.url), "utf8");
const M = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const F = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const OWNER = "11111111-1111-4111-8111-111111111111";

function element(tag = "div") {
  return { tagName: tag.toUpperCase(), kids: [], dataset: {}, textContent: "", className: "", listeners: {}, style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    append(...k) { this.kids.push(...k); }, prepend(...k) { this.kids.unshift(...k); }, replaceChildren() { this.kids = []; },
    setAttribute(k, v) { this[k] = v; }, addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } };
}
const all = (n) => (typeof n === "string" ? [] : [n, ...n.kids.flatMap(all)]);
const texts = (n) => all(n).map((x) => x.textContent).filter(Boolean);
const mocks = [
  { id: M, title: "Auditing Part 72", classification: "exam-wise", durationMinutes: 20, questionCount: 20, free: false, courses: [],
    plans: [{ id: "p1", validityDays: 120, pricePaise: 9900 }] },
  { id: F, title: "Free warm-up", classification: "exam-wise", durationMinutes: 10, questionCount: 5, free: true, courses: [], plans: [] },
];

async function listPage({ session = null, owner = null, mine = [] } = {}) {
  const nodes = Object.fromEntries(["#mocks", "#page-title", "#page-lead", "#message"].map((s) => [s, element()]));
  const rpcs = [];
  const store = { "psu.session": session, "psu.owner": owner };
  vm.runInNewContext(source, { URLSearchParams, setTimeout,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ mocks }) }),
    document: { title: "", body: { dataset: { page: "mock-tests" } }, querySelector: (s) => nodes[s] || element(), createElement: element },
    window: { location: { search: "" } }, localStorage: { getItem: (k) => store[k] ?? null },
    PSU: { rpc: async (name) => { rpcs.push(name); return mine.map((id) => ({ id })); } } });
  for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0));
  return { root: nodes["#mocks"], rpcs };
}

describe("D91 /mock-tests/ paywall labels", () => {
  it("a logged-out visitor sees Locked · ₹99 and Buy Mock Test · ₹99 on the priced test, never Enroll or Start", async () => {
    const { root, rpcs } = await listPage();
    const t = texts(root);
    expect(t).toContain("Locked · ₹99");
    expect(t).toContain("Buy Mock Test · ₹99");
    expect(t).toContain("Free for signed-in students");
    expect(t.join("|")).not.toMatch(/Enroll|Start test|Practice again/);
    expect(rpcs).toEqual([]);                                                    // no session: nothing asked of the Data API
  });
  it("a signed-in student without the test sees the same lock", async () => {
    const { root, rpcs } = await listPage({ session: "s1", mine: [F] });
    expect(rpcs).toEqual(["my_mock_tests"]);
    expect(texts(root)).toContain("Buy Mock Test · ₹99");
  });
  it("a student the server lets take it (bought it) sees no lock", async () => {
    const { root } = await listPage({ session: "s1", mine: [M, F] });
    const t = texts(root);
    expect(t).not.toContain("Locked · ₹99");
    expect(t).not.toContain("Buy Mock Test · ₹99");
  });
  it("the owner sees one preview line and no Buy button", async () => {
    const { root, rpcs } = await listPage({ session: OWNER, owner: OWNER });
    const t = texts(root);
    expect(t).toContain("Owner preview · Students see: Buy Mock Test · ₹99");
    expect(t).not.toContain("Locked · ₹99");
    expect(t.filter((x) => x === "Buy Mock Test · ₹99")).toEqual([]);
    expect(rpcs).toEqual([]);
  });
});
