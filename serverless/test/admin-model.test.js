// Owner CMS page helpers (public/admin/model.js): what the owner types → API payloads.
import { describe, expect, it } from "vitest";
import {
  HOMEPAGE_SLOTS, heroTextPayload, endOfDayIso, examFolderName, examFolderTitle, fileProblem, formatPaise, formatValidity,
  homepageImagePayload, homepagePayload, moved, needsChapter, paperFolders, paperMeta, resourceMeta, rightsPayload, rupeesToPaise,
  topicTitle, typeLabel,
} from "../public/admin/model.js";
import { readFileSync } from "node:fs";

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
    expect([needsChapter("MCQ_PDF"), needsChapter("STUDY_PDF"), needsChapter("SUMMARY_PDF"), needsChapter("MIND_MAP_PDF"), needsChapter("OTHER_PDF")])
      .toEqual([true, true, true, true, false]);
    // RC6.2: MCQ_PDF is a current type (the AAI chapter-wise MCQ e-books), kept apart from notes and previous papers.
    expect([typeLabel("MCQ_PDF"), typeLabel("STUDY_PDF"), typeLabel("MIND_MAP_PDF"), typeLabel("PAPER_PDF")])
      .toEqual(["Chapter-wise MCQs", "Study Material / Notes", "Mind Map", "Previous Paper"]);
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

// D36-1 (migration 0015): the Announcements tab form → API payload; mirrors the server rules.
import { announcementPayload, isoToLocal, localToIso } from "../public/admin/model.js";

describe("announcement payload", () => {
  const base = { title: " AAI JE notified ", kind: "exam_update", shortMessage: " Apply by 30 Nov ", linkUrl: "", priority: "",
    startsAt: "", expiresAt: "" };

  it("trims, defaults priority 0, blank times = null (start now, no end)", () => {
    const { errors, payload } = announcementPayload(base);
    expect(errors).toEqual({});
    expect(payload).toEqual({ title: "AAI JE notified", kind: "exam_update", shortMessage: "Apply by 30 Nov", linkUrl: "",
      priority: 0, startsAt: null, expiresAt: null });
  });

  it.each(["javascript:alert(1)", "http://x.test", "//evil.test", "/\\evil.test", "courses/", "https:///x"])("refuses link %j", (linkUrl) => {
    expect(announcementPayload({ ...base, linkUrl }).errors.linkUrl).toBeTruthy();
  });

  it.each(["/courses/", "/", "https://aai.aero/en/careers"])("accepts link %j", (linkUrl) => {
    expect(announcementPayload({ ...base, linkUrl }).errors.linkUrl).toBeUndefined();
  });

  it("refuses bad kind, priority, empty message and an end before the start", () => {
    expect(announcementPayload({ ...base, kind: "promo" }).errors.kind).toBeTruthy();
    expect(announcementPayload({ ...base, priority: "101" }).errors.priority).toBeTruthy();
    expect(announcementPayload({ ...base, priority: "2.5" }).errors.priority).toBeTruthy();
    expect(announcementPayload({ ...base, shortMessage: "  " }).errors.shortMessage).toBeTruthy();
    expect(announcementPayload({ ...base, startsAt: "2026-10-09T10:00", expiresAt: "2026-10-09T09:00" }).errors.expiresAt).toBeTruthy();
  });

  it("local datetime ↔ ISO round trip", () => {
    const iso = localToIso("2026-10-09T10:30");
    expect(iso).toMatch(/Z$/);
    expect(isoToLocal(iso)).toBe("2026-10-09T10:30");
    expect(localToIso("")).toBeNull();
    expect(localToIso("not a date")).toBeUndefined();
  });
});

// REQ-ANALYTICS-01 (D38): Analytics tab date presets and custom ranges (the server re-checks the 366-day bound).
import { analyticsCustom, analyticsPreset } from "../public/admin/model.js";

describe("analytics date ranges", () => {
  const now = new Date(2026, 9, 10, 15, 0);   // 10 Oct 2026, local time
  it.each([
    ["today", "2026-10-10", "2026-10-10"], ["yesterday", "2026-10-09", "2026-10-09"],
    ["7", "2026-10-04", "2026-10-10"], ["30", "2026-09-11", "2026-10-10"],
  ])("%s → %s .. %s", (preset, from, to) => {
    expect(analyticsPreset(preset, now)).toEqual({ from, to });
  });
  it("custom range: both dates, ordered, at most 366 days", () => {
    expect(analyticsCustom("2026-01-01", "2026-12-31")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(analyticsCustom("", "2026-10-10").error).toMatch(/both dates/);
    expect(analyticsCustom("2026-10-10", "2026-10-01").error).toMatch(/on or before/);
    expect(analyticsCustom("2025-01-01", "2026-10-10").error).toMatch(/366/);
  });
});

// F2 (2026-10-22): the CMS writes the exact titles the public Model Question Sets pages read (D42-4).
describe("examination folders and topics", () => {
  it("composes the folder title with the em dash; trims; refuses an empty or over-long exam name", () => {
    expect(examFolderTitle("  NMDC Executive ")).toBe("Model Question Sets — NMDC Executive");
    expect(examFolderTitle("")).toBeNull();
    expect(examFolderTitle("x".repeat(119))).toBeNull(); // the whole title must fit 140 characters
  });
  it("reads the exam back from any accepted separator; other subjects are not folders", () => {
    expect(examFolderName("Model Question Sets — NMDC")).toBe("NMDC");
    expect(examFolderName("Model Question Sets - NMDC")).toBe("NMDC");
    expect(examFolderName("Model Question Sets")).toBe("AAI Junior Executive");
    expect(examFolderName("Model Question Sets 2024")).toBeNull();
    expect(examFolderName("Financial Accounting")).toBeNull();
  });
  it("composes 'Topic N — Title' for whole numbers 1–999 only", () => {
    expect(topicTitle("7", " Overheads ")).toBe("Topic 7 — Overheads");
    expect(topicTitle("0", "x")).toBeNull();
    expect(topicTitle("2.5", "x")).toBeNull();
    expect(topicTitle("3", " ")).toBeNull();
  });
});

// D48: the Homepage tab. Defaults must match the shipped homepage, or the owner would be shown the wrong "original".
describe("homepage slots", () => {
  const home = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const card = (slot) => { const c = home.slice(home.indexOf(`data-module="${slot}"`)); return c.slice(0, c.indexOf("</li>")); };
  it("D51: the banner's shipped wording matches the page, and its payload sends only what the owner typed", () => {
    for (const [place, text] of Object.entries(HOMEPAGE_SLOTS[0].text)) expect(home, place).toContain(`data-hero-text="${place}">${text}<`);
    expect(heroTextPayload({ line1: "  New  ", tag1: "" })).toEqual({ errors: {}, payload: { heroText: { line1: "New" } } });
    expect(heroTextPayload({}).payload).toEqual({ heroText: null });
    expect(heroTextPayload({ line2: "x".repeat(40) }).errors).toEqual({});
    expect(Object.keys(heroTextPayload({ line2: "x".repeat(41) }).errors)).toEqual(["line2"]);
  });

  it("the five slots, in page order, with the shipped wording, status, artwork and link", () => {
    expect(HOMEPAGE_SLOTS.map((s) => s.slot)).toEqual(["hero", "model-question-sets", "previous-papers", "study-material", "mock-tests"]);
    expect(home).toContain(`src="${HOMEPAGE_SLOTS[0].image}"`);
    for (const s of HOMEPAGE_SLOTS.slice(1)) {
      const c = card(s.slot);
      expect(c, s.slot).toContain(`<span class="promo-title">${s.title.replaceAll("&", "&amp;")}</span>`);
      expect(c, s.slot).toContain(`<span class="promo-sub">${s.subtitle}</span>`);
      expect(c, s.slot).toContain(`src="${s.image}"`);
      expect(c, s.slot).toContain(s.availability === "available" ? "promo-badge-live" : "promo-badge-soon");
    }
  });
  it("text edits: empty = original wording (null); limits; status '' = as shipped", () => {
    expect(homepagePayload({ title: " Papers ", subtitle: "", availability: "available" }, "previous-papers"))
      .toEqual({ errors: {}, payload: { title: "Papers", subtitle: null, availability: "available" } });
    expect(homepagePayload({ title: "", subtitle: "", availability: "" }, "mock-tests").payload)
      .toEqual({ title: null, subtitle: null, availability: null });
    expect(Object.keys(homepagePayload({ title: "x".repeat(61), subtitle: "y".repeat(201), availability: "live" }, "mock-tests").errors))
      .toEqual(["title", "subtitle", "availability"]);
  });
  it("image upload: an image file and a description are required", () => {
    expect(homepageImagePayload({ imageAlt: " Banner " }, { name: "b.webp", size: 1000 })).toEqual({ errors: {}, imageAlt: "Banner" });
    expect(Object.keys(homepageImagePayload({ imageAlt: "" }, null).errors)).toEqual(["file", "imageAlt"]);
    expect(Object.keys(homepageImagePayload({ imageAlt: "x".repeat(251) }, { name: "b.gif", size: 10 }).errors)).toEqual(["file", "imageAlt"]);
  });
});

// D85 (0034): owner view of Previous Papers subjects.
describe("paperFolders", () => {
  const paper = (id, subjectId, state = "draft") => ({ id, kind: "PAPER_PDF", title: id, state, paper: { subjectId } });
  it("orders subjects, files papers (archived last), and puts papers of an unknown subject in the default", () => {
    const catalog = {
      paperSubjects: [{ id: "n", title: "NMDC", sortOrder: 2 }, { id: "g", title: "General", sortOrder: 0, isDefault: true }],
      assets: [paper("b", "n"), paper("a", "n", "archived"), paper("c", "gone"), paper("d", "g"), { id: "s", kind: "STUDY_PDF" }],
    };
    expect(paperFolders(catalog).map((f) => [f.title, f.papers.map((p) => p.id)])).toEqual([["General", ["c", "d"]], ["NMDC", ["b", "a"]]]);
  });
  it("before migration 0034 every paper lists under one built-in General folder", () => {
    const [only, ...rest] = paperFolders({ assets: [paper("x", undefined)] });
    expect([only.title, only.builtIn, only.papers.map((p) => p.id), rest]).toEqual(["General", true, ["x"], []]);
  });
});
