// Razorpay webhook verification sequence (docs/API.md §2 canonical steps, §10.2; D11.1, D12;
// REQ-PAY-02). The database step is a fake; the order/enrollment schema awaits pricing (A3).
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { classify, handleRazorpayWebhook, signatureValid } from "../lib/razorpay-webhook.js";

const SECRET = "test-only-webhook-secret-not-a-real-key";
const env = { RAZORPAY_WEBHOOK_SECRET: SECRET };
const sign = (raw, secret = SECRET) => createHmac("sha256", secret).update(raw).digest("hex");

const entity = (over = {}) => ({ id: "pay_TEST1", order_id: "order_TEST1", amount: 49900, currency: "INR", status: "captured", ...over });
const body = (event = "payment.captured", ent = entity()) => JSON.stringify({ event, payload: { payment: { entity: ent } } });

function req(raw, { sig = sign(raw), method = "POST" } = {}) {
  const headers = new Headers({ "content-type": "application/json" });
  if (sig !== null) headers.set("x-razorpay-signature", sig);
  return new Request("https://staging.example.pages.dev/api/razorpay/webhook", { method, headers, body: method === "POST" ? raw : undefined });
}

async function run(raw, opts = {}, outcome = "granted") {
  const processCaptured = vi.fn(async () => (outcome instanceof Error ? Promise.reject(outcome) : outcome));
  const res = await handleRazorpayWebhook(req(raw, opts), opts.env || env, { processCaptured });
  return { status: res.status, json: await res.json(), processCaptured };
}

describe("signature (steps 1–3)", () => {
  it("a correctly signed payment.captured/captured is processed once with the order fields", async () => {
    const r = await run(body());
    expect(r.status).toBe(200);
    expect(r.processCaptured).toHaveBeenCalledTimes(1);
    expect(r.processCaptured).toHaveBeenCalledWith({ kind: "captured", orderId: "order_TEST1", paymentId: "pay_TEST1", amount: 49900, currency: "INR" });
  });

  it("a wrong signature → 400 before any parsing or database step", async () => {
    const r = await run("{not json at all", { sig: sign("something else") });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe("invalid_signature");
    expect(r.processCaptured).not.toHaveBeenCalled();
  });

  it("the signature is over the RAW bytes: re-serialised JSON with the same content fails", async () => {
    const raw = body();
    const pretty = JSON.stringify(JSON.parse(raw), null, 2);
    const r = await run(pretty, { sig: sign(raw) });
    expect(r.status).toBe(400);
    expect(r.processCaptured).not.toHaveBeenCalled();
  });

  it("missing or malformed signature header → 400", async () => {
    for (const sig of [null, "", "zz", sign(body()).slice(0, 63), `${sign(body())}00`]) {
      const r = await run(body(), { sig });
      expect(r.status, String(sig)).toBe(400);
      expect(r.processCaptured).not.toHaveBeenCalled();
    }
  });

  it("a signature made with another secret → 400", async () => {
    const r = await run(body(), { sig: sign(body(), "another-secret") });
    expect(r.status).toBe(400);
  });

  it("missing webhook secret → fail closed (5xx), nothing processed", async () => {
    const r = await run(body(), { env: {} });
    expect(r.status).toBe(500);
    expect(r.processCaptured).not.toHaveBeenCalled();
  });

  it("signatureValid accepts upper-case hex from the header", async () => {
    expect(await signatureValid(body(), sign(body()).toUpperCase(), SECRET)).toBe(true);
  });
});

describe("event and status (steps 4–7, D11.1)", () => {
  it("payment.authorized whose entity status already reads 'captured' is IGNORED (200), never granted", async () => {
    const r = await run(body("payment.authorized", entity({ status: "captured" })));
    expect(r.status).toBe(200);
    expect(r.json.status).toBe("ignored");
    expect(r.processCaptured).not.toHaveBeenCalled();
  });

  it("other events (order.paid, refund.created, …) are acknowledged and ignored", async () => {
    for (const ev of ["order.paid", "refund.created", "payment.failed", undefined]) {
      const r = await run(ev === undefined ? JSON.stringify({ payload: {} }) : body(ev));
      expect(r.status, String(ev)).toBe(200);
      expect(r.processCaptured).not.toHaveBeenCalled();
    }
  });

  it("payment.captured whose entity status is not 'captured' → 400, not processed", async () => {
    for (const status of ["authorized", "failed", "refunded", undefined]) {
      const r = await run(body("payment.captured", entity({ status })));
      expect(r.status, String(status)).toBe(400);
      expect(r.processCaptured).not.toHaveBeenCalled();
    }
  });

  it("incomplete or malformed entity fields → 400", async () => {
    for (const over of [{ order_id: "" }, { id: undefined }, { amount: "49900" }, { amount: 0 }, { amount: 1.5 }, { currency: "" }]) {
      const r = await run(body("payment.captured", entity(over)));
      expect(r.status, JSON.stringify(over)).toBe(400);
      expect(r.processCaptured).not.toHaveBeenCalled();
    }
  });

  it("a correctly signed but malformed JSON body → 400", async () => {
    const r = await run("{broken");
    expect(r.status).toBe(400);
    expect(r.json.error).toBe("malformed_json");
  });

  it("classify decides on the event alone for non-captured events (a garbage payload is still just ignored)", () => {
    for (const payload of ["not-an-object", null, { payment: { entity: { status: "captured" } } }]) {
      expect(classify(JSON.stringify({ event: "payment.authorized", payload }))).toEqual({ kind: "ignored" });
    }
  });
});

describe("database outcomes (idempotency and retries)", () => {
  it.each([
    ["granted", 200], ["duplicate", 200], ["anomaly", 200], ["unknown_order", 400], ["mismatch", 400], ["something-else", 500],
  ])("outcome %s → HTTP %i", async (outcome, status) => {
    const r = await run(body(), {}, outcome);
    expect(r.status).toBe(status);
  });

  it("database unavailable → 503 so Razorpay retries (nothing is granted by the Worker itself)", async () => {
    const r = await run(body(), {}, new Error("connection refused"));
    expect(r.status).toBe(503);
  });

  it("non-POST → 405", async () => {
    const res = await handleRazorpayWebhook(req("", { method: "GET", sig: null }), env, { processCaptured: vi.fn() });
    expect(res.status).toBe(405);
  });
});

// P3-A observability: exactly one safe line per delivery — the existing outcome enum and the HTTP
// status. Never the body, signature, headers, payment / Razorpay order ids or the secret.
describe("safe outcome log", () => {
  async function logged(raw, opts = {}, outcome = "granted") {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const r = await run(raw, opts, outcome);
      const all = [...spy.mock.calls, ...err.mock.calls, ...warn.mock.calls].map((c) => c.map(String).join(" "));
      return { ...r, lines: spy.mock.calls.map((c) => c.map(String).join(" ")), all };
    } finally {
      spy.mockRestore();
      err.mockRestore();
      warn.mockRestore();
    }
  }
  const forbidden = (raw, sig) => [raw, sig, SECRET, "pay_TEST1", "order_TEST1", "x-razorpay-signature", "49900"].filter(Boolean);

  it.each([
    ["granted", 200], ["duplicate", 200], ["anomaly", 200], ["unknown_order", 400], ["mismatch", 400],
  ])("database outcome %s → one line with that outcome and HTTP %i", async (outcome, status) => {
    const raw = body();
    const r = await logged(raw, {}, outcome);
    expect(r.status).toBe(status);
    expect(r.lines).toEqual([`razorpay_webhook_outcome=${outcome} http_status=${status}`]);
    for (const s of forbidden(raw, sign(raw))) expect(r.all.join("\n")).not.toContain(s);
  });

  it.each([
    ["invalid_signature", 400, () => ({ raw: body(), opts: { sig: sign("other") } })],
    ["malformed_json", 400, () => ({ raw: "{not json", opts: {} })],
    ["not_captured", 400, () => ({ raw: body("payment.captured", entity({ status: "authorized" })), opts: {} })],
    ["incomplete_entity", 400, () => ({ raw: body("payment.captured", entity({ order_id: "" })), opts: {} })],
    ["ignored", 200, () => ({ raw: body("payment.authorized"), opts: {} })],
    ["not_configured", 500, () => ({ raw: body(), opts: { env: {} } })],
    ["unavailable", 503, () => ({ raw: body(), opts: {}, outcome: new Error("db down pay_TEST1") })],
    ["unexpected_outcome", 500, () => ({ raw: body(), opts: {}, outcome: "weird" })],
  ])("%s → one safe line, HTTP %i", async (name, status, make) => {
    const { raw, opts, outcome } = make();
    const r = await logged(raw, opts, outcome);
    expect(r.status).toBe(status);
    expect(r.lines).toEqual([`razorpay_webhook_outcome=${name} http_status=${status}`]);
    for (const s of forbidden(raw, opts.sig || sign(raw))) expect(r.all.join("\n")).not.toContain(s);
  });

  it("a non-POST is logged as method_not_allowed", async () => {
    const r = await logged("", { method: "GET" });
    expect(r.lines).toEqual(["razorpay_webhook_outcome=method_not_allowed http_status=405"]);
  });
});
