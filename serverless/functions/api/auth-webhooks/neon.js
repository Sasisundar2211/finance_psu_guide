// POST /api/auth-webhooks/neon — Neon Auth send.otp → SMS (D35). Logic: lib/neon-webhook.js, lib/sms.js.
import { handleNeonWebhook } from "../../../lib/neon-webhook.js";
import { createSms } from "../../../lib/sms.js";

export const onRequest = ({ request, env }) => handleNeonWebhook(request, env, { sms: createSms(env) });
