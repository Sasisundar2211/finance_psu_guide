// D90: /buy/ says exactly what a payment unlocks before the Pay button: the item type, its exact title, where it sits,
// what it includes (a subject's chapters, a chapter's documents, or one PDF), access and price. Display only: the order
// is created by the server from the price id (startCheckout is unchanged).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../public/static/js/learn.js", import.meta.url), "utf8");
const S = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PRICE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function element(tag = "div") {
  return { tagName: tag.toUpperCase(), kids: [], dataset: {}, textContent: "", className: "", listeners: {},
    append(...k) { this.kids.push(...k); }, setAttribute(k, v) { this[k] = v; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } };
}
const all = (n) => (typeof n === "string" ? [] : [n, ...n.kids.flatMap(all)]);
const texts = (n) => all(n).map((x) => x.textContent).filter(Boolean);

const catalog = [
  { id: "d1", kind: "SUMMARY_PDF", title: "Lease notes", chapterId: CH, chapterTitle: "finance", subjectId: S, subjectTitle: "Accounting" },
  { id: "d2", kind: "MCQ_PDF", title: "Lease MCQs", chapterId: CH, chapterTitle: "finance", subjectId: S, subjectTitle: "Accounting" },
  { id: "d3", kind: "MIND_MAP_PDF", title: "Ratios map", chapterId: "ch2", chapterTitle: "ratios", subjectId: S, subjectTitle: "Accounting" },
  { id: "p1", kind: "PAPER_PDF", title: "2019 paper", paper: { company: "AAI", roleOrExam: "Junior Executive", year: 2019 } },
];

async function buyPage(price) {
  const nodes = Object.fromEntries(["#buy", "#page-title", "#page-lead", "#message"].map((s) => [s, element()]));
  const fetched = [];
  const fetch = async (url) => {
    fetched.push(url);
    const body = url === "/api/prices" ? { prices: [{ id: PRICE, validityDays: 365, ...price }], free: [] } : catalog;
    return { ok: true, json: async () => body };
  };
  vm.runInNewContext(source, { URLSearchParams, setTimeout, fetch, document: { title: "", body: { dataset: { page: "buy" } },
    querySelector: (s) => nodes[s] || element(), createElement: element },
    window: { location: { search: `?price=${PRICE}` } }, localStorage: { getItem: () => "session" }, PSU: {} });
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
  return { root: nodes["#buy"], fetched };
}

describe("D90 /buy/ What you are buying", () => {
  it("a subject lists its published chapters with document counts, access and the exact price", async () => {
    const { root, fetched } = await buyPage({ kind: "subject", targetId: S, pricePaise: 100000, title: "Accounting" });
    expect(fetched.sort()).toEqual(["/api/catalog", "/api/prices"]);
    const t = texts(root);
    for (const x of ["What you are buying", "Full Subject", "Accounting", "All 2 published chapters (3 documents):", "finance: 2 documents",
      "ratios: 1 document", "1 year from payment, read on this website", "₹1,000", "Pay ₹1,000"]) expect(t).toContain(x);
    expect(t.indexOf("What you are buying")).toBeLessThan(t.indexOf("Pay ₹1,000"));
  });
  it("a chapter names its subject and lists each document in it", async () => {
    const { root } = await buyPage({ kind: "chapter", targetId: CH, pricePaise: 100, title: "finance" });
    const t = texts(root);
    for (const x of ["Full Chapter", "finance", "In Accounting", "All 2 documents in this chapter:", "Lease notes (Summary notes)", "Lease MCQs (MCQs)", "₹1"]) expect(t).toContain(x);
    expect(t).not.toContain("Ratios map (Mind map)");
  });
  it("a single file says one protected PDF and shows Subject › Chapter", async () => {
    const { root } = await buyPage({ kind: "asset", targetId: "d1", pricePaise: 900, title: "Lease notes" });
    const t = texts(root);
    for (const x of ["Single Document", "Lease notes", "In Accounting › finance", "1 PDF document (in-site protected reader)", "₹9"]) expect(t).toContain(x);
  });
  it("a previous paper is labelled as one", async () => {
    const { root } = await buyPage({ kind: "asset", targetId: "p1", pricePaise: 4900, title: "2019 paper" });
    const t = texts(root);
    for (const x of ["Previous Paper", "AAI · Junior Executive · 2019", "1 PDF document (in-site protected reader)"]) expect(t).toContain(x);
  });
});
