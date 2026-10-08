// POST /api/checkout/verify-payment — Standard Checkout callback signature check; grants nothing (lib/checkout.js).
import { handleVerifyPayment } from "../../../lib/checkout.js";

export const onRequest = ({ request, env }) => handleVerifyPayment(request, env);
