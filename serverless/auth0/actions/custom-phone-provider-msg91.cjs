// Auth0 Action — trigger: custom-phone-provider (Branding > Phone Provider > Custom). D62 proof of concept.
// Auth0 generates the OTP and checks it later; this Action only DELIVERS it through MSG91's Flow API with the client's
// DLT-approved template (sender and template registered in MSG91, not here). Same request as the reviewed lib/sms.js.
// Action secrets (Auth0 Actions editor > Secrets; never in code): MSG91_AUTH_KEY, MSG91_TEMPLATE_ID, MSG91_OTP_VAR.
// Event fields used (custom-phone-provider event object): notification.message_type, delivery_method, recipient, code.
// Never logs the number or the code.
const INDIA_MOBILE = /^\+91[6-9]\d{9}$/;
const CODE = /^\d{4,10}$/;
const SENDABLE = new Set(["otp_verify", "otp_enroll"]);

exports.onExecuteCustomPhoneProvider = async (event, api) => {
  const n = event.notification || {};
  const { MSG91_AUTH_KEY: key, MSG91_TEMPLATE_ID: template, MSG91_OTP_VAR: variable } = event.secrets || {};
  if (!key || !template || !variable) return api.notification.drop("MSG91 secrets are not configured");
  if (!SENDABLE.has(n.message_type)) return api.notification.drop("only OTP messages have an approved DLT template");
  if (n.delivery_method !== "text") return api.notification.drop("voice delivery is not offered");
  if (!INDIA_MOBILE.test(String(n.recipient))) return api.notification.drop("number outside India (DLT)");
  if (!CODE.test(String(n.code ?? ""))) return api.notification.drop("no OTP in the notification");

  let res;
  try {
    res = await fetch("https://control.msg91.com/api/v5/flow", {
      method: "POST",
      headers: { authkey: key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ template_id: template, short_url: "0", recipients: [{ mobiles: n.recipient.slice(1), [variable]: String(n.code) }] }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return api.notification.retry("MSG91 unreachable");
  }
  const out = await res.json().catch(() => null);
  if (res.status >= 500 || res.status === 429) return api.notification.retry(`MSG91 HTTP ${res.status}`);
  if (!res.ok || out?.type !== "success") return api.notification.drop(`MSG91 refused the send (HTTP ${res.status})`);
};
