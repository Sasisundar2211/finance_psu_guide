# Development hosting usage and mobile/performance checks — 2026-09-28 (14:22–14:27 IST)

All read-only or anonymous: Cloudflare GraphQL analytics and Neon API with existing operator logins
(tokens never printed), anonymous page loads of the `cms-dev` preview, and the local render harness
(`serverless/test/compat/`). No logins, no uploads, no writes, no production traffic.

## 1. Usage against free-tier limits (last 7 days, account-wide)

| Resource | Free limit | Measured | Use of limit | Source |
|---|---|---|---|---|
| Pages Functions / Workers requests | 100 000 / day | **284** on 2026-09-27 (hosted test day), 5 on 2026-09-28 (to ≈14:23) | 0.28 % peak day | GraphQL `pagesFunctionsInvocationsAdaptiveGroups` |
| Function errors | — | 0 | — | same |
| **CPU time per invocation** | **10 ms** (Free) | **p50 3.9 ms, p99 10.6 ms** (09-27); p50 6.8 ms, p99 10.0 ms (09-28, 5 requests) | **p99 at the limit** | same (`cpuTimeP50/P99`, µs) |
| R2 storage | 10 GB-month | 0 B in all three buckets (dev bucket held 1 451 B on 09-27, removed) | 0 % | `r2StorageAdaptiveGroups` |
| R2 Class A (writes/lists) | 1 M / month | ≈ 40 account-wide, 7 days | ≈ 0 % | `r2OperationsAdaptiveGroups` |
| R2 Class B (reads) | 10 M / month | 17 GetObject/HeadObject | ≈ 0 % | same |
| Neon storage | 0.5 GB / project | branches: dev 33.4 MB, production 32.2 MB (logical) | ≈ 7 % each | Neon API |
| Neon compute (CU-hours) | 100 CU-h / month (Free) | **not measurable by API on the Free plan** (`consumption_history` → 403 "Launch plans and above"; project counters report 0) | unknown | Neon API |
| Neon endpoint settings | — | 0.25–2 CU autoscaling; autosuspend default (`suspend_timeout_seconds: 0`) | — | Neon API |

Production bucket `finance-psu-content`, all operations since creation: bucket creation + lists (09-25),
**one `GetObject` → 404 at 2026-09-27 17:00Z** (the earlier session's isolation lookup for the synthetic
key: object absent), four `ListObjects` at 21:00Z (the read-only audit). No object was ever stored there.

### Findings

- **U1 — CPU p99 at the Free 10 ms limit.** No errors so far, but a sustained p99 above 10 ms risks
  Error 1102 on the Free plan. Pages analytics give no per-route split; likely candidates are the auth
  proxy/claim (JSON + Neon Auth round trip) and CMS multipart uploads. **Recommendation:** measure per route
  in a local `wrangler pages dev` run with `--inspect`/timers before launch, and keep uploads owner-only.
- **U2 — PDF opens cost Worker requests.** `QUOTA.md` modelled PDFs as presigned R2 GETs (bytes free of
  Worker requests). The CMS as built streams every PDF **through** the Worker: each open = 1 Worker request
  + 1 R2 Class B read, and the bytes pass through the Worker. Fine at dev volume; at scale it moves PDF
  traffic onto the 100 000/day quota (`QUOTA.md` "Heavy" profile: 15 PDF opens/student/day). Decision for
  the client/architect before launch: keep streaming (simpler, no URL ever leaves) or move to 60 s presigned
  GETs as D11.4/D24 originally specified.
- **U3 — Neon compute unknown.** Ask the owner for a screenshot of the Neon console *Usage* page, or budget
  from the feasibility harness (2026-09-26: Free plan insufficient at ≤100 CU-h/month for the D27 target).

## 2. Mobile / performance (anonymous pages, `cms-dev`, 375 × 812, headless Chromium, home Wi-Fi)

| Page | TTFB | Load | Requests | Horizontal overflow | Body font |
|---|---|---|---|---|---|
| `/` first ever load (cold DNS/TLS) | 2 995 ms | 3 299 ms | 8 | no | 16 px |
| `/` warm (3 runs) | 61–66 ms | 142–153 ms | 8 | no | 16 px |
| `/library/` | 80 ms | 183 ms | 9 | no | 16 px |
| `/accounts/login/` | 58 ms | 150 ms | 8 | no | 16 px |
| `/accounts/signup/` | 276 ms | 357 ms | 8 | no | 16 px |

Transfer sizes (Brotli, as served):

| Asset | Raw | On the wire |
|---|---|---|
| HTML page | 4.8–6.6 KB | 1.5–1.8 KB |
| `site.css` + own JS (auth, nav, pages) | 36 KB | 11.7 KB |
| Bootstrap CSS + JS (jsDelivr) | 313 KB | 57.7 KB |
| **Public page total** | — | **≈ 70 KB** |
| Reader extra: `pdf.min.mjs` + `pdf.worker.min.mjs` | 1.72 MB | **506 KB** (loaded only when a document is opened) |

Reader render time (local harness with the production CSP, fixed reader, 375 px, desktop CPU; time from
navigation until the page is visible; page fits the stage, no overflow):

| Fixture | Run 1 | Run 2 |
|---|---|---|
| JPEG | 633 ms | 427 ms |
| JBIG2 (JS fallback decoder) | 511 ms | 486 ms |
| JPEG 2000 (JS fallback decoder) | 1 318 ms | 1 980 ms |

### Findings

- **P1 — Cache headers.** Every static file is `max-age=0, must-revalidate` (Pages default), so repeat visits
  revalidate each asset. The PDF.js folder is version-pinned (`pdfjs-6.3.289/`); `Cache-Control: public,
  max-age=31536000, immutable` for `/static/vendor/*` in `_headers` would save ~506 KB of revalidation per
  reader visit on slow networks. Low-risk; not changed (awaiting approval).
- **P2 — JPEG 2000 decode cost.** The JS fallback is ~3–4× slower than JPEG on a desktop; on a low-end phone a
  JPEG 2000 page may take several seconds. Options for the client: allow `'wasm-unsafe-eval'` in the CSP
  (PDF.js then uses its faster WebAssembly decoders), or ask for PDFs exported with JPEG images (the
  pre-flight checker reports `JPXDecode`).
- **P3 — Small tap targets (minor, accessibility).** On each page 4–6 links are 19–20 px tall (form footer
  "Forgot password? / Create an account", footer links). WCAG 2.2 AA 2.5.8 asks for ≥ 24 px (inline links in
  a sentence are exempt; footer list links are not). Fix: padding on `.site-footer a` and the form footer links.
- **P4 — Cold first visit ≈ 3 s** (one-off DNS/TLS on this network); warm loads ≈ 150 ms.

Not done (needs devices or approval): real low-end Android/iOS runs, throttled 3G profile, logged-in pages
(needs test accounts), load tests.

Screenshots: `screenshots/P-home-375.png`, `screenshots/P-reader-jbig2-375.png`.
