// P3: create-order Worker + the routed webhook (REQ-PAY-01..03, API.md §2/§10.2, D11.1, D12).
// Real handler + adapters; stubbed edges only: Neon Auth get-session, SQL, Razorpay Orders API.
// The database rules (snapshot, purchasable, already entitled, lock-first grant, idempotency,
// anomalies) are proven in db/tests/test_0010_orders_payments.py.
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createRazorpayOrder, handleCreateOrder, handleVerifyPayment, paymentCapturedStep, razorpayConfig } from "../lib/checkout.js";
import { handleRazorpayWebhook } from "../lib/razorpay-webhook.js";

const ORIGIN = "https://cms-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const PLAN = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const COURSE = "66666666-6666-4666-8666-666666666666";
const SECRET = "test-only-key-secret-not-real";
const ENV = { RAZORPAY_KEY_ID: "rzp_test_ABC123", RAZORPAY_KEY_SECRET: SECRET, RAZORPAY_WEBHOOK_SECRET: "test-only-webhook-secret" };
const PENDING = { orderId: ORDER, status: "pending", targetType: "course", targetId: COURSE, title: "Course A",
  validityDays: 180, amountPaise: 49900, currency: "INR", razorpayOrderId: null };
const dbErr = (code, message = "x") => Object.assign(new Error(message), { code });

function setup({ results = {}, razorpay } = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U
      : fn === "cms_create_order" ? PENDING
      : fn === "cms_attach_razorpay_order" ? { ...PENDING, status: "created", razorpayOrderId: params[4] }
      : fn === "cms_fail_order" ? { ...PENDING, status: "failed" } : {};
    if (r instanceof Error) throw r;
    return [{ r: typeof r === "function" ? r(params) : r }];
  });
  const fetch = vi.fn(razorpay || (async (url, init) => new Response(JSON.stringify(
    { id: "order_RZP123", amount: JSON.parse(init.body).amount, currency: "INR", status: "created" }), { status: 200 })));
  const fetchSession = vi.fn(async () => ({ user: { id: U }, session: { id: S, userId: U } }));
  const send = (body, { env = ENV, origin = ORIGIN, nonce = N, type = "application/json", method = "POST" } = {}) => {
    const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig" });
    if (origin) headers.set("origin", origin);
    if (nonce) headers.set("x-psu-session", nonce);
    if (type) headers.set("content-type", type);
    const req = new Request(`${ORIGIN}/api/checkout/create-order`, { method, headers, body: method === "POST" ? JSON.stringify(body) : undefined });
    return handleCreateOrder(req, env, { sql, fetchSession, fetch });
  };
  return { calls, fetch, send, fns: () => calls.map((c) => c.fn), params: (fn) => calls.find((c) => c.fn === fn)?.params };
}

describe("create-order: refusals before any database call", () => {
  it.each([
    ["GET", {}, 405], ["POST no origin", { origin: null }, 403], ["POST cross-site", { origin: "https://evil.example" }, 403],
    ["POST text/plain", { type: "text/plain" }, 415],
  ])("%s → %i", async (_n, opts, status) => {
    const t = setup();
    const res = await t.send({ targetType: "course", planId: PLAN }, { method: opts.method || "POST", ...opts, ...(_n === "GET" ? { method: "GET" } : {}) });
    expect(res.status).toBe(status);
    expect(t.calls).toEqual([]);
    expect(t.fetch).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ targetType: "bundle", planId: PLAN }], [{ targetType: "course", planId: "1" }], [{ targetType: "course" }]])(
    "invalid product %j → 422", async (body) => {
      const t = setup();
      expect((await t.send(body)).status).toBe(422);
      expect(t.calls).toEqual([]);
    });

  it("missing keys or a live key → 503 and no local order is ever created", async () => {
    for (const env of [{}, { ...ENV, RAZORPAY_KEY_SECRET: "" }, { ...ENV, RAZORPAY_KEY_ID: "rzp_live_ABC" }]) {
      const t = setup();
      expect((await t.send({ targetType: "course", planId: PLAN }, { env })).status).toBe(503);
      expect(t.calls).toEqual([]);
    }
    expect(razorpayConfig({ ...ENV, RAZORPAY_KEY_ID: "rzp_live_ABC", RAZORPAY_ALLOW_LIVE: "true" })).not.toBeNull();
  });

  it.each(["false", "TRUE", " true", "1", ""])("a live key with RAZORPAY_ALLOW_LIVE=%j → 503, no order, no Razorpay call", async (flag) => {
    const env = { ...ENV, RAZORPAY_KEY_ID: "rzp_live_ABC", RAZORPAY_ALLOW_LIVE: flag };
    expect(razorpayConfig(env)).toBeNull();
    const t = setup();
    expect((await t.send({ targetType: "course", planId: PLAN }, { env })).status).toBe(503);
    expect(t.calls).toEqual([]);
  });

  it.each(["rzp_ABC", "key_live_ABC", "RZP_LIVE_ABC", "x"])("RAZORPAY_ALLOW_LIVE=true with a key that is neither rzp_test_ nor rzp_live_ (%j) fails closed", (keyId) => {
    expect(razorpayConfig({ ...ENV, RAZORPAY_KEY_ID: keyId, RAZORPAY_ALLOW_LIVE: "true" })).toBeNull();
  });

  it("a TEST key is unaffected by RAZORPAY_ALLOW_LIVE=false", () => {
    expect(razorpayConfig({ ...ENV, RAZORPAY_ALLOW_LIVE: "false" })).not.toBeNull();
  });

  it("no session nonce → 401 before any SQL", async () => {
    const t = setup();
    expect((await t.send({ targetType: "course", planId: PLAN }, { nonce: null })).status).toBe(401);
    expect(t.calls).toEqual([]);
  });
});

describe("create-order: the server's price only", () => {
  it("course order: DB amount to Razorpay (browser amount ignored), id attached, checkout-safe reply", async () => {
    const t = setup();
    const res = await t.send({ targetType: "course", planId: PLAN, amountPaise: 100, amount: 1, currency: "USD" });
    expect(res.status).toBe(200);
    expect(t.fns()).toEqual(["cms_actor", "cms_create_order", "cms_attach_razorpay_order"]);
    expect(t.params("cms_create_order").slice(3)).toEqual(["course", PLAN]);
    const sent = JSON.parse(t.fetch.mock.calls[0][1].body);
    expect(sent).toEqual({ amount: 49900, currency: "INR", receipt: ORDER, payment_capture: 1, notes: { order_id: ORDER, target_type: "course" } });
    expect(t.fetch.mock.calls[0][1].headers.authorization).toBe(`Basic ${btoa(`rzp_test_ABC123:${SECRET}`)}`);
    const body = await res.json();
    expect(body).toEqual({ orderId: ORDER, razorpayOrderId: "order_RZP123", amountPaise: 49900, currency: "INR", keyId: "rzp_test_ABC123",
      title: "Course A", validityDays: 180, targetType: "course", targetId: COURSE });
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
  });

  it("standalone mock order uses the same path", async () => {
    const t = setup({ results: { cms_create_order: { ...PENDING, targetType: "mock_test", amountPaise: 9900, validityDays: 30 } } });
    expect((await t.send({ targetType: "mock_test", planId: PLAN })).status).toBe(200);
    expect(t.params("cms_create_order").slice(3)).toEqual(["mock_test", PLAN]);
    expect(JSON.parse(t.fetch.mock.calls[0][1].body).amount).toBe(9900);
  });

  it("D86: a single item is bought by its price id only; a forged amount or target id never reaches the database", async () => {
    const t = setup({ results: { cms_create_order: { ...PENDING, targetType: "item", itemKind: "asset", amountPaise: 4900, validityDays: 365 } } });
    const res = await t.send({ targetType: "item", planId: PLAN, amountPaise: 100, itemId: COURSE, itemKind: "subject" });
    expect(res.status).toBe(200);
    expect(t.params("cms_create_order").slice(3)).toEqual(["item", PLAN]);
  });

  it.each([
    ["NOT_PURCHASABLE", 409], ["ALREADY_ENTITLED", 409], ["TOO_MANY_ORDERS", 409],
  ])("database refusal %s → %i, Razorpay never called", async (code, status) => {
    const t = setup({ results: { cms_create_order: dbErr("PSU09", code) } });
    const res = await t.send({ targetType: "course", planId: PLAN });
    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(code);
    expect(t.fetch).not.toHaveBeenCalled();
  });

  it("unknown plan → 404; displaced session → 409; never a Razorpay call", async () => {
    const a = setup({ results: { cms_create_order: dbErr("PSU04") } });
    expect((await a.send({ targetType: "course", planId: PLAN })).status).toBe(404);
    const b = setup({ results: { cms_actor: dbErr("PSU01") } });
    expect((await b.send({ targetType: "course", planId: PLAN })).status).toBe(409);
    expect(a.fetch).not.toHaveBeenCalled();
    expect(b.fetch).not.toHaveBeenCalled();
  });
});

describe("create-order: Razorpay failure never opens checkout", () => {
  const cases = [
    ["HTTP 500", async () => new Response("{}", { status: 500 })],
    ["network error", async () => { throw new TypeError("fetch failed"); }],
    ["no order id", async () => new Response(JSON.stringify({ amount: 49900, currency: "INR" }), { status: 200 })],
    ["malformed id", async () => new Response(JSON.stringify({ id: "x; drop", amount: 49900, currency: "INR" }), { status: 200 })],
    ["amount differs", async () => new Response(JSON.stringify({ id: "order_A", amount: 100, currency: "INR" }), { status: 200 })],
    ["currency differs", async () => new Response(JSON.stringify({ id: "order_A", amount: 49900, currency: "USD" }), { status: 200 })],
  ];
  it.each(cases)("%s → 503, order marked failed, nothing attached", async (_n, razorpay) => {
    const t = setup({ razorpay });
    const res = await t.send({ targetType: "course", planId: PLAN });
    expect(res.status).toBe(503);
    expect(t.fns()).toEqual(["cms_actor", "cms_create_order", "cms_fail_order"]);
    const text = JSON.stringify(await res.json());
    expect(text).not.toMatch(/drop|fetch failed|order_A/);
  });

  it("the Orders API call is bounded by a timeout signal", async () => {
    const t = setup();
    await t.send({ targetType: "course", planId: PLAN });
    expect(t.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("a refused Razorpay order call logs status and code only, never the key or secret", async () => {
    const lines = []; const orig = console.log; console.log = (m) => lines.push(String(m));
    try {
      const out = await createRazorpayOrder({ keyId: "rzp_test_KEYID123", keySecret: "s3cret-value" }, PENDING,
        async () => new Response(JSON.stringify({ error: { code: "BAD_REQUEST_ERROR", description: "Authentication failed" } }), { status: 401 }));
      expect(out).toBe(null);
      await createRazorpayOrder({ keyId: "k", keySecret: "s" }, PENDING, async () => new Response(JSON.stringify({ error: { code: "<script>x" } }), { status: 500 }));
      await createRazorpayOrder({ keyId: "k", keySecret: "s" }, PENDING, async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); });
    } finally { console.log = orig; }
    expect(lines).toEqual([
      "razorpay_order_create=failed reason=refused http_status=401 razorpay_code=BAD_REQUEST_ERROR",
      "razorpay_order_create=failed reason=refused http_status=500 razorpay_code=none",
      "razorpay_order_create=failed reason=timeout http_status=0 razorpay_code=none",
    ]);
    expect(lines.join(" ")).not.toMatch(/rzp_test_KEYID123|s3cret|Authentication|<script>/);
  });

  it("createRazorpayOrder never invents an id", async () => {
    expect(await createRazorpayOrder({ keyId: "k", keySecret: "s" }, PENDING, async () => new Response("not json", { status: 200 }))).toBeNull();
  });
});

describe("webhook route: HMAC → captured → one database step", () => {
  const WH = ENV.RAZORPAY_WEBHOOK_SECRET;
  const body = (event = "payment.captured", status = "captured", amount = 49900) => JSON.stringify(
    { event, payload: { payment: { entity: { id: "pay_X1", order_id: "order_RZP123", amount, currency: "INR", status } } } });
  const deliver = async (raw, outcome = "granted", sig = createHmac("sha256", WH).update(raw).digest("hex")) => {
    const sql = vi.fn(async () => [{ r: outcome }]);
    const req = new Request(`${ORIGIN}/api/razorpay/webhook`, { method: "POST", headers: { "x-razorpay-signature": sig, "content-type": "application/json" }, body: raw });
    const res = await handleRazorpayWebhook(req, ENV, { processCaptured: paymentCapturedStep(ENV, { sql }) });
    return { status: res.status, json: await res.json(), sql };
  };

  it("valid captured payment → one call with the exact values → 200 granted", async () => {
    const r = await deliver(body());
    expect([r.status, r.json.status]).toEqual([200, "granted"]);
    expect(r.sql).toHaveBeenCalledTimes(1);
    expect(r.sql.mock.calls[0]).toEqual(["SELECT app_private.cms_payment_captured($1, $2, $3, $4) AS r", ["order_RZP123", "pay_X1", 49900, "INR"]]);
  });

  it.each([
    ["invalid signature", () => deliver(body(), "granted", "0".repeat(64)), 400],
    ["payment.authorized", () => deliver(body("payment.authorized", "captured")), 200],
    ["order.paid", () => deliver(body("order.paid")), 200],
    ["captured event, authorized status", () => deliver(body("payment.captured", "authorized")), 400],
  ])("%s → %i and no database call", async (_n, run, status) => {
    const r = await run();
    expect(r.status).toBe(status);
    expect(r.sql).not.toHaveBeenCalled();
  });

  it.each([["duplicate", 200], ["anomaly", 200], ["mismatch", 400], ["unknown_order", 400]])(
    "database outcome %s → %i", async (outcome, status) => {
      expect((await deliver(body(), outcome)).status).toBe(status);
    });

  it("database down → 503 so Razorpay retries", async () => {
    const raw = body();
    const req = new Request(`${ORIGIN}/api/razorpay/webhook`, { method: "POST",
      headers: { "x-razorpay-signature": createHmac("sha256", WH).update(raw).digest("hex") }, body: raw });
    const res = await handleRazorpayWebhook(req, ENV, { processCaptured: paymentCapturedStep(ENV, { sql: async () => { throw new Error("down"); } }) });
    expect(res.status).toBe(503);
  });
});

describe("verify-payment: Standard Checkout callback signature (grants nothing)", () => {
  const OID = "order_RZP123";
  const PID = "pay_RZP456";
  const good = createHmac("sha256", SECRET).update(`${OID}|${PID}`).digest("hex");
  const call = async (body, { env = ENV, origin = ORIGIN, type = "application/json", nonce = N } = {}) => {
    const calls = [];
    const sql = vi.fn(async (text, params) => { calls.push(/app_private\.(\w+)\(/.exec(text)[1]); return [{ r: U }]; });
    const fetchSession = vi.fn(async () => ({ user: { id: U }, session: { id: S, userId: U } }));
    const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig" });
    if (origin) headers.set("origin", origin);
    if (nonce) headers.set("x-psu-session", nonce);
    if (type) headers.set("content-type", type);
    const req = new Request(`${ORIGIN}/api/checkout/verify-payment`, { method: "POST", headers, body: JSON.stringify(body) });
    const res = await handleVerifyPayment(req, env, { sql, fetchSession });
    return { res, calls };
  };

  it("a genuine signature → signatureValid true; only the session check touches the database", async () => {
    const { res, calls } = await call({ razorpayOrderId: OID, razorpayPaymentId: PID, razorpaySignature: good });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ signatureValid: true });
    expect(calls).toEqual(["cms_actor"]);
  });

  it.each([
    ["tampered payment id", { razorpayOrderId: OID, razorpayPaymentId: "pay_OTHER", razorpaySignature: good }],
    ["signature from another secret", { razorpayOrderId: OID, razorpayPaymentId: PID,
      razorpaySignature: createHmac("sha256", "wrong").update(`${OID}|${PID}`).digest("hex") }],
    ["missing signature", { razorpayOrderId: OID, razorpayPaymentId: PID }],
  ])("%s → signatureValid false", async (_n, body) => {
    const { res } = await call(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ signatureValid: false });
  });

  it("a live key with RAZORPAY_ALLOW_LIVE=false → 503 before any signature work", async () => {
    const env = { ...ENV, RAZORPAY_KEY_ID: "rzp_live_ABC", RAZORPAY_ALLOW_LIVE: "false" };
    const { res, calls } = await call({ razorpayOrderId: OID, razorpayPaymentId: PID, razorpaySignature: good }, { env });
    expect(res.status).toBe(503);
    expect(calls).toEqual([]);
  });

  it("cross-site, non-JSON, malformed ids, no keys, no session are refused before any signature work", async () => {
    const body = { razorpayOrderId: OID, razorpayPaymentId: PID, razorpaySignature: good };
    expect((await call(body, { origin: "https://evil.example" })).res.status).toBe(403);
    expect((await call(body, { type: "text/plain" })).res.status).toBe(415);
    expect((await call({ ...body, razorpayOrderId: "x" })).res.status).toBe(422);
    expect((await call({ ...body, razorpayPaymentId: "1" })).res.status).toBe(422);
    expect((await call(body, { env: {} })).res.status).toBe(503);
    const anon = await call(body, { nonce: null });
    expect(anon.res.status).toBe(401);
    expect(anon.calls).toEqual([]);
  });
});
