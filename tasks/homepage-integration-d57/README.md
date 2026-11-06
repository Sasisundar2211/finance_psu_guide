# Option B integrated on accepted D57 — guarded release checkpoint

Worktree: `/Users/taylor/Desktop/finance-psu-handover/homepage-option-b-d57`
Branch: `integration/homepage-option-b-d57`
Verified production base: `c7f57661482866517ab88d1f7bb5b93f5da1c48c`.
Current/rollback deployment: `6b050677-912a-4ad0-9ae0-ace91101f65f`.
Read-only production ledger: **23 applied, 0 pending**.

Cloudflare's authenticated read returned the exact full source SHA and deployment ID, with `RAZORPAY_ALLOW_LIVE=false`. Twelve served production files matched D57 git blobs; only Cloudflare's exact email obfuscation was normalized for HTML. See `evidence/production-baseline.json`.

## Integration and retained behavior

Reviewed source `4052bc9c16a7d0dd19eb365fb5c610e103f1885e` was cherry-picked with provenance as `4832c725251cde0eaf9a3ca4206991ab435eebd5`. **No conflicts.** The six homepage runtime/build files and three app tests match the reviewed source exactly. The test harness gained output/base URL options solely to run against this separate worktree and keep fresh evidence separate.

All six D57-added files remain byte-identical to accepted production, including phone-directory SQL, rollback, database tests, validation, Students UI and API tests. Authentication, Razorpay, Workers, entitlements, migrations, provider/OTP code, security configuration, shared partials, account pages, workflow configuration and dependencies are unchanged. Evidence: `evidence/regression-provenance.json`.

D59 candidate `34be48df4ced2db010da46989c284298230766ac` is **not an ancestor** and migration 0025 is absent. No unaccepted D59 functionality is included, and no accepted D57 functionality is removed. Reconciliation remains a separately approved release. The original Codex worktree and all existing Claude worktrees remain unmodified.

H1: **Stop Guessing the Syllabus. Crack PSU Finance Exams.**

Primary CTA: **Try Free AAI Finance Questions** → `/courses/aai-junior-executive/model-question-sets/`.
Secondary: **Explore All Courses** → `/courses/`.
D60's approved image, blue/white system, Poppins, gold CTA and both themes remain. Nine CMS text slots retain their 40-character limits. Product claims remain limited to verified published AAI PDFs; no inventory count is placed in marketing. The original homepage implementation report in `../homepage-option-b/README.md` is historical D60 evidence, not the release baseline of this integrated branch.

## Verification on the integrated tree

- Complete JavaScript suite: **1,101 PASS, 0 FAIL**, 36 test files, exit 0.
- Real local Chrome matrix: **126 PASS, 0 FAIL**, exit 0. Widths 320/375/768/1440/1920; both themes; keyboard, focus, touch targets, AAI/local link navigation, no overflow, default/reduced motion, accessibility tree and maximum-length CMS text.
- Ten axe WCAG 2.2 AA runs: **0 violations**. Computed contrast review handles axe's pseudo/gradient/image incompletes; minimum reviewed text contrast 5.46:1 light /7.27:1 dark. This does not claim full manual WCAG certification or real-device acceptance.
- Real owner CMS UI with browser-local stubbed API: **16 PASS, 0 FAIL**. Save hero, clear/reset to Option B, card title/status, public application and fixed links, nine field limits/labels, D57 Verified phones request/control/empty state, zero JS exceptions.
- Guard path-boundary self-tests: **5 PASS, 0 FAIL**; sensitive files and empty scope refused.
- Production public-config build and generated-page check: PASS. Production dependency audit: **0 vulnerabilities**. No dependency additions.
- Screenshot evidence: `evidence/1440-light.png`, `1440-dark.png`, `375-light.png`, `375-dark.png`.
- Remote CI and full preflight run on the frozen final SHA after this record is committed. Their logs/status are recorded outside the source tree at `~/Desktop/finance-psu-handover/tools/homepage-option-b-release/`, so recording a gate result cannot change its tested SHA. The final agent report states the exact CI run and guard result.

## Guarded release procedure

Historical `tools/d55-release/deploy.sh` and post-acceptance scripts are retained unchanged: their pinned SHAs and old “Explore Free AAI” assertions do not apply to this homepage release. `release.py` preserves the applicable existing gates rather than invoking an incompatible historical release case.

The wrapper checks exact candidate/clean tree, D57 ancestry and retained files, reviewed runtime patch identity, homepage-only scope/no deletions, exclusion of D59, successful `serverless-ci` on the exact SHA, current Cloudflare baseline/fullSHA/LIVE-off flag, read-only ledger, required secret **names**, zero price plans, dependency audit, full tests, production build/CSP/analytics/cache rules/OTP controls, headline/CTA/image/CMS/palette, dev/secret scanning and passing browser/CMS evidence. It never invokes a migration.

From this worktree, substitute the frozen full SHA supplied in the final report:

```sh
python3 -B tasks/homepage-integration-d57/release.py --candidate FULL_INTEGRATION_SHA
```

This performs checks/build only; **no deployment**. The authorization path, to be run only after separate owner approval, is:

```sh
python3 -B tasks/homepage-integration-d57/release.py --candidate FULL_INTEGRATION_SHA --deploy
```

After all gates pass it requires the exact phrase **DEPLOY HOMEPAGE FULL_INTEGRATION_SHA TO PRODUCTION**, then rechecks the current D57 deployment before calling Wrangler with that exact SHA. Any advanced production source/deployment refuses the release and requires renewed integration review. The wrapper reuses existing operator tools and dependencies; the accepted D57 checkout supplies the existing git-ignored production environment for read-only probes. No credentials are copied.

Post-deployment acceptance, only after separately authorized deployment: verify Cloudflare's exact candidate SHA and deployment ID, served homepage/CSS/JS provenance (HTML email normalization only), exact H1 and direct free-AAI destination, public course free flag and catalogue, owner CMS rendering/phone-directory, Google and email sign-in plus signed-in AAI reader with authorized accounts, themes on desktop and real mobile, protected endpoints/headers and the unchanged 23/0 ledger. Retain D57 deployment above as rollback; do not run schema rollback for a homepage release. No post-deployment results are claimed here.

## Outstanding limits and approval

No merge, deployment, database write or production CMS write is authorized. Production sign-in and hosted CMS persistence/device acceptance need an owner-driven session; local browser API stubs are explicitly not that evidence. The genuine question preview still needs the approved source question/options/answer/explanation and public-excerpt permission. These content inputs do not justify inventing a sample.

## Changed files relative to D57

Nine implementation/test files (the reviewed homepage patch):
- `serverless/public/index.html`
- `serverless/public/static/css/site.css`
- `serverless/public/static/js/home-content.js`
- `serverless/public/admin/model.js` (homepage defaults only)
- `serverless/public/admin/ui/homepage.js`
- `serverless/scripts/build-pages.mjs` (homepage-only rendering)
- `serverless/test/home-content.test.js`
- `serverless/test/site-content.test.js`
- `serverless/test/shell.test.js`

Supporting records/tests: `tasks/lessons.md`, original `tasks/homepage-option-b/` report/plan/harness/evidence, and this `tasks/homepage-integration-d57/` report/plan/release wrapper/offline and CMS tests/fresh evidence. `git diff --name-only c7f57661482866517ab88d1f7bb5b93f5da1c48c HEAD` is the exact complete manifest.
