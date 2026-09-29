// Target selection and safety rails for the k6 load tests (capacity-plan-5000.md §4A).
//
// Tests may only target:
//   - a staging Pages host:  https://<branch>.<project>.pages.dev  (never a financepsuguide.com name), or
//   - a local mock server:   http://127.0.0.1:<port>  and only when LOCAL_MOCK=1.
// Anything else aborts at init, before a single request is sent.
const STAGING_APP = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.pages\.dev$/;
const STAGING_DATA = /^https:\/\/[a-z0-9-]+\.apirest\.[a-z0-9.-]+\.neon\.tech\/[a-z0-9_]+\/rest\/v1$/;
const LOCAL = /^http:\/\/127\.0\.0\.1:\d{2,5}(\/[a-z0-9/_-]*)?$/;

function pick(name) {
  const v = String(__ENV[name] || "").replace(/\/+$/, "");
  if (!v) throw new Error(`${name} is required`);
  return v;
}

function allowed(url, staging) {
  if (/financepsuguide\.com/i.test(url)) return false; // production zone: never
  if (__ENV.LOCAL_MOCK === "1") return LOCAL.test(url);
  return staging.test(url);
}

export const APP = pick("APP_URL");
export const DATA_API = pick("DATA_API_URL");
if (!allowed(APP, STAGING_APP)) throw new Error("APP_URL is not an allowed staging/local target; refusing to run");
if (!allowed(DATA_API, STAGING_DATA)) throw new Error("DATA_API_URL is not an allowed staging/local target; refusing to run");

export const SCENARIO = String(__ENV.SCENARIO || "smoke");
export const num = (name, dflt) => (__ENV[name] === undefined ? dflt : Number(__ENV[name]));
