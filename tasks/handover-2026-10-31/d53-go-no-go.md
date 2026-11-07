# D53 final release gate, 2026-11-02

**Final SHA: `179930878598792389833ad85f07d57bdbc8270a`**, draft PR #24. **Deployed, confirmed 2026-11-02: Pages `7ff2ac44`, post-deploy verifier 50 PASS, 0 FAIL.** The text below is the gate as written before that. At the time, production was on D51 `e8fb7cc1`, ledger 21/0, `RAZORPAY_ALLOW_LIVE="false"`, 0 price plans. **Rollback ID: `e8fb7cc1`.**

| Decision | Status |
|---|---|
| Release D53 | **GO, after the owner's typed authorization**, and after the zone cache check below |
| Production-scale launch, or any capacity claim | **BLOCKED** ([load test](d53-load-test.md)) |
| Razorpay LIVE | **Blocked**, out of scope |
| D54 authentication fix | **Proposed only**, not in this release |

## Evidence on this exact commit

| Check | Result |
|---|---|
| Vitest / SQL / tooling | 1083 / 427 / 71 pass |
| CI | serverless-ci success, runs 41456477932, 41456467378 |
| Gitleaks | Exit 0, range `6577815..1799308` |
| Dependency audit | Production: 0 vulnerabilities |
| Guarded dry run | PASS, nothing deployed. `--deploy` itself not yet exercised |
| Independent review | No Critical or Important findings. 4 Low in tooling and docs, fixed on the D54 branch to keep this commit's evidence intact |
| Auth and security suite | 36 PASS + 3 MANUAL. One earlier run stopped on a transient 503 at sign-in; kept in evidence |
| Sign-in limiter | PASS |
| Regression, hosted | Main 54/54 (outdated "toggle hidden" corrected), reader 7/7, hero 19/19, mobile 24/24 |
| Mock browser | 54/54 (two more outdated dark expectations corrected) |
| Hero geometry | 39/39 |
| Routes x themes x widths | 36 routes at 7 widths: light 266/266, dark 266/266 |
| Real data, both themes | Walk 66/66, mock attempt 6/6, practice 13/13 |
| Storage blocked, reduced motion | PASS on the real stack (35/35 in `d53-hosted`) |

## Accessible PDF text

| Who | PDF and text |
|---|---|
| Owner, entitled student | Read; words reach the browser's accessibility tree |
| Unentitled student | 404 on PDF, Range request and text paths; 403 on owner preview; no page text; no bytes |
| Anonymous, after logout | 401 or sent to login; no page text |

There is no text endpoint and no server-side extraction: text is produced in the browser from bytes already authorized.

**Recorded limitation:** an authorized reader's current page text is in the page, so browser extensions, Save As, translation tools and developer tools can reach that one page. This gives no access beyond the PDF bytes that reader already holds. It is not copy protection.

**Not a certification:** automated checks and the accessibility tree only. No person has tested with VoiceOver or NVDA, and this is not an accessibility certification. Scanned PDFs announce that they have no readable text; how many production PDFs are scanned is unknown.

## Scope and caching

- Git tree and blob hashes are identical to production for `functions`, `lib`, `db`, `wrangler.toml`, and `psu-auth.js`, `nav.js`, `learn.js`, `pages.js`, `analytics.js`. **No authentication, entitlement, payment, database or Worker logic changed.** The only browser scripts that changed are `reader.js` (text region) and `ux.js` (dark mode flag).
- Cache rules cover only `/static/{css,fonts,img,js}` and the versioned Bootstrap and PDF.js folders. Signed-in API responses, sessions and PDFs are `private, no-store` and were verified with a real session. Login, dashboard and admin pages are no-store. `/my` and reader pages revalidate every time and are static shells with no personal data.

## Remaining blockers

**To deploy D53:**
1. **Owner's typed authorization.**
2. **Zone cache check, owner, dashboard:** confirm no Cache Rule or Page Rule covers `/api/*`, and Browser Cache TTL respects existing headers. The wrangler login gets 403 on these settings. Sampled anonymous production responses all show `cf-cache-status: DYNAMIC`, which is suggestive but not proof.

**Recorded, not blocking this release:** student access on production NOT VERIFIED; screen-reader test by a person; Cloudflare beacon console error (I1); real email and Google consent untested.

**To launch at scale:** see the load test. In short, Neon's answer, D54 or an alternative, the `token` limit, a separate test setup, and approved targets.

**Separate finding, in production today:** anonymous traffic can exhaust the Neon Auth limit and cause 503s for real users. It fails closed. Recommend a Cloudflare rate-limit rule on protected API routes.

## Commands

Before running: copy `d51/serverless/.env.neon.production` to `d52-site/serverless/`, which the release tooling reads. Type `DEPLOY D53 1799308 TO PRODUCTION`.

```
cd ~/Desktop/finance-psu-handover/tools/d53-release && SHA=179930878598792389833ad85f07d57bdbc8270a WT=$HOME/Desktop/finance-psu-handover/d52-site PY=$HOME/Desktop/finance-psu-handover/tools/venv/bin/python bash 02_deploy_d53.sh --deploy
```

After deploy: `SHA=1799308 WT=... PY=... bash tools/post-d53/05_post_deploy_d53.sh`

Rollback: promote Cloudflare Pages `e8fb7cc1`. No database rollback applies.
