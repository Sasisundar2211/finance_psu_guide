# Pre-launch security review: serverless build (REQ-OPS-03), 2026-09-29 20:15 IST

Scope: `serverless/` at `9fe9940` and later.
- Pages headers and routes.
- Every Pages Function (`/api/auth/*`, `/api/session/claim`, `/api/admin/*`, `/api/assets/*`, `/api/catalog`) and the libraries behind them.
- Public static assets.
- Runtime dependencies.

The database side (grants, RLS, SECURITY DEFINER placement, `search_path`) is enforced by the SQL suite (94 tests, including the structure and hostile-default-privileges tests), so it was not re-derived by hand here.

This is a code review, not a penetration test. It does not replace the load or abuse testing in the capacity plan.

## Findings

| # | Severity | Finding | Status |
|---|---|---|---|
| S1 | Low | **Upload body buffered before the size check.** `POST /api/admin/assets` called `request.formData()`, which reads the whole body into Worker memory (128 MB; Cloudflare accepts bodies up to 100 MB on Free), before the 15 MB PDF limit was checked. It is owner-only (the owner is authorized before parsing), so the impact is limited to an owner, or a stolen owner session, crashing their own request. | **Fixed:** a declared `Content-Length` above 15 MB + 1 MB, or one that is not plain digits, is refused with 413 **before parsing**. A body without a length still gets the post-parse check. Tests: 2 new, 2 mutations caught; vitest 231/231. |
| S2 | Info (production decision) | No `Strict-Transport-Security` header. | Not changed. HSTS is a zone setting (SSL/TLS → Edge certificates) for the production custom domain at 9I. Recommend enabling it with `max-age` ≥ 6 months after the domain is live on HTTPS only, and **not** preloading until the client confirms every subdomain is HTTPS. |
| S3 | Medium (known, tracked) | No per-account sign-in or e-mail throttling, and T0 showed Neon Auth does not limit proxied sign-ins at the measured rate. | Not changed. This is D32, awaiting design approval (release-gate audit §4). |
| S4 | Info | Public origin check on writes: the CMS router requires `Origin` to equal the request origin; the auth proxy and the claim use `isAllowedOrigin` (same origin plus `ALLOWED_ORIGINS`). | OK as designed. `ALLOWED_ORIGINS` must stay empty in production unless a second origin is approved. |

## Checked and found sound

- **Headers (`public/_headers`):** strict CSP (`default-src 'self'`, script and style only self plus jsDelivr, `connect-src` only self plus the Neon Data API host, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), `nosniff`, `X-Frame-Options: DENY`, and `no-store` on account, dashboard and admin pages. Immutable caching applies only to the version-pinned PDF.js folder.
- **Functions scope:** `_routes.json` invokes Functions only for `/api/*`.
- **Auth proxy:**
  - explicit path and method allow-list;
  - cross-origin writes refused;
  - Google is the only social provider;
  - request headers allow-listed, and only `__Secure-neon-auth.*` cookies forwarded;
  - cookies re-issued first-party (`Secure; SameSite=Lax`, no Domain or Partitioned);
  - responses `no-store`;
  - retry headers relayed only as whole seconds 0–3600;
  - upstream failures return a generic 502.
- **Session claim:**
  - Neon Auth validates the cookie; the Worker never parses it.
  - The claim runs as `psu_worker` and fails closed (503) when the database or its secret is missing.
  - Other sessions are revoked as defence in depth.
- **CMS:**
  - Every admin route, including GET preview and catalog, requires the owner.
  - The student PDF and `readable` routes require the current session, and the PDF is re-checked in SQL (`cms_student_asset_key`).
  - The public catalogue is filtered in SQL and again in the service.
  - Storage keys are generated (never from filenames) and prefix-checked.
  - Database errors are mapped to codes, never reflected.
  - PDF responses are `private, no-store`, `inline`, `nosniff`.
- **Identity checks:** every protected database call carries (user, session, nonce) and is re-verified inside Postgres (`cms_actor`, `require_current_session`). The R1a cookie gate stops cookie-less random-nonce probes from reaching the database.
- **Static assets:** all 12 pages load CDN assets with Subresource Integrity. No secret-like strings in `public/`. `config.js` holds only the public Data API URL (git-ignored, generated).
- **Dependencies:** the Worker has **no runtime npm dependencies**; vitest and wrangler are dev-only.
- **Data API surface:** an explicit allow-list test pins the exposed functions (`my_courses`, `my_profile`, `set_username`). Unauthenticated and forged-JWT calls are refused at the gateway (hosted check, `tasks/evidence/my-courses-2026-09-29/`).

## Not covered by this review

- Features not yet built: mock tests, payments (the webhook signature and idempotency rules from D11.1 must be reviewed when built), and question admin.
- Production zone settings: WAF, HSTS, TLS mode.
- Neon project settings for production (`allow_localhost` must be **off**, per Neon's production checklist; it is `true` on the dev branch, per `tasks/evidence/t0-2026-09-29/auth-config.json`).
