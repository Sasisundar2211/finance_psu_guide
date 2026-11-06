# Homepage Option B — development only

Base: D60 `1b669c1c9addb08e18cf2efb8acd4f0a8c0ed40b`.
Scope: REQ-WEB-01/02/03, D48/D51 CMS, D53 themes, D56 free AAI, D60 visual system, owner-approved Option B brief.

- [x] Verify accepted source and create isolated branch/worktree.
- [x] Inspect homepage, CMS slots, shared build, tests and published-content evidence.
- [x] Revise homepage copy, CTA hierarchy and availability without changing shared authentication/payment pages.
- [x] Preserve nine 40-character CMS text slots, image override and availability controls.
- [x] Run complete existing JS suite, content/CMS regressions, real Chromium responsive/theme/keyboard/link/axe checks.
- [x] Record evidence, review diff boundaries and commit; stop at integration checkpoint.

Plan check-in: confirmed D60 and described focused implementation before editing. No release authorization.

## Content constraints
D56 records 26 MCQ PDFs, two rights-pending drafts, zero mocks and zero practice questions. No count is hard-coded in marketing. Sample blocked: client must supply a genuine question/options, correct answer, source explanation/page and public-excerpt permission. No client PDF bytes or approved public sample are present here. No exam attribution is inferred.

## Review
Verified: 1,100 automated tests PASS, zero FAIL; 126 local Chrome checks PASS, zero FAIL. Ten viewport/theme axe runs found zero violations. Reviewed computed contrast for inconclusive image/pseudo/gradient cases (minimum 5.46:1); screenshots inspected. Shared header/footer are generated into every page; keep them intact to avoid touching authentication/payment pages. Homepage conversion navigation uses direct AAI and catalogue actions; all important existing routes remain discoverable.


Independent diff review: no material blockers. Homepage build specialization uses shared partial strings and must be rechecked against newer partials at integration. No auth/payment/schema/security files changed. No dependencies added or files deleted. No merge, push or deployment. Commit is the final checkpoint; production acceptance remains separate.
