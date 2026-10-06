// Protocol-level replay of what the pages send (serverless/public/static/js/psu-auth.js, pages.js).
// Every request is made ONCE: a 429 or 5xx is recorded, never retried (P-3, capacity plan §4A).
import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";
import { APP, DATA_API } from "./config.js";

export const rateLimited = new Counter("rate_limited_429");
export const serverErrors = new Counter("server_errors_5xx");
export const authFailures = new Counter("auth_failures");

const jsonHeaders = { "content-type": "application/json", origin: APP };

function note(res) {
  if (res.status === 429) rateLimited.add(1);
  if (res.status >= 500) serverErrors.add(1);
  return res;
}

/** Sign-in + claim, exactly like PSU.signIn(). Returns {nonce, token} or null. Never logs credentials. */
export function login(user) {
  const signIn = note(http.post(`${APP}/api/auth/sign-in/email`, JSON.stringify({ email: user.email, password: user.password }),
    { headers: jsonHeaders, tags: { name: "sign-in" }, responseCallback: http.expectedStatuses(200, 401) }));
  if (signIn.status !== 200) {
    authFailures.add(1);
    return null;
  }
  const claim = note(http.post(`${APP}/api/session/claim`, "{}", { headers: jsonHeaders, tags: { name: "claim" } }));
  const ok = check(claim, { "claim 200 with nonce": (r) => r.status === 200 && Boolean(r.json("nonce")) });
  if (!ok) {
    authFailures.add(1);
    return null;
  }
  return { nonce: claim.json("nonce"), token: claim.json("token") || refreshToken() };
}

export function refreshToken() {
  const r = note(http.get(`${APP}/api/auth/token`, { tags: { name: "token" } }));
  return r.status === 200 ? r.json("token") : null;
}

/** Data API RPC with the JWT and the single-session header (D31.2). */
export function rpc(session, name, args = {}) {
  return note(http.post(`${DATA_API}/rpc/${name}`, JSON.stringify(args), {
    headers: { "content-type": "application/json", authorization: `Bearer ${session.token}`, "x-psu-session": session.nonce },
    tags: { name: `rpc:${name}` },
  }));
}

/** Worker routes that need the session header (PSU.apiFetch). */
export function apiGet(session, path, name, params = {}) {
  return note(http.get(`${APP}${path}`, { headers: { "x-psu-session": session.nonce }, tags: { name }, ...params }));
}

export function catalog() {
  return note(http.get(`${APP}/api/catalog`, { tags: { name: "catalog" } }));
}

/** One authorized full GET per open, never Range (D11.4). 404 = not entitled (a correct refusal), so it is
 * expected and not counted in http_req_failed; 401/409/5xx still are. */
export function openPdf(session, assetId) {
  return apiGet(session, `/api/assets/${assetId}/pdf`, "pdf",
    { responseType: "binary", responseCallback: http.expectedStatuses(200, 404) });
}
