// SMS delivery adapter for Neon Auth phone OTPs (DECISIONS.md D35-2). The client chooses the provider and
// registers the DLT entity, sender and template (D35-5); its adapter is added here then. Until a provider is
// configured, createSms() returns null and the webhook answers 503: a student sees an error, never a silent
// "code sent". Credentials live only in Pages secrets; the OTP and number are never logged.
const PROVIDERS = {};

export function createSms(env) {
  const make = PROVIDERS[String(env.SMS_PROVIDER || "")];
  return make ? make(env) : null;
}
