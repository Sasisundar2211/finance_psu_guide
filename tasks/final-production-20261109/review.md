# Homepage candidate review — 9 November 2026

Base: compulsory original-image candidate 4bc76627c532afa4453b550c452a6339150bdb92. This revision removes score/progress tracking surfaces, marks summaries and future marketing; preserves submission confirmation, solutions authorization, all historical records and backend lock/idempotency protections. The old database/RPCs remain protected legacy infrastructure pending separately approved retirement. No migration, dependency, payment, auth or deployment setting changes in this candidate.

All six original source hashes and all delivered image files are unchanged. Six sections, full aspect ratios, Poppins, navy/blue/white/gold, free AAI links, availability states, nine hero CMS fields and both themes remain. All 1,117 JS, 447 SQL, 73 tooling and 15 existing release/integrity tests pass. The Django reference’s 75 mock-attempt tests also pass; its result template and assertion now confirm saved answers without marks. Existing browser scripts were updated for the withdrawn marks/progress UI; their server integrity assertions remain. Local CMS homepage browser checks pass 16/16. Browser matrix: 523 checks pass across 320/375/768/1440/1920, light/dark, 100/200% text, keyboard, 44px controls, spacing, clipping and axe. Screenshots were refreshed after scrolling/decoding every lazy image; this corrects capture timing, not image delivery. Full-page captures show all six art assets.

## Generic design findings: explicit review, owner review still pending

Previous raw audit is 32 FAIL / 11 WARN. It is not a new-source audit pass and is not relabelled green. Previous source audit/dispositions remain unchanged. Current review:

- caption / visual-caption: retain required qualification for historic artwork/contact/availability; preserve original pixels.
- card-visual / no-visual: four module cards use originals; text-only subjects/package/steps do not receive invented decorative assets. Full banner/study aspect ratios take priority over image-area heuristics.
- container-edges / off-grid: retain Bootstrap/list/card insets; current browser checks prove containment.
- copy-actions / cta: keep one primary free-AAI action and secondary signup/catalogue links.
- copy-fact / copy-headings: score promises removed by the new directive; other frozen copy stays. Planned subjects are visibly qualified. Approved hero headline is retained as directed, without adding guarantees/statistics.
- heading-scale / orphan: semantic hierarchy and exact remaining copy retained; all enlarged-text layouts pass.
- hero-screen / one-section / section-air / section-height: natural section flow supports variable CMS copy and 200% text without clipping; do not force viewport-height tiles.
- hover: retain mobile expanded state, keyboard focus and reduced motion; no decorative hover requirement added.
- link-styles / links: preserve underlined body links, footer treatment and accessible focus; analytics-preferences availability remains independent.
- nav: preserve two-line brand/tagline; menu and focus containment pass.
- one-heading: keep three semantic footer group headings.
- phone-number: preserve the approved WhatsApp destination; do not replace it with historic artwork contact details.

These are engineering dispositions, not owner approval of this new source. Production remains blocked on rollback, domain integrity, exact-SHA CI/preflight, owner design review and separate deployment authorization. Hosted owner/student/Google/PDF workflows require real sessions and remain unverified.
