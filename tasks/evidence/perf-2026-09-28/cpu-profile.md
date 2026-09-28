# S4 — Worker CPU p99 (finding U1): profile and optimization

Client directive 2026-09-28 item 4. Private PDF delivery stays **through the authenticated Worker** (no direct
R2 links, no presigned URLs — those need a separate security review).

## Symptom

Cloudflare analytics (2026-09-27, `../usage-perf-2026-09-28/`): Pages Functions CPU **p50 3.9 ms, p99 10.6 ms**
against the Workers Free **10 ms** limit, at only ~284 requests/day.

## Profile (`serverless/scripts/profile-cpu.mjs`, local, no network, no secrets)

Pages compiles every file under `functions/` into ONE Worker, so the profiler bundles them the same way and
measures, per route: loading the bundle in a fresh process (cold start), the first request, and 400 warm
requests. `fetch` is stubbed with realistic Neon Auth / Neon SQL-over-HTTP responses. Raw output:
`profile-before.txt`, `profile-after.txt`.

Decomposition (fresh processes, median of 7):

| What is loaded | Load ms |
|---|---|
| nothing (control) | 0 |
| our code only (auth proxy bundle, 4 KB) | 1.1 |
| `@neondatabase/serverless` alone (197 KB) | **12.7** |
| everything Pages ships (225 KB) | 14.0 |

Warm per-request cost of our code was already small (p50 0.03–0.37 ms; the PDF route streams R2 bytes, the
Worker never copies them). **Conclusion:** at this traffic level almost every request starts a fresh isolate,
and ~90 % of that start-up is the Neon driver, of which the Worker uses one function (`neon(url).query`) —
its WebSocket, Pool and TLS code is dead weight. "Cold 1st request" in Node also contains ~27–29 ms of Node's
own first `Request`/`Response` initialisation (printed as the control line); workerd implements those
natively, so that part is not a Worker cost.

## Change

- `serverless/lib/neon-http.js` (new, ~70 lines): the same wire format the driver used (POST
  `https://api.<host>/sql`, `Neon-Connection-String`, raw text + array mode), bool/int2/int4/json/jsonb parsing,
  every other type as raw text (int8 stays text, as with the driver). HTTP 400 errors keep the SQLSTATE in
  `code` so `mapDbError()` and every fail-closed path are unchanged; network/5xx errors carry no code (→ 500/503,
  never a grant). **Security improvement:** unlike the driver, an invalid connection string never appears in
  an error message (the driver echoed it, password included).
- `lib/cms/handler.js`, `functions/api/session/claim.js`: import the new client (one line each).
- `package.json` / lock: `@neondatabase/serverless` removed (no other user).

## Result

| | Before | After |
|---|---|---|
| Functions bundle | 225 KB | **34 KB** (wrangler's compiled Worker: 53 KB) |
| Cold load (all routes) | 12.9–14.5 ms | **2.0–2.1 ms** (−85 %) |
| Warm p50 `/api/catalog` / `/readable` | 0.33 / 0.37 ms | 0.10 / 0.06 ms |
| Warm p50 `/api/assets/:id/pdf` | 1.64 ms | 1.57 ms (stub stream set-up; bytes not touched) |

## Tests

- `test/neon-http.test.js` (12, written first, failed before the module existed): request shape, param
  encoding, array params refused, type parsing incl. `'f'` → `false`, empty result, SQLSTATE → `mapDbError`
  for PSU01/42501/28000/PSU04/PSU09, 5xx/network → no code, malformed body rejected, password never echoed.
- Full vitest **188/188** (was 176). `wrangler pages functions build` compiles.
- Real endpoint (`phase9-development`, read-only query as the migration owner, branch guard first): types
  parsed as expected (`true`/`false`, jsonb object, int4 42, int8 `"9007199254740993"`, uuid, null, text param);
  a raised `PSU09` arrives with `code=PSU09`, `message=NOT_APPROVED`; `cms_nonce_superseded(random)` → `false`.
- Hosted confirmation: see `hosted-after.md` (after the S5 deploy).

## Not changed

- No direct R2 links / presigned URLs. No change to authorization, SQL functions, or the auth proxy.
- Rate limiting on `/api/*` (R1 in the 0004 review) is a production dashboard rule, not code: see S7.
