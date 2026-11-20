// D59: reconciliation of captured payments no webhook delivered. Real handlers; stubbed edges only: SQL, get-session, Razorpay.
import { describe, expect, it, vi } from "vitest";
import { capturedPaymentFor, handleReconcileOwn, handleReconcileSweep } from "../lib/razorpay-reconcile.js";

const ORIGIN = "https://cms-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111", S = "22222222-2222-4222-8222-222222222222", N = "33333333-3333-4333-8333-333333333333";
const ORDER = "55555555-5555-4555-8555-555555555555", RZP = "order_RZP123";
const TOKEN = "t".repeat(48);
const ENV = { RAZORPAY_KEY_ID: "rzp_test_ABC123", RAZORPAY_KEY_SECRET: "test-only-secret", RECONCILE_TOKEN: TOKEN };
const CFG = { keyId: "rzp_test_ABC123", keySecret: "test-only-secret" };
const CAP = { id: "pay_ABC123", order_id: RZP, status: "captured", amount: 49900, currency: "INR" };
const payments = (items, status = 200) => vi.fn(async () => new Response(JSON.stringify({ items }), { status }));

function own({ results = {}, razorpay = payments([CAP]), processCaptured = vi.fn(async () => "granted"), signedOut = false } = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1]; calls.push(fn);
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U : fn === "cms_own_order_for_reconcile" ? RZP : null;
    if (r instanceof Error) throw r;
    return [{ r }];
  });
  const fetchSession = vi.fn(async () => signedOut ? null : ({ user: { id: U }, session: { id: S, userId: U } }));
  const send = (body, { env = ENV, origin = ORIGIN } = {}) => handleReconcileOwn(new Request(`${ORIGIN}/api/checkout/reconcile`, {
    method: "POST", headers: { origin, "content-type": "application/json", "x-psu-session": N, cookie: "__Secure-neon-auth.session_token=tok.sig" },
    body: JSON.stringify(body) }), env, { sql, fetchSession, fetch: razorpay, processCaptured });
  return { send, calls, razorpay, processCaptured };
}

describe("Razorpay payments read", () => {
  it("returns only a captured payment for exactly this order, with Razorpay's own amount and currency", async () => {
    expect(await capturedPaymentFor(CFG, RZP, payments([{ ...CAP, status: "failed", id: "pay_F1" }, CAP]))).toEqual({ orderId: RZP, paymentId: "pay_ABC123", amount: 49900, currency: "INR" });
    expect(await capturedPaymentFor(CFG, RZP, payments([{ ...CAP, status: "authorized" }]))).toBe(null);
    expect(await capturedPaymentFor(CFG, RZP, payments([{ ...CAP, order_id: "order_OTHER" }]))).toBe(null);
    expect(await capturedPaymentFor(CFG, RZP, payments([{ ...CAP, amount: 499.5 }]))).toBe(null);
    expect(await capturedPaymentFor(CFG, "not-an-order", payments([CAP]))).toBe(null);
  });
  it("throws on a Razorpay refusal or malformed answer, never guessing", async () => {
    await expect(capturedPaymentFor(CFG, RZP, payments([], 401))).rejects.toThrow();
    await expect(capturedPaymentFor(CFG, RZP, vi.fn(async () => new Response("x", { status: 200 })))).rejects.toThrow();
  });
  it("authenticates with the key pair and reads the order's own payments URL", async () => {
    const f = payments([CAP]); await capturedPaymentFor(CFG, RZP, f);
    expect(f.mock.calls[0][0]).toBe("https://api.razorpay.com/v1/orders/order_RZP123/payments");
    expect(f.mock.calls[0][1].headers.authorization).toBe(`Basic ${btoa("rzp_test_ABC123:test-only-secret")}`);
  });
});

describe("POST /api/checkout/reconcile (the student's own order)", () => {
  it("a captured payment is granted through the same database step and the page hears 'verified'", async () => {
    const t = own(); const r = await t.send({ orderId: ORDER });
    expect([r.status, await r.json()]).toEqual([200, { status: "verified" }]);
    expect(t.processCaptured).toHaveBeenCalledWith({ orderId: RZP, paymentId: "pay_ABC123", amount: 49900, currency: "INR" });
    expect(r.headers.get("cache-control")).toContain("no-store");
  });
  it("the browser cannot supply a payment or amount: extra fields are ignored", async () => {
    const t = own(); await t.send({ orderId: ORDER, paymentId: "pay_FAKE", amount: 1, currency: "USD", status: "captured" });
    expect(t.processCaptured.mock.calls[0][0]).toEqual({ orderId: RZP, paymentId: "pay_ABC123", amount: 49900, currency: "INR" });
  });
  it("another student's, settled, failed or too-new order: nothing is checked", async () => {
    const t = own({ results: { cms_own_order_for_reconcile: null } }); const r = await t.send({ orderId: ORDER });
    expect(await r.json()).toEqual({ status: "nothing_to_check" });
    expect(t.razorpay).not.toHaveBeenCalled(); expect(t.processCaptured).not.toHaveBeenCalled();
  });
  it("not captured yet, Razorpay down, a mismatch or an anomaly: 'pending', nothing granted here", async () => {
    for (const [razorpay, outcome] of [[payments([]), null], [payments([], 500), null], [payments([CAP]), "mismatch"], [payments([CAP]), "anomaly"]]) {
      const pc = vi.fn(async () => outcome); const t = own({ razorpay, processCaptured: pc });
      expect(await (await t.send({ orderId: ORDER })).json()).toEqual({ status: "pending" });
    }
  });
  it("a late webhook after reconciliation is a duplicate, also reported 'verified'", async () => {
    const t = own({ processCaptured: vi.fn(async () => "duplicate") });
    expect(await (await t.send({ orderId: ORDER })).json()).toEqual({ status: "verified" });
  });
  it.each([[{}, 422], [{ orderId: "x" }, 422]])("bad input %j → %i before any check", async (body, status) => {
    const t = own(); expect((await t.send(body)).status).toBe(status); expect(t.razorpay).not.toHaveBeenCalled();
  });
  it("cross-site, signed out, a stale session and LIVE keys without the flag are refused", async () => {
    expect((await own().send({ orderId: ORDER }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await own({ signedOut: true }).send({ orderId: ORDER })).status).toBe(401);
    const stale = own({ results: { cms_actor: Object.assign(new Error("x"), { code: "PSU01" }) } });
    expect((await stale.send({ orderId: ORDER })).status).toBe(409); expect(stale.razorpay).not.toHaveBeenCalled();
    expect((await own().send({ orderId: ORDER }, { env: { ...ENV, RAZORPAY_KEY_ID: "rzp_live_ABC" } })).status).toBe(503);
  });
});

describe("POST /api/razorpay/reconcile (scheduled sweep)", () => {
  const sweep = ({ env = ENV, auth = `Bearer ${TOKEN}`, ids = [RZP, "order_RZP456"], razorpay = payments([CAP]), processCaptured = vi.fn(async () => "granted") } = {}) => {
    const sql = vi.fn(async () => ids.map((r) => ({ r })));
    return { run: () => handleReconcileSweep(new Request(`${ORIGIN}/api/razorpay/reconcile`, { method: "POST", headers: auth ? { authorization: auth } : {} }), env, { sql, fetch: razorpay, processCaptured }), sql, processCaptured, razorpay };
  };
  it("refuses without a configured long token, and with a wrong one", async () => {
    expect((await sweep({ env: { ...ENV, RECONCILE_TOKEN: undefined } }).run()).status).toBe(503);
    expect((await sweep({ env: { ...ENV, RECONCILE_TOKEN: "short" } }).run()).status).toBe(503);
    const w = sweep({ auth: `Bearer ${"x".repeat(48)}` }); expect((await w.run()).status).toBe(401); expect(w.sql).not.toHaveBeenCalled();
    expect((await sweep({ auth: null }).run()).status).toBe(401);
  });
  it("checks each order awaiting payment and grants through the same step", async () => {
    const t = sweep({ razorpay: vi.fn(async (url) => new Response(JSON.stringify({ items: url.includes("RZP123") ? [CAP] : [] }), { status: 200 })) });
    const r = await t.run(); expect([r.status, await r.json()]).toEqual([200, { checked: 2, outcomes: { granted: 1, not_captured: 1 } }]);
    expect(t.processCaptured).toHaveBeenCalledTimes(1);
  });
  it("one failing order does not stop the others", async () => {
    let n = 0; const t = sweep({ razorpay: vi.fn(async () => (n++ === 0 ? new Response("{}", { status: 500 }) : new Response(JSON.stringify({ items: [{ ...CAP, id: "pay_DEF456", order_id: "order_RZP456" }] }), { status: 200 }))) });
    const r = await t.run();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ checked: 2, outcomes: { razorpay_unavailable: 1, granted: 1 } });
  });
  it("provider and settlement failures fail the scheduled job", async () => {
    expect((await sweep({ razorpay: payments([], 401) }).run()).status).toBe(503);
    expect((await sweep({ processCaptured: vi.fn(async () => { throw new Error("db unavailable"); }) }).run()).status).toBe(503);
  });
  it("logs outcome words and statuses only", async () => {
    const lines = []; const orig = console.log; console.log = (m) => lines.push(String(m));
    try { await sweep().run(); } finally { console.log = orig; }
    expect(lines.join(" ")).not.toMatch(/order_RZP|pay_ABC|49900|test-only-secret|tttt/);
  });
});
