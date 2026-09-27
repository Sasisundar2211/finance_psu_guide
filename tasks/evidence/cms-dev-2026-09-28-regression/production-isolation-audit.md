# Production-isolation audit — read-only (2026-09-28)

Methods: Cloudflare API **GET** calls with the operator's existing wrangler login (token never printed;
secret values never read), `wrangler pages deployment list`, Neon API **GET** (metadata only). No
connection was made to the production database, no object body was read from any bucket, nothing was
written anywhere during the audit.

| # | Check | Result |
|---|---|---|
| I1 | Pages project `finance-psu-guide`: production branch | `main` (never deployed by this work; nothing merged to `main`) |
| I2 | Production deployments | **none** (`deployment list --environment production` empty; `canonical_deployment` null) |
| I3 | Production bindings | **none**: no R2, vars, secrets, KV, D1 or services. The CMS fails closed without `CMS_R2_PREFIX` + bucket |
| I4 | Preview bindings | R2 `CMS_BUCKET → finance-psu-content-dev`, `CMS_R2_PREFIX=dev`; secrets `NEON_AUTH_BASE_URL`, `NEON_WORKER_DATABASE_URL` present (values not read) |
| I5 | Custom domains on the project | only `finance-psu-guide.pages.dev`; main domain and DNS untouched |
| I6 | R2 buckets | `finance-psu-backups`, `finance-psu-content` (production), `finance-psu-content-dev`; **all three private** (r2.dev disabled, 0 custom domains) |
| I7 | Production bucket `finance-psu-content` | **0 objects** (listing with no prefix, `dev/`, `prod/`, `assets/`). Closes the item left NOT CONFIRMED on 2026-09-27 |
| I8 | Dev bucket | exactly 1 object: `dev/assets/2a98c2ea-….pdf`, 1451 bytes (the synthetic test file) |
| I9 | Neon branches | `production` (default) and `phase9-development` only. Migrations 0001–0004 and the CMS Worker target are the dev endpoint `ep-twilight-voice-…`; the browser Data API host (`config.js`, CSP) is the same dev endpoint |
| I10 | Production compute activity | `ep-square-haze-…` (production) last active **2026-09-27 10:05Z** — before any cms-dev work (hosted runs began ≈17:10Z). No CMS test traffic reached production |
| I11 | `phase9-dev` preview | unchanged (deployment `e6485a25`, old 9B build still serving) |
| I12 | Live payments | not configured on any environment in this project (no Razorpay variables or routes) |

Not verified here (would need a production database connection, deliberately not made): the absence
of the `cms` schema on the `production` branch. I9 and I10 are the indirect evidence. The production
compute also showed activity at 10:05Z on 2026-09-27, whose source this audit did not identify. Worth
checking in the Neon console if unexpected.
