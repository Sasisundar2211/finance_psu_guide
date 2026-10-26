# D47 — technical SEO release (prepared 2026-10-20, NOT deployed to production)

Status: **cms-dev accepted; production gate reached — STOP.** The owner authorizes the production deploy separately.
D47 is application-only (no `serverless/db` change) and is **not** combined with migration 0020 (evidence branch
`evidence/production-0020-2026-10-17`, refreshed 2026-10-20, still not applied).

| Item | Value |
|---|---|
| Production before D47 | Pages `137d252e` (commit `37146d6`) — rollback target |
| Release commit | `cebba2a3f44a1c7bd62b733868aa256b233a849f` (branch `fix/d47-seo`, from `37146d6`; release worktree `D:/financepsuguide-d47-deploy`, detached, clean) |
| cms-dev | deployment `8df61f45` (was `6f60a51f` = `37146d6`) |
| Decision | `docs/DECISIONS.md` D47-1 … D47-6 |

## 1. Source changes (`git diff 37146d6 cebba2a`, 36 files, +296/−1)

- `serverless/public/sitemap.xml` (new): the 10 public indexable pages on `https://financepsuguide.com`.
- `serverless/public/robots.txt` (new): only `Sitemap: https://financepsuguide.com/sitemap.xml` (Cloudflare's managed
  robots.txt is prepended on the custom domain; its rules are unchanged).
- `serverless/public/favicon.svg`, `favicon.ico` (new): the existing `.brand-mark` (navy tile, gold FP); ICO = 16/32/48 PNG frames rendered from the SVG.
- 27 HTML files: two `<link rel="icon">` lines each; the 10 indexable pages also get one `<link rel="canonical">` and
  (9 of them) one `<meta name="description">`; the homepage keeps its existing description.
- `serverless/scripts/build-config.mjs`: `_headers` gains `X-Robots-Tag: noindex` for `https://:project.pages.dev/*`
  and `https://:version.:project.pages.dev/*`.
- Tests: `test/seo.test.js` (new, 12), `test/build-config.test.js` (+2), `test/site-content.test.js` (nav check narrowed
  to the stamped header partial, because a `<head>` canonical is not a nav link; the assertion on the nav is unchanged).
- `docs/DECISIONS.md`: D47.

Unchanged: Pages Functions, SQL, `pages.js`/`reader.js`/auth JS, CSP, `wrangler.toml`, analytics switch (OFF in production), R2.

## 2. Tests

| Suite | Result | Log |
|---|---|---|
| New D47 tests on production baseline `37146d6` | 10 FAIL (one per D47 behaviour), 10 PASS (guards that must hold before and after) | session record |
| Same tests on `cebba2a` | 20/20 PASS | — |
| vitest (full) | 950/950 (949 in a fresh checkout before the build: `site-content` creates one test per `static/js` file and `config.js` is a git-ignored build output — pre-existing since D43) | 02, 07 |
| SQL (local PG 18) | 394/394 | 06 |
| scripts | 71/71 | 06 |
| Django reference | 559/559 | 06 |
| Guarded cms-dev deploy (`deploy-cms-dev.sh`: guard, clean tree, vitest, SQL, scripts, build) | PASS → `8df61f45` | 02 |
| D47 smoke on cms-dev (`03_smoke_d47.sh`) | 62/62 | 03 |
| Hosted auth E2E on cms-dev (`e2e_live.py`, throwaway accounts deleted) | 36 PASS, 0 FAIL, 3 MANUAL (real inbox ×2, Google consent) | 05 |
| Browser, cms-dev, 1366 px and 360 px, 12 pages | no overflow, 2 icons each, canonical only on indexable pages, 1 H1, 0 broken images; favicons 200 with correct types; 0 beacon scripts | 04 |
| Production deploy script, dry run | all guards PASS; nothing deployed | 07 |
| Secret scan (gitleaks, staged diff) | no leaks | — |

Not run by Claude: the signed-in owner/student PDF journeys (`test/hosted/p1|p2|p3.browse.sh`) need a person to sign in in a headed browser. D47 changes nothing on that path; optional owner run.

## 3. Before / after (D47 smoke, same script)

| Target | Result |
|---|---|
| Production now (`137d252e`) | 38 PASS / **27 FAIL** — all 27 are D47 items: sitemap 404, no Sitemap line, 10 missing canonicals, 9 missing descriptions, favicon 404 (×3 checks), pages.dev alias indexable |
| cms-dev with D47 (`8df61f45`) | **62 PASS / 0 FAIL** — includes every unchanged check: CSP identical to `37146d6`, anonymous admin/auth APIs 401, every entitled PDF 401 |

## 4. Production deploy (owner-authorized step; not combined with 0020)

**Guard v2 (2026-10-20 16:15 IST).** The three Razorpay production secrets were installed after the first guard was
written, so step 3 now REQUIRES `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` together (names
only) and still refuses SMS, any other `RAZORPAY_*` (e.g. an `RAZORPAY_ALLOW_LIVE` override) and collection overrides.
New: 1c D47 scope (paths allow-list + only-added SEO head tags / pages.dev rules), 3b production has 0 price plans
(read-only) — this deploy loads the Razorpay secrets, so it must not coincide with anything being purchasable.
Gate functions: `tooling/lib_gates.sh`; tests `tooling/test_gates.sh` 33/33 (log 09); full dry run PASS, nothing
deployed (log 10).

```bash
cd /d/financepsuguide-d47-evidence/tasks/evidence/production-d47-2026-10-20/tooling
SHA=cebba2a3f44a1c7bd62b733868aa256b233a849f bash 02_deploy_d47.sh --deploy
# typed confirmation:  DEPLOY D47 cebba2a TO PRODUCTION
```

Acceptance immediately after:
```bash
bash 03_smoke_d47.sh https://financepsuguide.com https://137d252e.finance-psu-guide.pages.dev false   # expect 0 FAIL
```
It must show: sitemap 200 `application/xml`; robots.txt = Cloudflare managed block + our Sitemap line; canonical and
description on the 10 pages; **no** `X-Robots-Tag` on financepsuguide.com pages; `noindex` on `finance-psu-guide.pages.dev`;
`/admin/` still `noindex, nofollow`; CSP identical to `137d252e`; `analyticsCollection:false`; admin/auth APIs 401; every entitled PDF 401.
Then (owner, optional): Google Search Console → Sitemaps → submit `https://financepsuguide.com/sitemap.xml`.

## 5. Rollback

D47 is static/headers only; no data to undo. Pages instant rollback to `137d252e` (DEPLOYMENT.md §Pages):
Cloudflare dashboard → Workers & Pages → finance-psu-guide → Deployments → `137d252e` → **Rollback to this deployment**.
Verify: `curl -s -o /dev/null -w '%{http_code}' https://financepsuguide.com/sitemap.xml` → 404 and the smoke returns to 38/27.
Source rollback: `git revert cebba2a`. cms-dev rollback: redeploy `6f60a51f` the same way (preview environment).

## 6. Cloudflare Web Analytics beacon (owner dashboard action — not a code change)

Evidence (read-only):
- The beacon (`static.cloudflareinsights.com/beacon.min.js`, site token beginning `31f371`) is injected on
  `financepsuguide.com` only — **not** on `finance-psu-guide.pages.dev` or `137d252e.finance-psu-guide.pages.dev`, which serve the same build.
- The Pages project has **no** Web Analytics tag/token (`build_config.web_analytics_*` empty), so *Workers & Pages → Metrics → Web Analytics* is not the source.
- Therefore the source is the **account Web Analytics site for financepsuguide.com with automatic setup** (the Cloudflare
  proxy injects the snippet into proxied HTML). The site record itself could not be read: the wrangler OAuth token lacks
  the Web Analytics scope (HTTP 403) — the owner confirms it in step 2.

Owner steps:
1. dash.cloudflare.com → the Finance PSU Guide account → **Web Analytics** (under *Analytics & Logs*).
2. Find the site **financepsuguide.com** → **Manage site**. (Its JS snippet token starts with `31f371`.)
3. Under automatic setup choose **Disable** ("The JS Snippet will not be injected") → save.
4. Change nothing else: not the CSP, not *Pages → Metrics*, not the zone. Collection stays OFF (D38).
5. Tell engineering; it runs `bash 04_verify_beacon_off.sh` (real browser): expect 5 PASS + "CSP unchanged".
   Before the change it reports the beacon on all 5 pages (log 08).

## 7. Refund policy — wording that needs owner approval (not changed)

`serverless/public/refund-policy/index.html:77`, §2 "How to Request a Refund":
> To request a refund, please contact us at:
> Email: financepsuguide@gmail.com
> **Please include:**   ← nothing follows; §3 starts immediately

The client source `serverless/design/client-assets/legal/Finance_PSU_Guide_Refund_Cancellation_Policy.txt:26` (and the PDF)
has the same empty list. Missing text = **the list of details a refund request must contain**. Engineering will not write it.
The owner supplies the exact approved items (or approves removing the "Please include:" line). The same policy's §14 already says
"Please include your order or transaction number whenever possible…" — for the owner's reference only.
On approval: change the .txt source and the page together (the word-for-word test compares them), as a separate small release.

## 2026-10-26 re-check (production now has migrations 0020 and 0021; still NOT deployed)

Logs: `logs-2026-10-26/`.
- Guard 1b read the ledger through the 0020 release worktree and correctly REFUSED once 0021 was applied (unknown
  migration). Fixed to read through the 0021 release worktree and to require exactly `applied: 20; pending: 0`.
- Guarded dry run from `cebba2a`: every guard OK — scope SEO-only, ledger 20/0, wrangler.toml unchanged, secret names
  as reviewed, **0 price plans**, vitest 950/950, production build checks, rollback target recorded (Pages `137d252e`
  = `37146d6`). Nothing deployed. (01)
- Remote CI: `cebba2a` has no CI run (its tree predates the workflow). `ci/d47-release-check` (`222895c`) = `cebba2a`
  + the workflow file only, `serverless/` byte-identical: serverless-ci **success**, run 40309457123. (02)
