// SMS delivery for Neon Auth phone OTPs (DECISIONS.md D35-2). Neon Auth creates and verifies every code;
// this module only delivers it. Provider: MSG91 (client-owned account, client decision 2026-10-05) through
// its Flow API with the client's DLT-registered template and sender (configured in MSG91, not here).
// Configuration (Pages secrets/vars; nothing in the repo): SMS_PROVIDER=msg91, MSG91_AUTH_KEY (secret),
// MSG91_TEMPLATE_ID, MSG91_OTP_VAR (the template's OTP variable name). Until all are set createSms()
// returns null and the webhook answers 503 (fail closed). The OTP and the number are never logged.

// Client defaults 2026-10-05: 60 s between sends, 5 per rolling hour, 10 per rolling 24 h (D35-4).
const DEFAULTS = Object.freeze({ resend: 60, perHour: 5, perDay: 10 });
const int = (v, min, max) => (/^\d{1,5}$/.test(String(v ?? "")) && Number(v) >= min && Number(v) <= max ? Number(v) : null);

/** Per-number send limits; an invalid value falls back to the default (never to a looser one). */
export function smsLimits(env) {
  const resend = int(env.SMS_RESEND_SECONDS, 1, 3600) ?? DEFAULTS.resend;
  const perDay = int(env.SMS_MAX_PER_DAY, 1, 50) ?? DEFAULTS.perDay;
  let perHour = int(env.SMS_MAX_PER_HOUR, 1, 50) ?? DEFAULTS.perHour;
  if (perHour > perDay) perHour = Math.min(DEFAULTS.perHour, perDay);
  return { resend, perHour, perDay };
}

/**
 * E.164 number in an allowed country. Default India only (+91 + 10-digit mobile starting 6–9): DLT is
 * India-specific, and refusing other countries closes international "SMS pumping" fraud.
 */
export function phoneAllowed(phone, env) {
  if (typeof phone !== "string" || !/^\+[1-9]\d{6,14}$/.test(phone)) return false;
  const codes = String(env.SMS_ALLOWED_COUNTRY_CODES || "91").split(",").map((c) => c.trim()).filter((c) => /^\d{1,3}$/.test(c));
  return codes.some((cc) => phone.startsWith(`+${cc}`) && (cc !== "91" || /^\+91[6-9]\d{9}$/.test(phone)));
}

function msg91(env) {
  const { MSG91_AUTH_KEY: key, MSG91_TEMPLATE_ID: template, MSG91_OTP_VAR: variable } = env;
  if (!key || !template || !variable) return null;
  return {
    async send({ to, code }) {
      if (!phoneAllowed(to, env)) throw new Error("number outside the allowed country codes");
      const res = await fetch("https://control.msg91.com/api/v5/flow", {
        method: "POST",
        headers: { authkey: key, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ template_id: template, short_url: "0", recipients: [{ mobiles: to.slice(1), [variable]: code }] }),
        signal: AbortSignal.timeout(4000), // Neon's webhook attempt budget is 5 s
      });
      const out = await res.json().catch(() => null);
      if (!res.ok || out?.type !== "success") throw new Error(`MSG91 refused the send (HTTP ${res.status})`);
    },
  };
}

const PROVIDERS = { msg91 };

export function createSms(env) {
  const make = PROVIDERS[String(env.SMS_PROVIDER || "")];
  return make ? make(env) : null;
}
