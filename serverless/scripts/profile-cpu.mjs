// Local CPU profile of the Pages Functions (finding U1: CPU p99 at the Workers Free 10 ms limit).
//
//   node scripts/profile-cpu.mjs          # bundle like Pages, then cold + warm timings per route
//
// Pages compiles every file under functions/ into ONE Worker script, so the script is
// bundled here the same way (esbuild, workerd conditions) and each measurement loads that
// single file. No network, no secrets: global fetch is stubbed with realistic Neon Auth and
// Neon SQL-over-HTTP responses, so the numbers include our code AND the Neon driver's own
// request/response handling, but no I/O wait (Workers bill CPU, not waiting).
//
// process.cpuUsage() ticks at ~15.6 ms on Windows, so requests are timed with the
// high-resolution clock; with the network stubbed that is an upper bound of CPU.
// Node runs the same V8 as workerd: absolute numbers depend on the machine, ratios hold.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const A = "44444444-4444-4444-8444-444444444444";

// ---- stubbed network ----
const sessionBody = JSON.stringify({ user: { id: U, name: "x" }, session: { id: S, userId: U } });
// The driver asks for array mode + raw text output: rows are arrays of text values.
const sql = (fields, row) => new Response(JSON.stringify({ command: "SELECT", rowCount: 1, rowAsArray: true,
  fields: fields.map(([name, dataTypeID]) => ({ name, dataTypeID })), rows: [row] }));
const catalog = JSON.stringify(Array.from({ length: 30 }, (_, i) => ({
  id: A, title: `Doc ${i}`, kind: "MCQ_PDF", subjectTitle: "S", chapterTitle: "C", accessPolicy: "entitled" })));
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("/get-session")) {
    return new Response(sessionBody, { headers: { "content-type": "application/json", "set-auth-jwt": "x.y.z" } });
  }
  if (u.endsWith("/sql")) {
    const q = JSON.parse(init.body).query;
    if (q.includes("claim_session")) return sql([["status", 25], ["nonce", 2950]], ["ok", N]);
    if (q.includes("cms_actor")) return sql([["r", 3802]], [JSON.stringify({ id: U })]);
    if (q.includes("cms_student_asset_key")) return sql([["r", 25]], [`dev/assets/${A}.pdf`]);
    if (q.includes("cms_student_readable")) return sql([["r", 3802]], [JSON.stringify([A])]);
    if (q.includes("cms_published_catalog")) return sql([["r", 3802]], [catalog]);
    return sql([["r", 25]], [null]);
  }
  return new Response("{}", { headers: { "content-type": "application/json" } });
};
const pdf = new Uint8Array(2_000_000);
const env = {
  NEON_AUTH_BASE_URL: "https://auth.invalid/neondb/auth",
  NEON_WORKER_DATABASE_URL: "postgresql://psu_worker:x@ep-x.invalid/neondb?sslmode=require",
  CMS_R2_PREFIX: "dev",
  CMS_BUCKET: { get: async () => ({ body: new Blob([pdf]).stream(), size: pdf.length, httpEtag: "e" }) },
};
const req = (path, init = {}) => new Request("https://cms-dev.example" + path, {
  ...init, headers: { cookie: "__Secure-neon-auth.session_token=t", "x-psu-session": N,
    origin: "https://cms-dev.example", "content-type": "application/json" } });
const ctx = (request, path) => ({ request, env, params: { path }, waitUntil: () => {} });
const ROUTES = {
  "GET /api/auth/get-session": (m) => m.auth(ctx(req("/api/auth/get-session"), ["get-session"])),
  "POST /api/session/claim": (m) => m.claim(ctx(req("/api/session/claim", { method: "POST", body: "{}" }))),
  "GET /api/catalog (30 items)": (m) => m.catalog(ctx(req("/api/catalog"))),
  "GET /api/assets/readable": (m) => m.assets(ctx(req("/api/assets/readable"))),
  "GET /api/assets/:id/pdf (2 MB)": async (m) => {
    const r = await m.assets(ctx(req(`/api/assets/${A}/pdf`)));
    await r.body?.cancel(); // the runtime streams the bytes; the Worker never touches them
    return r;
  },
};

async function timed(fn) {
  const t = performance.now();
  const r = await fn();
  return [performance.now() - t, r];
}

// ---- child: one fresh isolate-like process = one cold start ----
if (process.argv[2] === "--control") {
  // Node's own first Request/Response/fetch use, with nothing loaded. workerd has these
  // natively, so subtract this from "cold 1st request" to get the application's share.
  const [first] = await timed(async () => { new Request("https://x.invalid/"); await new Response("{}").json(); });
  process.stdout.write(String(first));
  process.exit(0);
}
if (process.argv[2] === "--cold") {
  const [load, m] = await timed(() => import(pathToFileURL(process.argv[3]).href));
  const [first, r] = await timed(() => ROUTES[process.argv[4]](m));
  process.stdout.write(JSON.stringify({ load, first, status: r.status }));
  process.exit(0);
}

// ---- parent ----
const { build } = await import("esbuild");
const bundle = join(mkdtempSync(join(tmpdir(), "psu-cpu-")), "worker.mjs");
const entry = ["auth/[[path]].js", "session/claim.js", "catalog.js", "assets/[[path]].js"]
  .map((f, i) => `export { onRequest as ${["auth", "claim", "catalog", "assets"][i]} } from ${JSON.stringify(join(root, "functions/api", f))};`)
  .join("\n");
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: "js" }, bundle: true, format: "esm",
  platform: "neutral", mainFields: ["workerd", "worker", "browser", "module", "main"],
  conditions: ["workerd", "worker", "browser"], outfile: bundle, metafile: true, logLevel: "error" });
const bytes = Object.values(out.metafile.outputs)[0].bytes;
console.log(`bundle (all Functions, as Pages ships them): ${(bytes / 1024).toFixed(0)} KB`);

const COLD = Number(process.env.COLD || 7);
const ITER = Number(process.env.ITER || 400);
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const m = await import(pathToFileURL(bundle).href);
const rows = [];
for (const name of Object.keys(ROUTES)) {
  const cold = Array.from({ length: COLD }, () =>
    JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--cold", bundle, name]).toString()));
  for (let i = 0; i < 50; i++) await ROUTES[name](m); // JIT warm-up
  const warm = [];
  for (let i = 0; i < ITER; i++) warm.push((await timed(() => ROUTES[name](m)))[0]);
  warm.sort((a, b) => a - b);
  rows.push({ route: name, status: cold[0].status, "cold load ms": +med(cold.map((c) => c.load)).toFixed(2),
    "cold 1st request ms": +med(cold.map((c) => c.first)).toFixed(2),
    "warm p50 ms": +warm[ITER >> 1].toFixed(3), "warm p99 ms": +warm[Math.floor(ITER * 0.99)].toFixed(3) });
}
console.table(rows);
const control = med(Array.from({ length: COLD }, () =>
  Number(execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--control"]).toString())));
console.log(`control: Node's own first Request/Response with nothing loaded = ${control.toFixed(2)} ms ` +
  "(Node-only; not present in workerd; subtract it from 'cold 1st request')");
