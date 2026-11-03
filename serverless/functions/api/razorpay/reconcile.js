// POST /api/razorpay/reconcile — scheduled sweep of orders awaiting payment, bearer token only (D59).
import { handleReconcileSweep } from "../../../lib/razorpay-reconcile.js";

export const onRequest = ({ request, env }) => handleReconcileSweep(request, env);
