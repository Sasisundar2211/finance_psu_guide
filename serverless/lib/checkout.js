// POST /api/checkout/create-order (P3; REQ-PAY-01/02, REQ-CMS-07; docs/API.md §2 + §10.2; D11.1).
//
// The browser names a PRODUCT PLAN only: { targetType: "course" | "mock_test" | "item", planId }. Any other key
// ("item" = one subject, chapter, document or previous paper, priced in cms.item_prices; D86).
// (an amount, a currency, a user id …) is ignored. The amount, currency (INR) and product come from
// the owner's current, published, on-sale plan inside the database (app_private.cms_create_order),
// which also checks the CURRENT session (D20) and refuses a second purchase of active access.
// Sequence: local pending order (amount fixed) → Razorpay Orders API (test mode, bounded timeout,
// payment_capture=1) → the returned id is checked and attached → checkout-safe fields only.
// Nothing here grants access: only the signature-verified webhook does (lib/razorpay-webhook.js).
// Secrets never leave the Worker; provider error text is never returned or logged.
import { createCmsAdapters, neonAuthSession } from "./cms/neon-adapters.js";
import { CmsError } from "./cms/validation.mjs";
import { neonWorkerSql } from "./cms/handler.js";
import { signatureValid } from "./razorpay-webhook.js";

export const RAZORPAY_ORDERS_URL = "https://api.razorpay.com/v1/orders";
export const RAZORPAY_TIMEOUT_MS = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RAZORPAY_ORDER_ID = /^order_[A-Za-z0-9]{1,40}$/;
const RAZORPAY_PAYMENT_ID = /^pay_[A-Za-z0-9]{1,40}$/;

const reply = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store, max-age=0",
             "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" },
});
const fail = (err) => (err instanceof CmsError
  ? reply(err.status, { error: err.code, message: err.message })
  : reply(500, { error: "INTERNAL_ERROR", message: "Unexpected server error" }));

/** Test-mode only unless the environment explicitly allows live keys (it does not, anywhere yet). */
export function razorpayConfig(env) {
  const keyId = String(env.RAZORPAY_KEY_ID || "");
  const keySecret = String(env.RAZORPAY_KEY_SECRET || "");
  if (!keyId || !keySecret) return null;
  if (keyId.startsWith("rzp_test_")) return { keyId, keySecret };
  if (!keyId.startsWith("rzp_live_") || env.RAZORPAY_ALLOW_LIVE !== "true") return null;   // anything else fails closed
  return { keyId, keySecret };
}

// One line per failed Razorpay order call, so an operator can tell a bad key from an outage. Only a fixed reason word, the HTTP
// status and Razorpay's error code (an upper-case enum such as BAD_REQUEST_ERROR); never a key, secret, id, amount or body.
function logOrderFailure(reason, status = 0, code = "") {
  const c = /^[A-Z_]{1,40}$/.test(String(code || "")) ? code : "none";
  console.log(`razorpay_order_create=failed reason=${reason} http_status=${Number(status) || 0} razorpay_code=${c}`);
}

/** Razorpay Orders API → its order id, or null on any failure (never an invented id). */
export async function createRazorpayOrder(cfg, order, fetchImpl = (...a) => fetch(...a)) {
  let res;
  try {
    res = await fetchImpl(RAZORPAY_ORDERS_URL, {
      method: "POST",
      headers: { authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}`, "content-type": "application/json" },
      body: JSON.stringify({ amount: order.amountPaise, currency: order.currency, receipt: order.orderId,
        payment_capture: 1, notes: { order_id: order.orderId, target_type: order.targetType } }),
      signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
    });
  } catch (err) {
    logOrderFailure(err?.name === "TimeoutError" ? "timeout" : "network");
    return null;
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    logOrderFailure("refused", res.status, data?.error?.code);
    return null;
  }
  // The provider must echo exactly what we asked for; anything else fails closed.
  if (!data || !RAZORPAY_ORDER_ID.test(String(data.id)) || data.amount !== order.amountPaise || data.currency !== order.currency) {
    logOrderFailure("mismatch", res.status);
    return null;
  }
  return data.id;
}

export async function handleCreateOrder(request, env, deps = {}) {
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin) return reply(403, { error: "INVALID_ORIGIN", message: "Same-origin request required" });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, { error: "INVALID_INPUT", message: "JSON content type required" });
  let raw;
  try { raw = await request.json(); } catch { return reply(422, { error: "INVALID_INPUT", message: "Malformed JSON" }); }
  const targetType = raw && raw.targetType;
  const planId = raw && raw.planId;
  if (!["course", "mock_test", "item"].includes(targetType) || typeof planId !== "string" || !UUID.test(planId)) {
    return reply(422, { error: "INVALID_INPUT", message: "Choose a course, mock-test or item price" });
  }
  const cfg = razorpayConfig(env);
  if (!cfg) return reply(503, { error: "PAYMENT_UNAVAILABLE", message: "Online payment is not available right now. Please try again later." });

  const { identity, db } = createCmsAdapters(request, env, {
    sql: deps.sql || neonWorkerSql(env),
    fetchSession: deps.fetchSession || neonAuthSession,
  });
  let order;
  try {
    await identity.requireStudent(request);
    order = await db.createOrder(targetType, planId);
  } catch (err) {
    return fail(err);
  }
  const razorpayOrderId = await createRazorpayOrder(cfg, order, deps.fetch);
  if (!razorpayOrderId) {
    try { await db.failOrder(order.orderId); } catch { /* stays pending: it has no Razorpay id, so it can never be paid */ }
    return reply(503, { error: "PAYMENT_UNAVAILABLE", message: "Online payment is not available right now. Please try again later." });
  }
  try {
    order = await db.attachRazorpayOrder(order.orderId, razorpayOrderId);
  } catch (err) {
    return fail(err);
  }
  return reply(200, {
    orderId: order.orderId, razorpayOrderId: order.razorpayOrderId, amountPaise: order.amountPaise,
    currency: order.currency, keyId: cfg.keyId, title: order.title, validityDays: order.validityDays,
    targetType: order.targetType, targetId: order.targetId,
  });
}

// POST /api/checkout/verify-payment: Standard Checkout success callback. Checks Razorpay's
// razorpay_signature = HMAC-SHA256(order_id + "|" + payment_id, key secret) so the page can tell a
// genuine callback from a tampered one. It reads and writes nothing in the database and grants
// nothing: access comes only from the server, by the verified webhook or D59 reconciliation (D11.1 as amended).
export async function handleVerifyPayment(request, env, deps = {}) {
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin) return reply(403, { error: "INVALID_ORIGIN", message: "Same-origin request required" });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, { error: "INVALID_INPUT", message: "JSON content type required" });
  let raw;
  try { raw = await request.json(); } catch { return reply(422, { error: "INVALID_INPUT", message: "Malformed JSON" }); }
  const orderId = String((raw && raw.razorpayOrderId) || "");
  const paymentId = String((raw && raw.razorpayPaymentId) || "");
  if (!RAZORPAY_ORDER_ID.test(orderId) || !RAZORPAY_PAYMENT_ID.test(paymentId)) {
    return reply(422, { error: "INVALID_INPUT", message: "Razorpay order and payment ids required" });
  }
  const cfg = razorpayConfig(env);
  if (!cfg) return reply(503, { error: "PAYMENT_UNAVAILABLE", message: "Online payment is not available right now. Please try again later." });
  const { identity } = createCmsAdapters(request, env, {
    sql: deps.sql || neonWorkerSql(env),
    fetchSession: deps.fetchSession || neonAuthSession,
  });
  try {
    await identity.requireStudent(request);
  } catch (err) {
    return fail(err);
  }
  const valid = await signatureValid(`${orderId}|${paymentId}`, raw.razorpaySignature, cfg.keySecret);
  return reply(200, { signatureValid: valid });
}

/** The webhook's single database step (app_private.cms_payment_captured; one transaction). */
export function paymentCapturedStep(env, deps = {}) {
  const sql = deps.sql || neonWorkerSql(env);
  return async (c) => {
    const rows = await sql("SELECT app_private.cms_payment_captured($1, $2, $3, $4) AS r",
      [c.orderId, c.paymentId, c.amount, c.currency]);
    return rows[0] ? rows[0].r : null;
  };
}
