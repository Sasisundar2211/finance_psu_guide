// Target selection and safety rails for the k6 load tests (capacity-plan-5000.md §4A).
//
// Tests may only target:
//   - staging:  APP_URL = https://<branch>.<project>.pages.dev and DATA_API_URL = a Neon Data API URL
//               (never a financepsuguide.com name); or
//   - LOCAL=1:  APP_URL = http://localhost:<port> or http://127.0.0.1:<port> (the real app under
//               `wrangler pages dev`), and DATA_API_URL either local too, or EXACTLY the Data API that
//               the local app itself is built with (dataApiUrl in its generated config.js, passed as
//               LOCAL_APP_CONFIG). A local run can therefore never be pointed at another database.
// Anything else aborts at init, before a single request is sent.
const STAGING_APP = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.pages\.dev$/;
const STAGING_DATA = /^https:\/\/[a-z0-9-]+\.apirest\.[a-z0-9.-]+\.neon\.tech\/[a-z0-9_]+\/rest\/v1$/;
const LOCAL_APP = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/;
const LOCAL_DATA = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}(\/[a-z0-9/_-]*)?$/;

function pick(name) {
  const v = String(__ENV[name] || "").replace(/\/+$/, "");
  if (!v) throw new Error(`${name} is required`);
  return v;
}

// The Data API the local app is configured with (window.PSU_CONFIG.dataApiUrl in config.js).
function localAppDataApi() {
  if (!__ENV.LOCAL_APP_CONFIG) return null;
  const m = open(__ENV.LOCAL_APP_CONFIG).match(/"dataApiUrl"\s*:\s*"([^"]+)"/);
  return m ? m[1].replace(/\/+$/, "") : null;
}

export const LOCAL = __ENV.LOCAL === "1";
export const APP = pick("APP_URL");
export const DATA_API = pick("DATA_API_URL");

function refuse(what) {
  throw new Error(`${what} is not an allowed staging/local target; refusing to run`);
}
for (const [what, url] of [["APP_URL", APP], ["DATA_API_URL", DATA_API]]) {
  if (/financepsuguide\.com/i.test(url)) refuse(what); // production zone: never, in any mode
  if (/ep-odd-hill-azmr9yq0/i.test(url)) refuse(what); // production database endpoint: never, in any mode
}
// The client's Pages project: its branch and per-deployment hosts run production bindings and share production's daily
// Workers quota. Only the development alias, and only with a stated request budget (stages.js). main.js refuses this project outright.
if (/\.finance-psu-guide\.pages\.dev$/i.test(APP) && !(APP === "https://cms-dev.finance-psu-guide.pages.dev" && __ENV.WORKER_BUDGET)) refuse("APP_URL");
if (LOCAL) {
  if (!LOCAL_APP.test(APP)) refuse("APP_URL");
  const own = localAppDataApi();
  if (own && /ep-odd-hill-azmr9yq0/i.test(own)) refuse("LOCAL_APP_CONFIG");
  if (!LOCAL_DATA.test(DATA_API) && !(own && DATA_API === own && STAGING_DATA.test(own))) refuse("DATA_API_URL");
} else {
  if (!STAGING_APP.test(APP)) refuse("APP_URL");
  if (!STAGING_DATA.test(DATA_API)) refuse("DATA_API_URL");
}

export const SCENARIO = String(__ENV.SCENARIO || "smoke");
export const num = (name, dflt) => (__ENV[name] === undefined ? dflt : Number(__ENV[name]));
