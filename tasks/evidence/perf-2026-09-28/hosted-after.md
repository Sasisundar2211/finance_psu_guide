# Hosted verification of S4 (CPU) and S5 (caching, tap targets) — cms-dev

- Deployment **`bea875f9`** (commit `8f892b6`, S4 `91f70d1` + S5), alias `cms-dev`, 2026-09-28 23:58:27–23:58:52 IST.
  Previous: `790f00ca` (S1). Known-good rollback target `94334018` still kept.
- Build: `npm run build` with the `phase9-development` Data API URL, 0 pages changed, tree clean.

## S4 — CPU on Cloudflare (Pages Functions analytics, `pagesFunctionsInvocationsAdaptiveGroups`)

Identical anonymous, read-only load in both windows (`load-before.txt`, `load-after.txt`): 15 rounds × (
`GET /api/catalog` → a DB query; `GET /api/assets/readable` with a random nonce → Neon Auth get-session + the 0004
nonce lookup), 10 s apart. All 30 responses per window as expected (200 / 401).

| Window (UTC) | Build | Requests seen | Errors | CPU p50 | p90 | **p99** |
|---|---|---|---|---|---|---|
| 18:24:30–18:27:40 | `790f00ca` (Neon driver) | 37 | 0 | 5.09 ms | 8.39 ms | **10.80 ms** |
| 18:30:50–18:34:00 | `bea875f9` (`lib/neon-http.js`) | 28 | 0 | 4.00 ms | 8.13 ms | **8.23 ms** |

Reading: p99 moved from above the Free 10 ms limit to ~1.8 ms under it; p50 −21 %. The hosted gain is smaller
than the local cold-load gain (−85 %), so the driver was part, not all, of the cost; the remainder is per-request
work that does not depend on our code size (TLS/sub-request set-up for the Neon Auth and Neon HTTP calls, JSON).
Samples are small (≈30 per window, adaptive sampling): **re-measure over a normal day before launch**. If p99 again
approaches 10 ms under real traffic, the remaining options are (a) fewer sub-requests per protected call (e.g.
cache Neon Auth `get-session` for a few seconds per session — needs a security review because it delays
revocation), or (b) Workers Paid (CPU limit 30 s) — a client cost decision. No change was made to authorization.

Functional checks on the new client (real Neon): `/api/catalog` 200 `[]`, `private, no-store`; random nonce →
401; **E1–E9 hosted: 36 PASS / 0 FAIL** (3 MANUAL already owner-confirmed, 1 INFO), which exercises
`claim_session` and the single-session nonce through `lib/neon-http.js` (`e2e-E1-E9-hosted-after.txt`;
3 throwaway accounts deleted by the script).

## S5 — caching headers (as served by the alias)

| Path | Cache-Control | Expected |
|---|---|---|
| `/static/vendor/pdfjs-6.3.289/pdf.worker.min.mjs` | `public, max-age=31536000, immutable` | cached (P1) |
| `/static/vendor/pdfjs-6.3.289/wasm/openjpeg.wasm` | `public, max-age=31536000, immutable` | cached |
| `/static/js/reader.js`, `/`, `/library/read/` | `public, max-age=0, must-revalidate` (Pages default) | unchanged, revalidated |
| `/accounts/login/` | `no-store` | unchanged |
| `/api/catalog`, `/api/assets/readable` | `private, no-store, max-age=0` | authenticated/API never cached |

Private PDFs (`/api/assets/:id/pdf`, `/api/admin/assets/:id/preview`) are Function responses with
`private, no-store` set in code (`lib/cms/service.mjs`) and are never matched by `_headers`; guarded by
`test/build-config.test.js`.

## S5 — tap targets and mobile layout (375 × 812, headless Chromium, anonymous)

| Page | Horizontal overflow | Links below 24 px | Fixed links (height) |
|---|---|---|---|
| `/` | no (375) | none* | footer Home / Log in / Create account = 30 px (were 19–20) |
| `/library/` | no | none* | footer 30 px |
| `/accounts/login/` | no | none* | Forgot password? / Create an account = 31 px; footer 30 px |
| `/accounts/signup/` | no | none* | Log in = 31 px; footer 30 px |
| `/accounts/password/reset/` | no | none* | Back to log in = 31 px; footer 30 px |

\* Only the "Skip to main content" link reports 1 × 1 px: it is visually hidden until focused (keyboard users),
by design. Anonymous `/library/read/?id=…` redirects to login (unchanged). Screenshots: `screenshots/M-375-*.png`.
The logged-in reader at 375 px was verified in S3 (`../cms-dev-2026-09-28-jpx/`, `J08-*-375x812`).
