// REQ-ANALYTICS-01 / D38: Worker side of owner analytics, moderation, public reviews and the opted-in usage
// beacon. Real adapters + router + service; only the network edges are stubbed (Neon Auth get-session, SQL, edge
// cache). The database rules are proven in db/tests/test_0017_owner_analytics.py; the owner gate (anonymous 401,
// student 403, cross-site 403) for the three owner routes is in cms-learn-api.test.js (OWNER_ROUTES).
import { describe, expect, it, vi } from "vitest";
import { analyticsBatch, analyticsRange } from "../lib/analytics.mjs";
import { handleCms } from "../lib/cms/handler.js";

const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const C = "66666666-6666-4666-8666-666666666666";
const SID = "0f8b2f3e-6f1a-4c2b-9d3e-1a2b3c4d5e6f";
const SESSION = { user: { id: U }, session: { id: S, userId: U } };

function setup({ results = {}, analytics = true, cache } = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U : {};
    if (r instanceof Error) throw r;
    return [{ r: typeof r === "function" ? r(params) : r }];
  });
  const env = { CMS_BUCKET: {}, CMS_R2_PREFIX: "dev", ANALYTICS_COLLECTION: analytics ? "on" : "off" };
  const deps = { sql, fetchSession: vi.fn(async () => SESSION), cache, waitUntil: () => {} };
  const send = (path, { method = "GET", body, type, nonce = N, origin = ORIGIN, headers: extra = {} } = {}) => {
    const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig", ...extra });
    if (nonce) headers.set("x-psu-session", nonce);
    if (origin) headers.set("origin", origin);
    if (type) headers.set("content-type", type);
    return handleCms(new Request(ORIGIN + path, { method, headers, body }), env, deps);
  };
  return { calls, send, fns: () => calls.map((c) => c.fn), params: (fn) => calls.find((c) => c.fn === fn)?.params };
}
const dbErr = (code, message = "x") => Object.assign(new Error(message), { code });
const J = (method, body) => ({ method, type: "application/json", body: JSON.stringify(body) });
const beacon = (over = {}) => ({ sid: SID, events: [{ t: "page_view", p: "/" }], dev: "mobile", ref: "search", auth: false, ...over });

describe("analyticsBatch: allow-list only (D38-4)", () => {
  it("keeps exactly the allowed fields", () => {
    const { payload, active } = analyticsBatch(beacon({
      events: [{ t: "page_view", p: "/blog/post/?slug=aai-je-2026" }, { t: "course_view", p: "/courses/detail/", id: C }],
      auth: true, active: true }));
    expect(payload).toEqual({ sid: SID, dev: "mobile", ref: "search", auth: true,
      events: [{ t: "page_view", p: "/blog/post/?slug=aai-je-2026" }, { t: "course_view", p: "/courses/detail/", id: C }] });
    expect(active).toBe(true);
  });

  it.each([
    ["an extra top-level property (IP)", beacon({ ip: "203.0.113.9" })],
    ["a user agent", beacon({ ua: "Mozilla/5.0" })],
    ["a non-v4 session id", beacon({ sid: "11111111-1111-1111-1111-111111111111" })],
    ["an unknown event", beacon({ events: [{ t: "scroll", p: "/" }] })],
    ["an event property", beacon({ events: [{ t: "page_view", p: "/", title: "x" }] })],
    ["a query string", beacon({ events: [{ t: "page_view", p: "/courses/detail/?id=1" }] })],
    ["an external URL", beacon({ events: [{ t: "page_view", p: "https://evil.test/" }] })],
    ["a missing content id", beacon({ events: [{ t: "resource_open", p: "/library/read/" }] })],
    ["21 events", beacon({ events: Array(21).fill({ t: "page_view", p: "/" }) })],
    ["an unknown device", beacon({ dev: "watch" })],
    ["an unknown referrer", beacon({ ref: "google.com" })],
    ["a non-boolean active flag", beacon({ active: "yes" })],
  ])("refuses %s", (_label, raw) => {
    expect(() => analyticsBatch(raw)).toThrow(/Invalid analytics event/);
  });

  it("bounds owner date ranges to 366 days", () => {
    expect(analyticsRange("2026-01-01", "2026-12-31")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    for (const [a, b] of [["2026-10-07", "2026-10-01"], ["2025-01-01", "2026-12-31"], ["yesterday", "2026-10-01"], ["", ""]]) {
      expect(() => analyticsRange(a, b)).toThrow(/range/);
    }
  });
});

describe("POST /api/analytics/collect (D38-2..6)", () => {
  it("is refused while collection is switched off, before any SQL", async () => {
    const t = setup({ analytics: false });
    const res = await t.send("/api/analytics/collect", J("POST", beacon()));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "COLLECTION_OFF" });
    expect(t.calls).toEqual([]);
  });

  it("passes exactly the validated payload to the database and answers 202", async () => {
    const t = setup({ results: { cms_analytics_ingest: { accepted: 1, dropped: 0 } } });
    const res = await t.send("/api/analytics/collect", { ...J("POST", beacon()), nonce: null,
      headers: { "cf-connecting-ip": "203.0.113.9", "user-agent": "Mozilla/5.0 Secret" } });
    expect(res.status).toBe(202);
    expect(t.fns()).toEqual(["cms_analytics_ingest"]);
    const sent = t.params("cms_analytics_ingest")[0];
    expect(JSON.parse(sent)).toEqual(beacon());
    expect(sent).not.toMatch(/203\.0\.113|Mozilla/);
  });

  it("refuses malformed, oversized and cross-site beacons before any SQL", async () => {
    for (const [opts, status] of [
      [J("POST", beacon({ events: [{ t: "click", p: "/" }] })), 400],
      [{ method: "POST", type: "application/json", body: "{not json" }, 400],
      [J("POST", { ...beacon(), pad: "x".repeat(9000) }), 413],
      [{ ...J("POST", beacon()), origin: "https://evil.example" }, 403],
    ]) {
      const t = setup();
      expect((await t.send("/api/analytics/collect", { ...opts, nonce: null })).status).toBe(status);
      expect(t.calls).toEqual([]);
    }
  });

  it("marks the account active only with a verified session; never fails the beacon", async () => {
    const t = setup({ results: { cms_analytics_ingest: { accepted: 1 }, cms_analytics_mark_active: true } });
    expect((await t.send("/api/analytics/collect", J("POST", beacon({ auth: true, active: true })))).status).toBe(202);
    expect(t.fns()).toContain("cms_analytics_mark_active");
    expect(t.params("cms_analytics_mark_active").slice(0, 3)).toEqual([U, S, N]);

    const anon = setup({ results: { cms_analytics_ingest: { accepted: 1 } } });
    await anon.send("/api/analytics/collect", { ...J("POST", beacon({ active: true })), nonce: null });
    expect(anon.fns()).toEqual(["cms_analytics_ingest"]);

    const stale = setup({ results: { cms_analytics_ingest: { accepted: 1 }, cms_actor: dbErr("PSU01") } });
    expect((await stale.send("/api/analytics/collect", J("POST", beacon({ active: true })))).status).toBe(202);
  });
});

describe("owner analytics + moderation (D38-11)", () => {
  it("owner gets the aggregates plus the collection switch state", async () => {
    const t = setup({ results: { cms_owner_analytics: { kpis: { visitorsToday: 0 } } }, analytics: false });
    const res = await t.send("/api/admin/analytics?from=2026-10-01&to=2026-10-07");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kpis: { visitorsToday: 0 }, collectionEnabled: false });
    expect(t.params("cms_owner_analytics").slice(3)).toEqual(["2026-10-01", "2026-10-07"]);
  });

  it("D92: the live summary passes through untouched and is never cached (private, no-store; a fresh read each time)", async () => {
    const summary = { students: 3, payingStudents: 1, revenueAllTimePaise: 9900 };
    const t = setup({ results: { cms_owner_analytics: { summary } }, analytics: false });
    const res = await t.send("/api/admin/analytics?from=2026-10-01&to=2026-10-07");
    expect(res.headers.get("cache-control")).toMatch(/private.*no-store|no-store.*private/);
    expect((await res.json()).summary).toEqual(summary);
    await t.send("/api/admin/analytics?from=2026-10-01&to=2026-10-07");
    expect(t.fns().filter((f) => f === "cms_owner_analytics")).toHaveLength(2);
  });

  it("an invalid range is refused after the owner check, before the analytics query", async () => {
    const t = setup();
    const res = await t.send("/api/admin/analytics?from=2026-10-07&to=2026-10-01");
    expect(res.status).toBe(400);
    expect(t.fns()).not.toContain("cms_owner_analytics");
  });

  it("moderation statuses are validated before SQL", async () => {
    const t = setup({ results: { cms_set_review_status: { status: "published" }, cms_set_feedback_status: { status: "RESOLVED" } } });
    expect((await t.send(`/api/admin/reviews/${C}/status`, J("POST", { version: 1, status: "published" }))).status).toBe(200);
    expect(t.params("cms_set_review_status").slice(3)).toEqual([C, 1, "published"]);
    expect((await t.send(`/api/admin/reviews/${C}/status`, J("POST", { version: 1, status: "featured" }))).status).toBe(422);
    expect((await t.send(`/api/admin/feedback/${C}/status`, J("POST", { version: 2, status: "RESOLVED" }))).status).toBe(200);
    expect((await t.send(`/api/admin/feedback/${C}/status`, J("POST", { version: 2, status: "DONE" }))).status).toBe(422);
  });
});

describe("GET /api/reviews (published only, D38-8)", () => {
  it("answers the published reviews of a published course; anything else is 404", async () => {
    const t = setup({ results: { cms_public_reviews: { courseId: C, count: 1, average: 5, reviews: [] } } });
    const res = await t.send(`/api/reviews?course=${C}`, { nonce: null });
    expect(res.status).toBe(200);
    expect((await res.json()).count).toBe(1);
    const none = setup({ results: { cms_public_reviews: null } });
    expect((await none.send(`/api/reviews?course=${C}`, { nonce: null })).status).toBe(404);
    expect((await setup().send("/api/reviews?course=nope", { nonce: null })).status).toBe(422);
  });
});
