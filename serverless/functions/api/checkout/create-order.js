// POST /api/checkout/create-order — Razorpay order from the owner's server-side price (lib/checkout.js).
import { handleCreateOrder } from "../../../lib/checkout.js";

export const onRequest = ({ request, env }) => handleCreateOrder(request, env);
