// POST /api/razorpay/webhook — the ONLY path that grants paid access: HMAC over the raw body, then
// payment.captured + status captured, then one database transaction (lib/razorpay-webhook.js, 0010).
import { paymentCapturedStep } from "../../../lib/checkout.js";
import { handleRazorpayWebhook } from "../../../lib/razorpay-webhook.js";

export const onRequest = ({ request, env }) => handleRazorpayWebhook(request, env, { processCaptured: paymentCapturedStep(env) });
