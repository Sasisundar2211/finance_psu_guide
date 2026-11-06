// D62 Data API issuer probe — DEVELOPMENT branch only. Run by the owner through data_api_probe.sh (which reads the Keychain
// and passes the secrets on stdin). It switches the dev branch's Data API provider for a few minutes and always restores it.
// Question: with the Data API pointed at a JWKS serving Neon Auth's live keys plus the site key, are existing Neon Auth
// tokens still accepted AND site-issued tokens accepted, with RLS, the x-psu-session nonce, expiry, signature, role and
// rollback all behaving? Prints no token, e-mail, password or nonce. Refuses any project/branch except the dev one.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateKeyPairSync, randomUUID, sign as edSign } from "node:crypto";

const [SERVERLESS, OUT, PREVIEW = "https://d62-auth0-poc.finance-psu-guide.pages.dev"] = process.argv.slice(2);
const DEV_PROJECT = "wandering-pine-77607644", DEV_BRANCH = "br-wild-voice-b3s29q3b", PROD_PROJECT = "tiny-mode-61261264";
mkdirSync(OUT, { recursive: true });
const lines = []; let fails = 0;
const say = (s) => { lines.push(s); console.log(s); };
const result = (must, ok, what, detail = "") => { if (must && !ok) fails++; say(`${ok ? "PASS" : must ? "FAIL" : "INFO"} ${what}${detail ? ` — ${detail}` : ""}`); };

const [studentEmail, studentPassword, siteKeyJson] = readFileSync(0, "utf8").split("\n"); // from data_api_probe.sh (stdin)
const siteKey = JSON.parse(siteKeyJson || "{}");
if (!studentEmail || !studentPassword || !siteKey?.d) throw new Error("missing Keychain secrets");
const envFile = Object.fromEntries(readFileSync(join(SERVERLESS, ".env.neon.development"), "utf8").split("\n")
  .filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.split("=")[0], l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "").trim()]));
const { NEON_API_KEY, NEON_PROJECT_ID, PUBLIC_NEON_DATA_API_URL: DATA_API } = envFile;
if (NEON_PROJECT_ID !== DEV_PROJECT || NEON_PROJECT_ID === PROD_PROJECT) throw new Error(`refusing: project ${NEON_PROJECT_ID} is not the development project`);
if (!/^https:\/\/ep-twilight-voice-b3jjivst\.apirest\./.test(DATA_API)) throw new Error("refusing: Data API URL is not the development endpoint");
if (!/^https:\/\/[a-z0-9-]+\.finance-psu-guide\.pages\.dev$/.test(PREVIEW)) throw new Error("refusing: preview origin must be a *.pages.dev preview");

const API = `https://console.neon.tech/api/v2/projects/${DEV_PROJECT}/branches/${DEV_BRANCH}/data-api/neondb`;
const neonApi = async (method, body) => {
  const r = await fetch(API, { method, headers: { authorization: `Bearer ${NEON_API_KEY}`, "content-type": "application/json", accept: "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error(`Neon API ${method} ${r.status}: ${t.slice(0, 200)}`); return t ? JSON.parse(t) : {};
};
const b64u = (b) => Buffer.from(b).toString("base64url");
const claimsOf = (t) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());
function siteJwt(claims = {}, { key = siteKey, header = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: key.kid, ...header }));
  const p = b64u(JSON.stringify({ iss: PREVIEW, role: "authenticated", iat: now, exp: now + 300, jti: randomUUID(), ...claims }));
  const keyObj = { key: { kty: "OKP", crv: "Ed25519", x: key.x, d: key.d }, format: "jwk" };
  return `${h}.${p}.${edSign(null, Buffer.from(`${h}.${p}`), keyObj).toString("base64url")}`;
}
async function rpc(token, nonce, name = "my_profile") {
  const r = await fetch(`${DATA_API}/rpc/${name}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-psu-session": nonce, "content-type": "application/json" }, body: "{}" });
  const data = await r.json().catch(() => null);
  return { status: r.status, code: data?.code, data };
}
async function signIn() {
  const r = await fetch(`${PREVIEW}/api/auth/sign-in/email`, { method: "POST", headers: { origin: PREVIEW, "content-type": "application/json" }, body: JSON.stringify({ email: studentEmail, password: studentPassword }) });
  if (!r.ok) throw new Error(`dev sign-in failed (HTTP ${r.status})`);
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const c = await fetch(`${PREVIEW}/api/session/claim`, { method: "POST", headers: { origin: PREVIEW, cookie, "content-type": "application/json" }, body: "{}" });
  const d = await c.json();
  if (!c.ok || !d.nonce || !d.token) throw new Error(`claim failed (HTTP ${c.status})`);
  return { cookie, nonce: d.nonce, token: d.token };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 180_000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(5000); } }
const sameProfile = (a, b) => JSON.stringify(a?.data) === JSON.stringify(b?.data);

const before = await neonApi("GET");
writeFileSync(join(OUT, "dataapi-before.json"), JSON.stringify({ ...before, url: "<redacted>" }, null, 1));
const restoreBody = { auth_provider: before.auth_provider || "neon_auth", ...(before.jwks_url ? { jwks_url: before.jwks_url } : {}), settings: before.settings };
let switched = false;
try {
  say(`probe ${new Date().toISOString()} dev project ${DEV_PROJECT} branch ${DEV_BRANCH}; preview ${PREVIEW}`);
  const A = await signIn();
  const neonClaims = claimsOf(A.token);
  const sub = neonClaims.sub;
  say(`INFO Neon Auth token: aud ${JSON.stringify(neonClaims.aud ?? null)}, role ${neonClaims.role}, ttl ${neonClaims.exp - neonClaims.iat}s; student ${String(sub).slice(0, 8)}…`);
  const base = await rpc(A.token, A.nonce);
  result(true, base.status === 200, "baseline (neon_auth provider): Neon Auth token + nonce reads my_profile", `HTTP ${base.status}`);
  result(true, (await rpc(siteJwt({ sub }), A.nonce)).status === 401, "baseline: a site token is rejected while the provider is neon_auth");

  const jwks = await (await fetch(`${PREVIEW}/api/auth0/jwks`)).json();
  result(true, jwks.keys?.some((k) => k.kid === siteKey.kid) && jwks.keys.length >= 2, `merged JWKS serves ${jwks.keys?.length} keys incl. the site key`);

  await neonApi("PATCH", { auth_provider: "external", jwks_url: `${PREVIEW}/api/auth0/jwks`, settings: before.settings });
  switched = true;
  const live = await until(async () => (await rpc(siteJwt({ sub }), A.nonce)).status === 200);
  result(true, Boolean(live), "after switch: site token (sub = same student) + nonce accepted", live ? "" : "not accepted within 180 s");
  if (!live) throw new Error("STOP: Data API rejected the site token");

  const t1 = await rpc(A.token, A.nonce);
  result(true, t1.status === 200 && sameProfile(t1, base), "existing Neon Auth token still accepted, same profile (no disruption)", `HTTP ${t1.status}`);
  if (t1.status !== 200) throw new Error("STOP: existing Neon Auth sessions disrupted");
  const t2 = await rpc(siteJwt({ sub }), A.nonce);
  result(true, sameProfile(t2, base), "site token returns exactly the student's own profile");
  const t3 = await rpc(siteJwt({ sub: randomUUID() }), A.nonce);
  result(true, !sameProfile(t3, base) && JSON.stringify(t3.data ?? "").indexOf(String(sub)) < 0, "cross-account: another sub with this nonce sees none of the student's data", `HTTP ${t3.status} ${t3.code ?? ""}`);
  const t4 = await rpc(A.token, randomUUID());
  result(true, t4.status !== 200 || !sameProfile(t4, base), "nonce still enforced for Neon Auth tokens", `HTTP ${t4.status} ${t4.code ?? ""}`);
  const now = Math.floor(Date.now() / 1000);
  result(true, (await rpc(siteJwt({ sub, iat: now - 900, exp: now - 60 }), A.nonce)).status === 401, "expired site token rejected");
  const other = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  result(true, (await rpc(siteJwt({ sub }, { key: { ...other, kid: siteKey.kid } }), A.nonce)).status === 401, "site kid with a forged signature rejected");
  result(true, (await rpc(siteJwt({ sub }, { key: { ...other, kid: "unknown-kid" } }), A.nonce)).status === 401, "unknown kid rejected");
  const good = siteJwt({ sub }); const [h, , s] = good.split(".");
  result(true, (await rpc(`${h}.${b64u(JSON.stringify({ ...claimsOf(good), sub: randomUUID() }))}.${s}`, A.nonce)).status === 401, "tampered payload rejected");
  result(true, (await rpc(`${b64u(JSON.stringify({ alg: "none", kid: siteKey.kid }))}.${good.split(".")[1]}.`, A.nonce)).status === 401, "alg none rejected");
  const esc = await fetch(`${DATA_API}/profiles?select=user_id`, { headers: { authorization: `Bearer ${siteJwt({ sub, role: "neondb_owner" })}`, "x-psu-session": A.nonce } });
  const escRows = await esc.json().catch(() => null);
  result(true, esc.status !== 200 || (Array.isArray(escRows) && escRows.length <= 1), "role escalation (role neondb_owner) gains no extra rows", `HTTP ${esc.status}`);
  const issEvil = await rpc(siteJwt({ sub, iss: "https://evil.example" }), A.nonce);
  result(false, true, "issuer check", issEvil.status === 401 ? "a wrong iss is rejected" : `a wrong iss is ACCEPTED (HTTP ${issEvil.status}): trust rests on the key only`);
  const audOther = await rpc(siteJwt({ sub, aud: "some-other-api" }), A.nonce);
  result(false, true, "audience check", audOther.status === 401 ? "a foreign aud is rejected" : `a foreign aud is ACCEPTED (HTTP ${audOther.status}); no jwt_audience configured`);

  const B = await signIn(); // a newer login of the same student: D20 displaces A
  const r1 = await rpc(A.token, A.nonce);
  result(true, r1.status !== 200 || !sameProfile(r1, base), "revocation: displaced session's Neon token + old nonce no longer reads", `HTTP ${r1.status} ${r1.code ?? ""}`);
  const r2 = await rpc(siteJwt({ sub }), A.nonce);
  result(true, r2.status !== 200 || !sameProfile(r2, base), "revocation: a valid site token with the old nonce no longer reads", `HTTP ${r2.status} ${r2.code ?? ""}`);
  result(true, (await rpc(siteJwt({ sub }), B.nonce)).status === 200, "the newest session's nonce works with a site token");
} finally {
  if (switched) {
    await neonApi("PATCH", restoreBody);
    say("restored the dev Data API provider to its saved configuration");
  }
  const after = await neonApi("GET");
  writeFileSync(join(OUT, "dataapi-after.json"), JSON.stringify({ ...after, url: "<redacted>" }, null, 1));
  result(true, JSON.stringify(after.settings) === JSON.stringify(before.settings) && (after.auth_provider || "neon_auth") === (before.auth_provider || "neon_auth"),
    "rollback: Data API configuration equals the saved one");
}
const C = await signIn();
const sub = claimsOf(C.token).sub;
const backN = await until(async () => (await rpc(C.token, C.nonce)).status === 200, 120_000);
result(true, Boolean(backN), "rollback: Neon Auth tokens accepted again");
const backS = await until(async () => (await rpc(siteJwt({ sub }), C.nonce)).status === 401, 120_000);
result(true, Boolean(backS), "rollback: site tokens rejected again");
await fetch(`${PREVIEW}/api/auth/sign-out`, { method: "POST", headers: { origin: PREVIEW, cookie: C.cookie, "content-type": "application/json" }, body: "{}" });
say(`summary: ${fails} FAIL (development branch only; production untouched)`);
writeFileSync(join(OUT, "probe.txt"), lines.join("\n") + "\n");
process.exit(fails ? 1 : 0);
