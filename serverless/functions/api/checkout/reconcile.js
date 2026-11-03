// POST /api/checkout/reconcile — the signed-in student asks the server to check their own pending order with Razorpay (D59).
import { handleReconcileOwn } from "../../../lib/razorpay-reconcile.js";

export const onRequest = ({ request, env }) => handleReconcileOwn(request, env);
