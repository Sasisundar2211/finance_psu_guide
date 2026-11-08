# Mobile-first homepage review

Implemented locally on `design/mobile-first-20261108` in `/private/tmp/finance-psu-mobile-first`, based on accepted production source `93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830`. This records the initial design verification; final production-release preparation is documented in [the separate release report](../mobile-first-release-20261108/README.md). Nothing has been deployed. The pinned D59 checkout remains clean.

## Result

At 375px: one column, 24px gutters, reading text at least 16px, tested reading-copy contrast at least 7:1, visible link/button targets at least 44×44px, navigation targets at least 48px and one 56px primary action: **Try Free AAI Question Sets**. The CTA is fully visible in the first 812px viewport at normal text size. Navigation, light/dark toggle, keyboard focus and maximum-length CMS text work in the local fixture. Enlarged text grows naturally without clipping.

[375px first viewport](final-layout/first-375.png) · [Full page](375-light.png) · [Dark](375-dark.png) · [125% text](375-large.png).

The client's navy/gold palette, Poppins, supplied books artwork, approved headline, nine CMS slots, four modules and honest Coming Soon states remain. The selected split composition stacks on phones. Dealer history: photo required unsuitable visual space; film required an unavailable film asset; split accommodates the existing books artwork. No invented proof, prices, new artwork or dependencies.

## Source scope

- `serverless/public/index.html`: place the free-AAI action before secondary details; ordinary catalogue/account links.
- `serverless/public/static/css/home-mobile.css`: homepage-scoped responsive styling and readable controls.
- `serverless/scripts/build-pages.mjs`: preserve ordinary account navigation when regenerating the homepage.

Requirements: REQ-WEB-01/03/06, NFR-02, preserving D60/D61. Account routes, authentication, protected endpoints, payment and database code are unchanged. No production deployment, database changes or release-pin changes.

## Verification

- Focused content, shell, CMS and UX regressions: **231 passed, 0 failed**, unchanged tests. A temporary CMS containment regression was fixed in markup; tests were not weakened.
- Generated page check: **pages up to date**. Build with existing empty local configuration succeeded; no secrets used.
- Final 375px light/dark/125% text/owner-fixture checks include reading contrast, clipping and absence of floating controls over text. Broader cases below preceded the final color/overlay refinement; all recorded cases have zero failures.

| Viewport/theme/fixture | Assertions | Failures |
| --- | ---: | ---: |
| 1024-light | 20 | 0 |
| 1200-light-large-owner | 18 | 0 |
| 1200-light-owner | 17 | 0 |
| 1440-light-large-owner | 18 | 0 |
| 1440-light | 16 | 0 |
| 375-dark | 30 | 0 |
| 375-light-large | 29 | 0 |
| 375-light-owner | 31 | 0 |
| 375-light | 30 | 0 |
| 390-light | 25 | 0 |
| 768-light | 20 | 0 |
| 820-light | 20 | 0 |

Evidence: [browser assertions](browser-assertions.js), [results](browser-results/), [source review](review.md).

Performance audit: three local headless samples each at 375px and 1440px, **all audit rows PASS**. Transfer 258KiB / 278.8KiB; layout shift 0.000 at both sizes; no broken requests. These are localhost measurements, not public mobile-network field metrics. Timing audit preceded the final minor contrast/overlay CSS adjustment. [Results](performance.json).

## Audit exceptions and limits

The generic skill audit is **not fully green**. The completed 375px consistency pass reported 39 failures/11 warnings before the last contrast/overlay fixes; those two material findings were corrected and verified by targeted assertions. Remaining structural flags include fixed-screen section/hero heights, required card imagery, repeated footer headings, stock copy heuristics, nested grid gutters and a closing button. Natural content height supports CMS/large text; planned modules have no invented imagery; the single-primary-action requirement takes precedence over a second closing button. Client contact destinations and approved headings are preserved. The six-width layout audit reported no horizontal overflow; other kit scaffold/height flags remain. The full multi-width consistency sweep was stopped incomplete and is not represented as passed. [Layout audit](layout-check.json) · [375px consistency](consistency-375.json).

Test scope is headless Chrome with empty local API responses and a synthetic owner-navigation fixture. This does not prove genuine owner authentication, populated announcement/blog sections, checkout, screen-reader behavior or real-device rendering. No production or real student data was used. The redesign applies to the homepage; linked account/course pages keep their existing designs.

## Reproduce / review

Run `node tasks/mobile-first-20261108/prepare-preview.mjs` from this worktree. Serve `.taste-skill/mobile-first-preview` locally and open `review.html` for the product without QA actions. For assertions, start `node tasks/mobile-first-20261108/collect-results.mjs` and run the skill's `shoot.mjs` against `index.html`, `dark.html`, `large-type.html` or `owner.html`, with that folder as `--root`. The generated preview folder is removable and is excluded from delivery.

The operator archive `~/Desktop/finance-psu-handover/tools/mobile-first-release/design-archive/source.patch` contains only the three product changes; use `git apply --check` first. Intermediate crops and exploratory screenshots are preserved in that archive rather than the release commit. Do not apply it to the older Django checkout or the pinned D59 acceptance candidate as if they were equivalent sources.
