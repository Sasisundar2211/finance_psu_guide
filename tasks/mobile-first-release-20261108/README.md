# Separate mobile-homepage release gate

This guard is independent of the accepted six-section release script and its historical pins. The exact accepted baseline is `93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830`; the rollback target is Cloudflare deployment `59b06198-ec10-4f55-9614-2d7cce1516a1`.

Only `index.html`, the new homepage stylesheet and homepage rendering in `build-pages.mjs` may change at runtime. The mobile regression test and task evidence are allowed; every other tracked source file must match the accepted baseline. No migration or database-writing command exists in this gate. Read-only production helpers verify deployment/source identity, LIVE disabled, 23 applied/0 pending migrations and zero paid plans. Exact-SHA CI must pass before the fresh lockfile install, dependency audit, complete JavaScript suite, offline guard controls and production public-config build.

The browser evidence is kept outside the commit to avoid a self-referential candidate SHA. The operator's separate `~/Desktop/finance-psu-handover/tools/mobile-first-release/CANDIDATE_SHA` must contain the reviewed commit. This pin records candidate identity; it does **not** authorize deployment.

The external manifest contains `candidate`, `source_sha256` for exactly the three runtime files, `browser` (zero failures, positive pass count, all five required widths, both themes, enlarged-text/keyboard/touch-target/WCAG-AA checks), `audit` (zero unresolved findings, each exception explicitly dispositioned with a reason), and `routes`. Route evidence explicitly means unchanged signup-handler/public-route checks and unchanged authorization tests plus anonymous course denial; it does not claim a genuine hosted signup was created.

Check-only command:

```sh
python3 -B tasks/mobile-first-release-20261108/release.py \
  --candidate FULL_CANDIDATE_SHA \
  --evidence /Users/taylor/Desktop/finance-psu-handover/tools/mobile-first-release/evidence.json
```

Only after successful gates and separate owner confirmation, the same command with `--deploy` prompts for `DEPLOY MOBILE HOMEPAGE FULL_CANDIDATE_SHA TO PRODUCTION`. It rechecks the production identity/operational gates, candidate, pin, evidence and built bytes after that prompt. It never merges a PR. No deployment is part of preparing or testing this guard.

Offline negative controls:

```sh
python3 -B -m unittest discover -s tasks/mobile-first-release-20261108 -p 'test_*.py' -v
```

Actual candidate, CI, browser/accessibility findings and preflight outcome belong in the final release report; this procedure alone is not a GO decision.

## Reviewed release evidence

Product changes are limited to three files: `serverless/public/index.html`, `serverless/public/static/css/home-mobile.css` and `serverless/scripts/build-pages.mjs`. The other additions are review/test/evidence files and the task checklist. The six-section wording is preserved (normalized text-segment comparison), including the prominent free AAI destination. D60's navy/blue, white/off-white and gold primary action remain. D61's phone directory, masking/reveal/copy, OTP limiting and all account/payment/SQL/config/dependency/workflow files are byte-identical to the exact baseline. No D59 migration or D62 auth change is included. [Source proof](evidence/source-preservation.json).

Final local browser acceptance: **463 PASS / 0 FAIL**. All 320/375/768/1440/1920 widths were tested in both themes at normal and 200% text. Checks include real keyboard Tab/Enter traversal, skip link, unobscured focus and ≥3:1 focus-ring contrast, 44px targets, normal-text CTA above the fold, reflow and vertical clipping after WCAG text-spacing and maximum CMS overrides, and synthetic owner navigation at 200% text. Axe's WCAG 2.2 AA rules reported no violations; its contrast-incomplete cases were reviewed against worst gradient endpoints and the 3.5% decorative image extremes. Decorative arrows remain aria-hidden. This is automated and targeted accessibility acceptance on a local fixture, not a full-site WCAG certification. [Browser results](evidence/browser-results.json) · [375px viewport](evidence/375-light-viewport.png) · [Dark](evidence/375-dark-viewport.png) · [200% text](evidence/375-enlarged.png).

The release preparation caught and fixed low-contrast keyboard outlines, narrow-screen footer email overflow at 200% text, and owner navigation overflow at 1440px/200%. Existing focused tests were not weakened. Full JavaScript suite: **1,113 passed, 0 failed**. Both separate and historical release-guard negative-control suites: **8 passed each**. Exact-SHA CI later repeats the full JS suite, throwaway PostgreSQL tests and tooling tests. [Local full-suite summary](evidence/full-tests.json).

Public production checks are read-only: all 16 internal homepage destinations returned 200; existing AAI PDF/readable API and owner-directory calls returned anonymous 401. Cloudflare reports the accepted production deployment/source, production branch main and no Git source integration. The design branch only triggers the test workflow, not the separately filtered preview deployment. Local signup checks confirm email/password remains independent of Google and invalid email is rejected. No genuine hosted signup, Google login, OTP, owner session, payment or protected student-data operation was performed. Full unchanged-handler tests plus public route and anonymous-denial evidence are the release scope. [Production route/identity evidence](routes-production.json).

## Explicit design-audit dispositions

The generic design audit remains **34 FAIL / 10 WARN**, improved from 39/11. It is not silently treated as green. Final audit no longer reports contrast, floating-control coverage, missing local asset or centered badge findings. Every remaining finding group has an explicit reason in [audit-dispositions.json](evidence/audit-dispositions.json); the refreshed raw output is [consistency-final.json](evidence/consistency-final.json).

The exceptions preserve approved copy and support contacts, truthful planned modules without invented pictures, semantic navigation/list structure, the one-primary-action brief and natural content height under enlargement. The kit's exact full-screen sections, repeated filled buttons, uniform heading count and scaffold-specific indentation rules conflict with those constraints. Its Analytics preferences hash finding is resolved by an enabled/disabled-state functional browser test: that link is an action with preventDefault, not a fragment destination. Owner release review must explicitly see these exceptions before confirming deployment. No accessibility violation is being waived as an aesthetic preference.

The final 375px generic scan preceded only the desktop navigation wrapping fix; the complete final browser matrix and source hashes follow that fix. The earlier six-width generic sweep remains incomplete and is not claimed as passed. Physical devices, screen readers and genuine hosted account flows remain unverified.

## Candidate, CI and check-only result

The immutable candidate is created after this review. Exact SHA, changed-file inventory, GitHub CI URL and preflight output are recorded outside the commit in `~/Desktop/finance-psu-handover/tools/mobile-first-release/` and in the owner's release report. This avoids self-referential candidate pins and changing the candidate after CI. A successful check-only gate prepares an application-only release; it never grants permission to deploy.

Production rollback target remains **59b06198-ec10-4f55-9614-2d7cce1516a1**. A later owner-approved deployment must use the guarded command above with exact candidate SHA, evidence manifest and `--deploy`; the guard prompts for separate exact-SHA confirmation. No database operation or migration is part of this release.

Intermediate generic-audit crops and superseded exploratory screenshots are retained locally in `~/Desktop/finance-psu-handover/tools/mobile-first-release/design-archive/`. The commit keeps the raw audit JSON, explicit dispositions, final acceptance JSON and review screenshots; it avoids shipping hundreds of intermediate crop images.
