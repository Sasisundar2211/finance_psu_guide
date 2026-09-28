# Rate limiting — verified options and a specific proposal (N3)

Client directive 2026-09-29 item 3: no blanket 60/10 s rule; verify what our plan offers, whether the `pages.dev`
preview can be protected, and which sensitive routes to cover. **Proposal only: nothing configured, no DNS or
production change.** Verified 2026-09-29 02:55–03:05 IST.

## 1. What is verified

| Fact | Source |
|---|---|
| The account has one zone: **`financepsuguide.com`, plan "Free Website", active** | Cloudflare API `GET /zones` (read-only, wrangler login) |
| Rate limiting rules on **Free: 1 rule**; counting by **IP only**; counting period **10 s**; mitigation timeout **10 s**; action applied for the duration (throttling only via a challenge action); Pro: 2 rules, periods ≤ 1 min, timeouts ≤ 1 h | developers.cloudflare.com/waf/rate-limiting-rules/ ("Availability"), …/parameters/ (docs "Last updated Apr 29, 2026") |
| WAF / rate limiting rules are **zone** rules: they apply to hostnames inside `financepsuguide.com` only | same docs ("Create a rate limiting rule … for a zone") |
| ⇒ **`*.pages.dev` previews (`cms-dev`, `phase9-dev`) cannot be covered by a WAF rule** — `pages.dev` is not our zone | follows from the above |
| The Workers **Rate Limiting binding** exists (per-location, period 10 or 60 s, "permissive, eventually consistent") but **Pages Functions do not list it** among supported bindings (KV, DO, R2, D1, Vectorize, AI, Service bindings, Queues, Hyperdrive, Analytics Engine, vars, secrets) | developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/, …/pages/functions/bindings/ |
| Whether the zone already uses its single rate-limit rule: **not verified** — the wrangler token has no zone-rulesets permission (API 403) | owner to check: Dashboard → financepsuguide.com → Security → WAF → Rate limiting rules |

## 2. Route sensitivity (all Worker routes that exist today)

| Route | Method | Risk if abused | Existing protection | Cover with the one Free rule? |
|---|---|---|---|---|
| `/api/auth/sign-in/email` | POST | credential stuffing / password guessing | Neon Auth's own limiter (we hit its 429 in testing) | **yes** |
| `/api/auth/sign-up/email` | POST | fake accounts, verification e-mails (Brevo quota) | Neon Auth limiter | **yes** |
| `/api/auth/request-password-reset` | POST | e-mail bombing a victim, Brevo quota | neutral response, Neon Auth limiter | **yes** |
| `/api/auth/send-verification-email` | POST | e-mail bombing, Brevo quota | Neon Auth limiter | **yes** |
| `/api/auth/reset-password` | POST | token guessing (tokens are long random) | single-use tokens | **yes** (cheap to include) |
| `/api/session/claim` | POST | DB work per call | requires a valid Neon Auth session | no (authenticated) |
| `/api/auth/get-session`, `/api/auth/token` | GET | Worker quota | cheap, needed on every page | no |
| `/api/auth/sign-in/social`, `sign-out` | POST | low | redirect to Google / session end | no |
| `/api/assets/*`, `/api/admin/*` | GET/POST | Worker/Neon quota | session + nonce validated per request; **R1a**: cookie-less random-nonce calls no longer reach the DB | no (second rule if Pro) |
| `/api/catalog` | GET | Worker quota | public, one DB call | no |
| future Razorpay webhook (9G) | POST | — | HMAC | **must never be IP rate-limited** (Razorpay retries from shared IPs) |

## 3. Proposal

### P-A (production zone, at 9I, after approval) — the single Free rule on credential/e-mail endpoints

| Field | Value |
|---|---|
| Name | `psu-auth-write-limit` |
| Expression | `(http.request.method eq "POST" and http.request.uri.path in {"/api/auth/sign-in/email" "/api/auth/sign-up/email" "/api/auth/request-password-reset" "/api/auth/send-verification-email" "/api/auth/reset-password"})` |
| Characteristics | IP (only option on Free) |
| Period | 10 s (only option on Free) |
| Requests | **20** per 10 s per IP |
| Action | Block for 10 s (response code defaults to **429**, configurable 400–499 per the parameters docs; our pages show a non-2xx as an error, never as success — lesson 2026-09-27) |

Why 20: one person needs 1–3 of these POSTs per minute; 20 in 10 s from one IP is far beyond a person but
leaves room for a classroom behind one NAT address logging in together. **Calibrate before launch** with the
expected largest same-IP group (e.g. a coaching centre), because IP is the only Free characteristic.
Why not `/api/assets/*` / `/api/admin/*`: they are already authenticated per request, R1a removed the
database cost of anonymous probes, and Free allows only one rule — the credential and e-mail endpoints carry
the higher abuse and cost risk.

If the zone moves to **Pro** later (a client cost decision): add `psu-api-read-limit` — `starts_with(path,
"/api/assets/") or starts_with(path, "/api/admin/")`, IP, 60 s, 240 requests, block 60 s.

Verification plan (at 9I): after enabling, from the operator's IP send 25 POSTs to
`/api/auth/request-password-reset` for a test address within 10 s → expect 429 after ~20; wait 10 s → 200 again;
then run E1–E9 on production. Rollback: disable the rule (immediate).

### P-B (previews, now possible without DNS): restrict who can reach `*.pages.dev` previews

The previews cannot get a WAF rule. The documented Cloudflare way to keep previews private is **Cloudflare
Access on preview deployments** (Pages project → Settings → General → "Enable access policy"; per the Pages docs
this "will restrict viewing project deployments to your Cloudflare account" — verified 2026-09-29,
developers.cloudflare.com/pages/configuration/preview-deployments/). Effect: only members of the client's
Cloudflare account can open `cms-dev`/`phase9-dev`; bots never reach the Functions. Allowing other named testers
means editing the Access policy (Zero Trust; seat limits not verified here). Trade-offs: every tester signs in to Access first; automated hosted suites (`e2e_live.py --app`,
browse runs) would need an Access service token. **Recommended before real client content is uploaded to a
preview**; needs a separate approval (it changes who can reach the previews).

### Not recommended

- Blanket per-IP limit on `/api/*` (breaks shared-IP users, no benefit on authenticated routes).
- Hand-built limiter in KV (Free KV write quota, inaccurate) or a new Worker + service binding for the rate-limit
  binding (new component; only worth it if previews must stay public and abuse appears).

## 4. Decisions needed

1. Approve P-A (rule text and 20/10 s) for 9I; name the largest expected same-IP group for calibration.
2. Owner: confirm in the dashboard that the zone's single rate-limiting rule slot is free.
3. Decide P-B (Access on previews) now or before the first real-content upload.
