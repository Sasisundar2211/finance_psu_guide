// Reconciliation of captured payments that no webhook delivered (DECISIONS.md D59, amending D11.1; owner decision 2026-11-03).
//
// The proof of payment is Razorpay's own answer to an authenticated server-to-server read of the order's payments
// (GET /v1/orders/{id}/payments, key id + key secret). It is handed to the unchanged database step, cms_payment_captured,
// which locks the order and checks status, amount and currency in one transaction, exactly as for a webhook. A webhook that
// arrives later finds the order settled and answers "duplicate". The browser can only ask for a check of its own order; it
// never supplies a payment, an amount or a result. Browser callbacks still grant nothing.
import { createCmsAdapters, neonAuthSession } from "./cms/neon-adapters.js";
import { CmsError } from "./cms/validation.mjs";
import { neonWorkerSql } from "./cms/handler.js";
import { paymentCapturedStep, razorpayConfig, RAZORPAY_TIMEOUT_MS } from "./checkout.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RAZORPAY_ORDER_ID = /^order_[A-Za-z0-9]{1,40}$/;
const RAZORPAY_PAYMENT_ID = /^pay_[A-Za-z0-9]{1,40}$/;
const enc = new TextEncoder();
const SWEEP_BATCH = 10, SWEEP_CONCURRENCY = 5;
const reply = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store, max-age=0",
             "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" },
});
// One line per check: a fixed outcome word and HTTP status. Never an id, amount, key or body.
const note = (where, outcome, status = 0) => console.log(`razorpay_reconcile where=${where} outcome=${outcome} http_status=${Number(status) || 0}`);

/** Razorpay's captured payment for this order, or null. Throws on a Razorpay or network failure, so the caller never guesses. */
export async function capturedPaymentFor(cfg, razorpayOrderId, fetchImpl = (...a) => fetch(...a)) {
  if (!RAZORPAY_ORDER_ID.test(String(razorpayOrderId))) return null;
  const res = await fetchImpl(`https://api.razorpay.com/v1/orders/${razorpayOrderId}/payments`, {
    headers: { authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}` },
    signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
  });
  if (!res.ok) throw Object.assign(new Error("razorpay_refused"), { status: res.status });
  const data = await res.json().catch(() => null);
  const items = Array.isArray(data?.items) ? data.items : null;
  if (!items) throw Object.assign(new Error("razorpay_malformed"), { status: res.status });
  // Same conditions as the webhook: status captured, for exactly this order, a whole positive amount and a currency.
  const p = items.find((x) => x && x.status === "captured" && x.order_id === razorpayOrderId && RAZORPAY_PAYMENT_ID.test(String(x.id))
    && Number.isSafeInteger(x.amount) && x.amount > 0 && typeof x.currency === "string" && x.currency);
  return p ? { orderId: razorpayOrderId, paymentId: p.id, amount: p.amount, currency: p.currency } : null;
}

async function settle(cfg, razorpayOrderId, processCaptured, fetchImpl, where) {
  let payment;
  try {
    payment = await capturedPaymentFor(cfg, razorpayOrderId, fetchImpl);
  } catch (err) {
    note(where, "razorpay_unavailable", err?.status);
    return "razorpay_unavailable";
  }
  if (!payment) { note(where, "not_captured"); return "not_captured"; }
  const outcome = await processCaptured(payment);   // granted | duplicate | anomaly | unknown_order | mismatch
  note(where, outcome || "unexpected");
  return outcome || "unexpected";
}

/** POST /api/checkout/reconcile {orderId}: the signed-in student asks the server to check their own pending order. */
export async function handleReconcileOwn(request, env, deps = {}) {
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin) return reply(403, { error: "INVALID_ORIGIN", message: "Same-origin request required" });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, { error: "INVALID_INPUT", message: "JSON content type required" });
  let raw;
  try { raw = await request.json(); } catch { return reply(422, { error: "INVALID_INPUT", message: "Malformed JSON" }); }
  const orderId = raw && raw.orderId;
  if (typeof orderId !== "string" || !UUID.test(orderId)) return reply(422, { error: "INVALID_INPUT", message: "Order id required" });
  const cfg = razorpayConfig(env);
  if (!cfg) return reply(503, { error: "PAYMENT_UNAVAILABLE", message: "Online payment is not available right now. Please try again later." });
  const sql = deps.sql || neonWorkerSql(env);
  const { identity, db } = createCmsAdapters(request, env, { sql, fetchSession: deps.fetchSession || neonAuthSession });
  let rid;
  try {
    await identity.requireStudent(request);
    rid = await db.ownOrderForReconcile(orderId);
  } catch (err) {
    return err instanceof CmsError ? reply(err.status, { error: err.code, message: err.message }) : reply(500, { error: "INTERNAL_ERROR" });
  }
  if (!rid) return reply(200, { status: "nothing_to_check" });   // settled, too new, failed, or not this student's
  try {
    const outcome = await settle(cfg, rid, deps.processCaptured || paymentCapturedStep(env, { sql }), deps.fetch, "own");
    return reply(200, { status: outcome === "granted" || outcome === "duplicate" ? "verified" : "pending" });
  } catch {
    return reply(503, { error: "UNAVAILABLE" });
  }
}

function tokenMatches(given, expected) {
  if (typeof expected !== "string" || expected.length < 32) return null;   // not configured: refuse, never run open
  const a = enc.encode(String(given || "")), b = enc.encode(expected);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a[i] ^ b[i];
  return d === 0;
}

/** POST /api/razorpay/reconcile, Authorization: Bearer <RECONCILE_TOKEN>: the scheduled sweep of orders awaiting payment. */
export async function handleReconcileSweep(request, env, deps = {}) {
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const ok = tokenMatches((request.headers.get("authorization") || "").replace(/^Bearer /, ""), env.RECONCILE_TOKEN);
  if (ok === null) return reply(503, { error: "not_configured" });
  if (!ok) return reply(401, { error: "unauthorized" });
  const cfg = razorpayConfig(env);
  if (!cfg) return reply(503, { error: "PAYMENT_UNAVAILABLE" });
  const sql = deps.sql || neonWorkerSql(env);
  const processCaptured = deps.processCaptured || paymentCapturedStep(env, { sql });
  let ids;
  try {
    ids = (await sql("SELECT app_private.cms_orders_to_reconcile($1) AS r", [SWEEP_BATCH])).map((x) => x.r);
  } catch {
    return reply(503, { error: "unavailable" });
  }
  const counts = {};
  // Five at a time: a slow Razorpay keeps a run of 10 under about 20 s, well inside the scheduler's timeout.
  for (let i = 0; i < ids.length; i += SWEEP_CONCURRENCY) {
    const outs = await Promise.all(ids.slice(i, i + SWEEP_CONCURRENCY).map((rid) =>
      settle(cfg, rid, processCaptured, deps.fetch, "sweep").catch(() => "unavailable")));
    for (const o of outs) counts[o] = (counts[o] || 0) + 1;
  }
  return reply(counts.razorpay_unavailable || counts.unavailable || counts.unexpected ? 503 : 200, { checked: ids.length, outcomes: counts });
}
