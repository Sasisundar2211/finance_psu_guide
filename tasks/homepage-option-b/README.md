# Option B homepage — integration checkpoint

Worktree: `/private/tmp/finance-psu-homepage-option-b`
Branch: `feat/homepage-option-b`
Base: accepted D60 `1b669c1c9addb08e18cf2efb8acd4f0a8c0ed40b`, verified against clean `~/Desktop/finance-psu-handover/rel-bw`.
No production deployment, merge, migrations or changes to other worktrees.

## Implemented copy and actions

Kicker: **FOR CA, CMA, MBA (FINANCE) & COMMERCE ASPIRANTS**

H1: **Stop Guessing the Syllabus. Crack PSU Finance Exams.**

Supporting copy: “Prepare for PSU Finance and Accounts recruitment with structured AAI Finance question-set PDFs.”

Revision sentence: “Choose a topic, work through the PDF, and revisit questions during revision.”

Primary hero and closing CTA: **Try Free AAI Finance Questions** → `/courses/aai-junior-executive/model-question-sets/`.
Secondary hero text link: **Explore All Courses** → `/courses/`.
Reassurance: “Free for registered students. No payment required.”

D60 banner, responsive image pipeline, navy/blue/off-white palette, Poppins headings, gold primary CTAs and theme persistence retained. Homepage navigation now prioritizes Free AAI Finance, All Courses, Blog, Support and account access. Other working routes remain in the footer. The homepage shell specialization prevents generated changes to account/payment pages.

Revised sections: Know What Is Available Today; Prepare Smarter for PSU Finance Exams; Build Your Finance Fundamentals; Explore AAI Finance Question Sets; Start Preparing With Free AAI Resources. Exam updates and blog remain data-driven and hidden when empty; no timeline or invented authority section added.

Unavailable cards say “Not currently available”. Artwork with unsupported claims is hidden while its CMS image target remains usable; an owner-supplied replacement is displayed. No assets were deleted. Only published AAI PDF subjects are described. No working mocks, interactive questions, previous-paper counts, performance statistics, testimonials, faculty claims, exam dates or endorsements are advertised.

## Evidence and checks

- Automated suite: **1,100 PASS, 0 FAIL**, 36 files; process exit 0. Includes content, CMS text/image/availability, fallback, API contracts and generated-shell regressions.
- Local Chrome suite: **126 PASS, 0 FAIL**, process exit 0. Viewports 320, 375, 768, 1440, 1920; both themes. Includes no overflow, image loading, theme persistence, reduced/default motion, maximum-length CMS text, all local homepage link destinations, AAI navigation, login form rendering, keyboard skip/menu/focus/touch targets and accessibility-tree H1/CTA names.
- Ten axe WCAG 2.2 AA runs: **0 violations**. Axe reports contrast incompletes for decorative pseudo elements, imagery, gradients and non-text symbols. Computed contrast review uses underlying surfaces, the lighter CTA gradient endpoint, and both black/white extremes of the 3.5%-opacity background image. Minimum reviewed text contrast: **5.46:1 light**, **7.27:1 dark**. Screenshots visually reviewed; this is not a claim of full manual WCAG certification or real-device acceptance.
- `node serverless/scripts/build-pages.mjs --check`: PASS; only homepage rendering changes.
- `git diff --check`: PASS.
- Public catalogue read: 26 MCQ_PDF resources; no public homepage overrides or announcements. Evidence in `evidence/public-content-summary.json`. No PDF bytes or protected data read.
- Screenshots: `evidence/1440-light.png`, `1440-dark.png`, `375-light.png`, `375-dark.png`.
- Browser requests are stubbed locally; no production sign-in, entitlement operation or content mutation occurs. Real sign-in and signed-in AAI reader acceptance require an authorized test account at integration. Login rendering/navigation alone is not a completed sign-in test.
- Existing external Vitest, Playwright Core, Chrome and axe installations reused. No dependency or lockfile changes. No full production-config build or hosted CI run; branch was not pushed.

## Reproduce local verification

From the worktree root, serve `serverless/public` on localhost port 8809:

```sh
python3 -m http.server 8809 --bind 127.0.0.1 --directory serverless/public
```

In another shell, run the browser check using existing tooling paths:

```sh
PSU_BROWSER_MODULE=/Users/taylor/Desktop/finance-psu-handover/tools/node_modules/playwright-core/index.mjs PSU_AXE_SCRIPT=/Users/taylor/Desktop/finance-psu-handover/tools/axe/package/axe.min.js node tasks/homepage-option-b/browser-check.mjs
```

From `serverless/`:

```sh
node /Users/taylor/Desktop/finance-psu-handover/rel-bw/serverless/node_modules/vitest/vitest.mjs run
node scripts/build-pages.mjs --check
```

## Integration requirements — no release authorization

1. Reconcile this homepage commit with the latest independently verified accepted production baseline; retain all newer accepted D57/D59 functionality. Do not deploy this D60-based branch directly over it.
2. Review shared-partial changes against the homepage-only build replacements; regenerate pages and rerun the complete gates. No authentication/payment file may enter this homepage diff.
3. Preserve the nine CMS text keys and their 40-character limits. `line1/line2` are the two headline sentences, `tag1–3` the supporting sentence, `feature1–4` the revision sentence. The owner labels/defaults now reflect those meanings. The `psu.heroText.optionB` cache intentionally ignores obsolete D60 local text. Public CMS overrides still take precedence, as before. Recheck `/api/home` before release; it was empty during this work.
4. Recheck current published availability. No static inventory count appears in marketing. Existing `coming-soon` API values remain unchanged; only their display labels changed.
5. Run authorized signed-in navigation, CMS save/reset/image editing and protected-reader checks on the reconciled candidate. Local tests cover CMS application and API contracts without production writes; they do not establish hosted persistence acceptance.
6. Sample preview remains blocked. Required: client-approved source PDF/page; exact question and options; correct answer; actual explanation; explicit permission for a public homepage excerpt. Do not infer “AAI JE 2023” provenance; D41 records Manager Finance versus Junior Executive naming ambiguity.
7. CI is not triggered. Production configuration build, release guards, owner authorization, deployment and post-deployment acceptance belong to the reconciled release. No deployment command is authorized here. Owner-confirmed D60 rollback reference: `f9a10b0a-0d44-46cd-917a-4b6098ec055b` (not independently revalidated through Cloudflare).

## Changed files

- `serverless/public/index.html`
- `serverless/public/static/css/site.css`
- `serverless/public/static/js/home-content.js`
- `serverless/public/admin/model.js` — homepage defaults and status labels only
- `serverless/public/admin/ui/homepage.js` — homepage field/status labels only
- `serverless/scripts/build-pages.mjs` — homepage-only shell
- `serverless/test/home-content.test.js`
- `serverless/test/site-content.test.js`
- `serverless/test/shell.test.js`
- `tasks/lessons.md`
- `tasks/homepage-option-b/todo.md`
- `tasks/homepage-option-b/README.md`
- `tasks/homepage-option-b/browser-check.mjs`
- `tasks/homepage-option-b/evidence/automated-tests.txt`
- `tasks/homepage-option-b/evidence/browser-results.json`
- `tasks/homepage-option-b/evidence/public-content-summary.json`
- `tasks/homepage-option-b/evidence/1440-light.png`
- `tasks/homepage-option-b/evidence/1440-dark.png`
- `tasks/homepage-option-b/evidence/375-light.png`
- `tasks/homepage-option-b/evidence/375-dark.png`
