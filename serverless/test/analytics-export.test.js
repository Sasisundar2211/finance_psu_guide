// D68: owner analytics CSV / PDF export — escaping, formula protection, missing data, date selection, suppression.
import { describe, expect, it } from "vitest";
import { analyticsCustom, analyticsPreset } from "../public/admin/model.js";
import { csvCell, exportRows, reportCsv } from "../public/admin/ui/analytics.js";

// RFC 4180 reader: what Excel / Google Sheets do with the file (BOM stripped, quoted fields, CRLF rows).
function parseCsv(text) {
  expect(text.charCodeAt(0)).toBe(0xfeff);
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 1; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\r" && text[i + 1] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; i++; }
    else cell += ch;
  }
  return rows;
}

const full = () => ({
  collectionEnabled: true, collection: { hasEvents: true },
  kpis: { visitorsToday: 12, visitors7: 80, visitors30: 300, activeToday: 4, registrationsToday: 2, verifiedStudents: 41 },
  traffic: { pageViews: 500, uniqueSessions: 120, returningPct: 35, topPages: [], devices: [], referrers: [] },
  users: { registrations: 9, verified: 7, unverified: 2, dau: 4, wau: 15, mau: 40, withCourseAccess: 30, withMockActivity: 6 },
  content: { courseViews: 90, resourceOpens: 70, blogViews: 5, topChapters: [],
    topCourses: [{ title: '=HYPERLINK("http://x","click")', views: 50 }, { title: 'AAI, "Finance" bundle', views: 20 }],
    topResources: [{ title: "Chapter 1\nRatios", opens: 11 }],
    catalogue: { publishedCourses: 3, chapters: 20, publishedResources: 40, publishedMocks: 2, publishedPractice: 300, publishedPosts: 4 } },
  learning: { practiceStarts: 33, mockStarts: 8, mockCompletions: 6 },
  payments: { checkoutStarts: 3, verifiedOrders: 1, revenuePaise: 49900 },
  reviews: { received: 1, total: 5, pending: 1 }, feedback: { received: 2, total: 9, unresolved: 3 },
  series: [{ day: "2026-11-13", registrations: 2, mockStarts: 1, mockCompletions: 1, pageViews: 60, activeUsers: 4 }],
  demographics: {
    age: { buckets: [{ k: "21_25", n: 9 }], suppressedBuckets: 2, answered: 12 },
    employment: { buckets: [], suppressedBuckets: 3 },
    examInterest: { buckets: [], suppressedBuckets: 0 },
  },
});
const RANGE = { from: "2026-11-13", to: "2026-11-13" };
const find = (rows, section, metric) => rows.find((r) => r[0] === section && r[1] === metric)?.[2];

describe("CSV cells: RFC 4180 quoting", () => {
  it("quotes every cell and doubles embedded quotes; commas and newlines survive", () => {
    expect(csvCell('AAI, "Finance"')).toBe('"AAI, ""Finance"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(42)).toBe('"42"');
  });

  it("keeps ordinary values unchanged (numbers, ₹, em dash, dates)", () => {
    for (const v of ["0", "49900", "₹499.00", "—", "2026-11-13", "Not collected"]) expect(csvCell(v)).toBe(`"${v}"`);
  });
});

describe("CSV cells: spreadsheet formula protection (OWASP)", () => {
  it.each(["=1+1", "+1", "-1+2", "@SUM(A1)", " =cmd", "\t=1", "\r=1", "\tplain", "\rplain", '=HYPERLINK("http://x")'])(
    "%j is forced to text with a leading apostrophe", (v) => {
      expect(csvCell(v).startsWith(`"'`)).toBe(true);
    });

  it("an untrusted course title cannot become a formula in the downloaded file", () => {
    const rows = parseCsv(reportCsv(exportRows(full(), RANGE)));
    const titles = rows.filter((r) => r[0] === "Top courses").map((r) => r[1]);
    expect(titles).toEqual(["'=HYPERLINK(\"http://x\",\"click\")", 'AAI, "Finance" bundle']);
  });
});

describe("the CSV file opens as the same table in Excel and Google Sheets", () => {
  it("UTF-8 BOM, CRLF rows, trailing CRLF, three columns, reads back to the report rows", () => {
    const rows = exportRows(full(), RANGE);
    const text = reportCsv(rows);
    expect(text.startsWith("﻿")).toBe(true);
    expect(text.endsWith("\r\n")).toBe(true);
    expect(text.replace(/"[^"]*"/g, "").includes("\n\n")).toBe(false);
    const back = parseCsv(text);
    expect(back.every((r) => r.length === 3)).toBe(true);
    expect(back).toEqual(rows.map((r) => r.map((v) => (/^[\t\r\n ]*[=+@-]|^[\t\r]/.test(v) ? `'${v}` : v))));
    expect(back.find((r) => r[0] === "Top study resources")[1]).toBe("Chapter 1\nRatios");
  });
});

describe("report figures", () => {
  it("header carries the selected dates and the columns", () => {
    const rows = exportRows(full(), RANGE);
    expect(rows[0][0]).toBe("Finance PSU Guide — Analytics report");
    expect([rows[1], rows[2]]).toEqual([["From", "2026-11-13", ""], ["To", "2026-11-13", ""]]);
    expect(rows.find((r) => r[0] === "Section")).toEqual(["Section", "Metric", "Value"]);
  });

  it("exports the server's figures unchanged", () => {
    const rows = exportRows(full(), RANGE);
    expect(find(rows, "Overview", "Visitors today")).toBe("12");
    expect(find(rows, "Overview", "Total verified students")).toBe("41");
    expect(find(rows, "Daily: 2026-11-13", "Registrations")).toBe("2");
    expect(find(rows, "Payments", "Verified revenue (INR)")).toBe("₹499");
    expect(find(rows, "Content", "Published courses")).toBe("3");
  });

  it("D92: while collection is off, event rows are left out (one status line), record-based figures still show", () => {
    const d = { ...full(), collectionEnabled: false, collection: { hasEvents: false } };
    const rows = exportRows(d, RANGE);
    expect(rows.flat()).not.toContain("Not collected");
    expect(find(rows, "Overview", "Visitors today")).toBeUndefined();
    expect(rows.some((r) => r[0] === "Traffic")).toBe(false);
    expect(find(rows, "Daily: 2026-11-13", "Page views")).toBeUndefined();
    expect(rows.some((r) => r[0] === "Top courses" || r[0] === "Top study resources")).toBe(false);   // views/opens are events
    expect(find(rows, "Daily: 2026-11-13", "Registrations")).toBe("2");
    expect(find(rows, "Overview", "New registrations today")).toBe("2");
    expect(rows[4]).toEqual(["Website traffic", "Not collected yet (D38 consent switch off)", ""]);
  });

  it("D92: summary groups export live totals with ₹ in Indian grouping; unknown values are '—'", () => {
    const d = { ...full(), summary: { students: 120, verified: 100, newInRange: 3, payingStudents: 7,
      activePaid: { courses: 2, items: 5, mocks: 1 }, ordersAllTime: 9, revenueAllTimePaise: 12345600,
      pillars: { studyResources: 40, previousPapers: 12, modelQuestionSets: 6, mockTests: 2 } } };
    const rows = exportRows(d, RANGE);
    expect(find(rows, "Users", "Registered students")).toBe("120");
    expect(find(rows, "Users", "Unverified")).toBe("20");
    expect(find(rows, "Users", "Paying students (active paid access)")).toBe("7");
    expect(find(rows, "Revenue & orders", "Total revenue (all time)")).toBe("₹1,23,456");
    expect(find(rows, "Revenue & orders", "Active paid bundles / items")).toBe("8");
    expect(find(rows, "Content & learning", "Previous Papers published")).toBe("12");
    expect(find(rows, "Content & learning", "Feedback not yet resolved")).toBe("3");
    expect(find(exportRows(full(), RANGE), "Users", "Registered students")).toBe("—");   // older server: no summary
  });
});

describe("missing data never throws and is never invented", () => {
  it("a response with sections absent exports '—' rather than failing", () => {
    const rows = exportRows({ collectionEnabled: false }, RANGE);
    expect(find(rows, "Overview", "Total verified students")).toBe("—");
    expect(find(rows, "Payments", "Verified revenue (INR)")).toBe("—");
    expect(find(rows, "Age bracket", "No publishable groups")).toBe("No data yet");
    expect(rows.some((r) => r[0].startsWith("Daily:"))).toBe(false);
    expect(() => reportCsv(rows)).not.toThrow();
  });

  it("null revenue is '—', zero revenue is ₹0", () => {
    const zero = full(); zero.payments.revenuePaise = 0;
    const none = full(); none.payments.revenuePaise = null;
    expect(find(exportRows(zero, RANGE), "Payments", "Verified revenue (INR)")).toBe("₹0");
    expect(find(exportRows(none, RANGE), "Payments", "Verified revenue (INR)")).toBe("—");
  });
});

describe("privacy: suppressed demographic groups are never exposed", () => {
  it("only server-published buckets carry values; suppressed groups are a count with no values", () => {
    const rows = exportRows(full(), RANGE);
    const age = rows.filter((r) => r[0] === "Age bracket");
    expect(age).toEqual([["Age bracket", age[0][1], "9"], ["Age bracket", "Suppressed groups (no values exported)", "2"]]);
    const emp = rows.filter((r) => r[0] === "Employment status");
    expect(emp).toEqual([["Employment status", "No publishable groups", "Groups under 5 hidden"],
      ["Employment status", "Suppressed groups (no values exported)", "3"]]);
  });

  it("no identity, e-mail, phone, PIN, review or feedback text fields are read", () => {
    const d = full();
    Object.assign(d, { students: [{ email: "x@example.com", mobile: "+919876543210", pinCode: "600001" }],
      reviews: { ...d.reviews, items: [{ body: "secret review" }] }, feedback: { ...d.feedback, items: [{ message: "secret note" }] } });
    const text = reportCsv(exportRows(d, RANGE));
    for (const leak of ["x@example.com", "9876543210", "600001", "secret review", "secret note"]) expect(text).not.toContain(leak);
  });
});

describe("date selection feeds the export", () => {
  const now = new Date(2026, 10, 13, 12, 0, 0);   // 13 Nov 2026, local noon
  it.each([
    ["today", "2026-11-13", "2026-11-13"], ["yesterday", "2026-11-12", "2026-11-12"],
    ["7", "2026-11-07", "2026-11-13"], ["30", "2026-10-15", "2026-11-13"],
  ])("preset %s → %s to %s in the report header", (preset, from, to) => {
    const range = analyticsPreset(preset, now);
    expect(range).toEqual({ from, to });
    const rows = exportRows(full(), range);
    expect([rows[1][1], rows[2][1]]).toEqual([from, to]);
  });

  it("custom range is used as given; invalid ranges never reach the export", () => {
    expect(exportRows(full(), analyticsCustom("2026-10-01", "2026-10-31")).slice(1, 3))
      .toEqual([["From", "2026-10-01", ""], ["To", "2026-10-31", ""]]);
    expect(analyticsCustom("2026-11-13", "2026-11-01").error).toBeTruthy();
    expect(analyticsCustom("2025-01-01", "2026-11-13").error).toBeTruthy();
  });

  it("one daily section per day of the selected range, in server order", () => {
    const d = full();
    d.series = ["2026-11-11", "2026-11-12", "2026-11-13"].map((day) => ({ day, registrations: 1, mockStarts: 0, mockCompletions: 0, pageViews: 3, activeUsers: 1 }));
    const days = [...new Set(exportRows(d, { from: "2026-11-11", to: "2026-11-13" }).filter((r) => r[0].startsWith("Daily:")).map((r) => r[0]))];
    expect(days).toEqual(["Daily: 2026-11-11", "Daily: 2026-11-12", "Daily: 2026-11-13"]);
  });
});
