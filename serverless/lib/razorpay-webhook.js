// Razorpay webhook: the canonical verification sequence of docs/API.md §2 (D12) and §10.2, and
// D11.1 (grant only for event == "payment.captured" AND entity.status == "captured").
//
// Routed by functions/api/razorpay/webhook.js; the database step is app_private.cms_payment_captured
// (migration 0010), injected as
// `processCaptured`. It must, in ONE transaction, lock the order by razorpay_order_id (FOR UPDATE),
// check amount and currency against the stored order, and return one of:
//   "granted" | "duplicate" | "anomaly" | "unknown_order" | "mismatch".

const HEX64 = /^[0-9a-f]{64}$/;
const enc = new TextEncoder();

function toBytes(body) {
  return typeof body === "string" ? enc.encode(body) : new Uint8Array(body);
}

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two equal-format hex strings. */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Steps 1–3: HMAC-SHA256 over the RAW body bytes, compared in constant time. */
export async function signatureValid(rawBody, signatureHeader, secret) {
  if (!secret) throw new Error("RAZORPAY_WEBHOOK_SECRET is not configured");
  const sig = String(signatureHeader || "").trim().toLowerCase();
  if (!HEX64.test(sig)) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = hex(await crypto.subtle.sign("HMAC", key, toBytes(rawBody)));
  return safeEqual(mac, sig);
}

/**
 * Steps 4–7 (before the database): classify a signature-verified body.
 * → { kind: "ignored" } | { kind: "reject", reason } | { kind: "captured", orderId, paymentId, amount, currency }
 */
export function classify(rawBody) {
  let payload;
  try {
    payload = JSON.parse(typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody));
  } catch {
    return { kind: "reject", reason: "malformed_json" };
  }
  // Step 5–6: read ONLY the top-level event first; anything else is acknowledged and ignored.
  if (payload?.event !== "payment.captured") return { kind: "ignored" };
  const e = payload?.payload?.payment?.entity;
  // Step 7: both the event AND the entity status must say captured.
  if (!e || e.status !== "captured") return { kind: "reject", reason: "not_captured" };
  const ok = typeof e.order_id === "string" && e.order_id && typeof e.id === "string" && e.id
    && Number.isSafeInteger(e.amount) && e.amount > 0 && typeof e.currency === "string" && e.currency;
  if (!ok) return { kind: "reject", reason: "incomplete_entity" };
  return { kind: "captured", orderId: e.order_id, paymentId: e.id, amount: e.amount, currency: e.currency };
}

// One safe log line per delivery (P3-A observability): the existing outcome enum — the reply's
// `error` or `status` value, never anything taken from the request — and the HTTP status. Never the
// body, signature, headers, payment / Razorpay order ids, amounts or the secret.
const reply = (status, body) => {
  console.log(`razorpay_webhook_outcome=${body.error || body.status} http_status=${status}`);
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
};

/** The full handler. `processCaptured` is the server-only, single-transaction database step. */
export async function handleRazorpayWebhook(request, env, { processCaptured }) {
  if (request.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const raw = await request.arrayBuffer(); // step 1: raw bytes, before any parsing
  let valid;
  try {
    valid = await signatureValid(raw, request.headers.get("x-razorpay-signature"), env.RAZORPAY_WEBHOOK_SECRET);
  } catch {
    return reply(500, { error: "not_configured" }); // missing secret: fail closed, Razorpay retries
  }
  if (!valid) return reply(400, { error: "invalid_signature" }); // step 3: no parsing, no database
  const c = classify(raw);
  if (c.kind === "ignored") return reply(200, { status: "ignored" });
  if (c.kind === "reject") return reply(400, { error: c.reason });
  let outcome;
  try {
    outcome = await processCaptured(c);
  } catch {
    return reply(503, { error: "unavailable" }); // database down: 5xx so Razorpay retries
  }
  switch (outcome) {
    case "granted":
    case "duplicate":
    case "anomaly": // conflicting payment on a settled order: logged by the database step, nothing granted
      return reply(200, { status: outcome });
    case "unknown_order":
    case "mismatch":
      return reply(400, { error: outcome });
    default:
      return reply(500, { error: "unexpected_outcome" });
  }
}
