# UI audit and change matrix: premium restructure (before any code change)

Branch `feature/ui-premium-restructure` from `main` `b13e91d` (= production `eea5caa1`). Audit date 2026-10-12.
Public pages measured on **production** (https://financepsuguide.com); student and owner pages on the repo's UI mock
(`test/ui-mock/server.mjs`, seeded by `student.browse.sh`) because no credentials are used. Viewports 1440x900 and 390x844.
No code has been changed yet.

## 1. Locked brand tokens (from `serverless/public/static/css/site.css` `:root`)

| Token | Value | Use |
|---|---|---|
| `--psu-navy` / `--psu-navy-2` | `#0b1f3a` / `#14305a` | headings, footer, hero, brand mark |
| `--psu-blue` / `-hover` / `-soft` | `#1a3f86` / `#133070` / `#e9eef8` | primary buttons, links, chips |
| `--psu-gold` / `-hover` / `-ink` / `-soft` | `#f2b01e` / `#e09f0c` / `#8a5a00` / `#fdf3dc` | CTA, nav underline, accents (ink = gold text on white, 5.9:1) |
| `--psu-surface` | `#faf8f3` | warm off-white bands |
| `--psu-border` | `#e2e7ef` | all borders |
| `--psu-text` / `--psu-muted` | `#172033` / `#566174` | body / secondary text |
| Radius | `--psu-radius` .75rem (cards/panels), .5rem (buttons/inputs), .4rem (nav links), 999px (chips) | |
| Shadow | `--psu-shadow`, `--psu-shadow-hover` (two-layer, navy-tinted, subtle) | |
| Font | system stack (`system-ui, -apple-system, "Segoe UI", Roboto, …`); no web fonts | |
| Logo | `.brand-mark` 2.25rem navy square, gold "FP", gold inset bottom bar; client artwork images unchanged | |

All of the above stay as they are. The UI UX Pro Max design system proposed indigo `#4F46E5` / orange `#EA580C` and
Baloo 2 + Comic Neue ("kids, playful"). **Rejected:** that would change both the brand colours and the font.

## 2. UI UX Pro Max searches run (skill v2.13.0, local)

| Search | Result | Used |
|---|---|---|
| Query 1 `--domain product` | Educational App / Kids Learning / Luxury (Claymorphism, Glass) | No: wrong product fit |
| Query 1 `--domain style` | Minimalism & Swiss Style among results | Yes: grid-based, high contrast, functional, restrained |
| Query 1 `--domain landing`, `ux`, `icons`, `--stack html-tailwind` | **0 database matches** | Retried narrower (below) |
| `"education course landing trust"` landing | 0 matches; retry `"hero social proof"`: 3 results | Pattern only. No testimonials/counters are invented |
| `"dashboard data density tables"` ux | Table overflow → intentional horizontal scroll | Yes |
| `"form labels error spacing"` ux | Visible labels; ≥8px between touch targets | Yes |
| `"touch target focus visible"` ux | Web target ≥24 CSS px (WCAG 2.5.8); visible focus everywhere | Yes |
| `"card spacing responsive grid"` html-tailwind | One card padding; grid `gap` instead of item margins | Yes, translated to existing CSS |
| `"icon button label"` icons | Pair icons with text labels; no emoji | Yes (no icon changes proposed) |
| `--design-system --variance 3 --motion 2 --density 5` | Swiss minimal, subtle 150–300ms hovers, spacing 16–64px; GSAP scroll-reveal | Spacing/hierarchy/checklist only. **Colours, fonts and GSAP rejected** |

## 3. What is already good (keep)

Same left edge for header, H1, cards and footer on every page (72px at 1440, 12px at 390); no horizontal overflow on any
audited page at 1440 or 390 (public, student, owner); one focus ring (`:focus-visible` 3px brand blue, gold on dark);
reduced-motion handled for cards; skip link; legal pages already capped at 52rem; `.btn` already one height scale;
auth card is clean.

## 4. Findings by page / component

| # | Page / component | Finding |
|---|---|---|
| F1 | Global, mobile | Side gutter is Bootstrap's 12px; the skill and the brief target 16px. Text and cards sit tight to the edge at 320–390 |
| F2 | Global, type | H2 sizes drift: home 31px, courses 20px, detail/library 18.4px, legal 19.2px; legal H3 16.3px ≈ body. No shared scale |
| F3 | Global, rhythm | Section padding varies (3.5rem / 3.25rem / 2.25rem / 3rem) and card padding varies (1.35rem, 1.5rem, 1.25rem, 1rem, 1.1rem) |
| F4 | Global, cards | Two hover systems (`.card-grid .card` lifts 2px; `.product-card` only shadow); hover lift also on non-clickable cards in grids |
| F5 | Home | One course card renders at ⅓ width with a large empty right side; the third promo card is orphaned on its own row of a 2-column grid |
| F6 | Home "Prepare for success" | Faded blurred artwork shows giant ghost lettering behind the point cards (visual noise); point cards have uneven heights |
| F7 | Course detail | "What's included" puts 1–3 numbers centred in a full-width panel (weak hierarchy); topic/meta chip line floats above panels; "Access and price" sits at the bottom of a long single column with no side summary on desktop |
| F8 | Library / dashboard / my lists | Card-in-card: a dashed empty-state box or bordered list group nested inside a bordered panel (double frame) |
| F9 | Mock/my lists | Row actions are `btn-sm` (34px tall, measured); passes WCAG 24px but small on phones; title/meta/action alignment drifts between list types |
| F10 | Header (signed in) | 10 nav items at 1440 are dense; active underline and the Log out button sit on different baselines |
| F11 | Footer | Fine on desktop; at 390 the brand blurb, Explore and Account stack long; legal links appear after a long run |
| F12 | **Admin tabs** | `nav-pills` active tab renders **Bootstrap stock `#0d6efd`**, not `--psu-blue` (the only off-brand colour on the site). At 390 the 9 tabs wrap into 4 rows |
| F13 | Admin forms | Inputs stretch to the full 1,250px panel width (Previous papers, Mock tests, Announcements), which is hard to scan; labels/help text spacing differs from auth forms |
| F14 | Admin empty shells | Practice / Resources / Students render an empty white bordered panel when nothing is selected |
| F15 | Admin analytics | Custom from/to date inputs float centred above the quick-range buttons; filter row isn't one aligned toolbar; KPI tiles have no numeric emphasis/tabular figures |
| F16 | Admin header | Generic page-header band ("Content Manager") is as tall as public pages; the working area starts lower than needed |
| F17 | Tables | Analytics tables wrap by `overflow-wrap:anywhere`; no intentional horizontal-scroll wrapper on narrow screens |
| F18 | Help launcher / analytics banner | Not on `main` (help chat is on `feature/help-chat`, banner is off in safe mode): **not audited/changed here**; see A6 |

## 5. Change matrix

FUNCTIONAL IMPACT = NONE means CSS (or static class) only: no JS, data, route, API, auth, analytics or payment change.

| ID | Page / component | Current issue | Proposed UI change | Functional impact | Brand change | Approval required |
|---|---|---|---|---|---|---|
| C1 | Global | F3 no spacing scale | Add `--space-1…8` = 4/8/12/16/24/32/48/64px in `:root`; use it for section, card, grid, form and footer spacing | NONE | NO | NO |
| C2 | Global, mobile | F1 12px gutter | `.container` side padding 16px below 576px | NONE | NO | NO |
| C3 | Global, type | F2 drifting H2/H3 | One heading scale (H1 page ≈ 2.1rem clamp, section H2 1.5rem, panel H2 1.15rem, H3 1.05rem, legal H3 1.05rem); body line-height 1.6 on content; `font-variant-numeric: tabular-nums` on prices, stats, KPIs | NONE | NO (same font family) | NO |
| C4 | Cards / panels | F3, F4 | One padding (24px desktop, 16px phone); hover lift only on cards that are links (`.promo-link`, cards containing a stretched link); identical title/meta/footer spacing | NONE | NO | NO |
| C5 | Library / dashboard / lists | F8 card-in-card | Empty state and list group inside a panel lose the outer double frame (flat, tinted empty state; list rows separated by dividers) | NONE | NO | NO |
| C6 | Buttons | F9 | `btn-sm` min-height 36px desktop / 40px phone; consistent icon gap; disabled = 55% opacity + not-allowed; same focus ring | NONE | NO | NO |
| C7 | Forms (auth + admin) | F13 | Shared field rhythm: label 6px above, help/error 4px below, 16px between fields; admin text inputs capped at 40rem, selects 24rem; checkbox/radio aligned | NONE | NO | NO |
| C8 | Header | F10 | Align nav items, active underline and actions on one baseline; slightly tighter link padding at ≥1200px so 10 signed-in items breathe | NONE | NO | NO |
| C9 | Footer | F11 | Column spacing from the scale; on phones Explore + Account side by side, Policies full width, brand blurb shorter line length | NONE | NO | NO |
| C10 | Home sections | F5 | Course grid: a single card spans up to 2 columns' width with image/text side by side at ≥992px; promo grid becomes 3 columns at ≥1200px so 3 cards fill one row | NONE | NO | NO |
| C11 | Home "Prepare for success" | F6 | Remove the blur and lower the decorative artwork's opacity so ghost lettering is not legible; equal-height point cards | NONE (decorative CSS background only) | NO | **YES**: it changes how the client artwork appears |
| C12 | **Admin tabs** | F12 off-brand `#0d6efd` | Active tab = existing `--psu-blue`, hover = `--psu-blue-soft`; on phones one horizontally scrollable tab row instead of 4 wrapped rows | NONE | NO (restores the existing brand blue) | **YES**: visible colour change in the owner UI, confirm |
| C13 | Admin header | F16 | Compact page header on `/admin/` only (smaller vertical padding) | NONE | NO | NO |
| C14 | Admin empty shells | F14 | Hide panels that render empty (`.panel:empty { display:none }`) | NONE | NO | NO |
| C15 | Admin analytics filters | F15 | Quick-range buttons and from/to inputs on one wrapping toolbar row; KPI value emphasis + tabular figures; chart containers same padding as panels | NONE if CSS-only; **JS** if the toolbar markup must change | NO | **YES if JS needed** (checked during implementation; skipped otherwise) |
| C16 | Tables | F17 | Wrap analytics/admin tables in an intentional horizontal-scroll region on narrow screens | NONE if done with CSS on existing wrappers; **JS** if a wrapper element must be added | NO | **YES if JS needed** |
| C17 | Course detail | F7 | Desktop two-column layout: content left, sticky "Access and price" summary right; "What's included" as compact stat row | **JS** (markup is rendered by `static/js/pages.js`) | NO | **YES**: needs a JS rendering change |
| C18 | Motion | brief §18 | Hover/press transitions ≤200ms, transform/opacity only, all inside the existing reduced-motion guards; no entrance/scroll animations, no GSAP | NONE | NO | NO |

**Not proposed:** colour palette, fonts, logo, icons (no consistent icon family exists beyond the client artwork; no
change without approval), copy, legal text, routes, data, auth, payment, analytics, help-chat architecture, CSP.

## 6. Approval items (nothing in this list is implemented until approved)

- **A1 (C11)** Soften the "Prepare for success" decorative artwork (no blur, lower opacity).
- **A2 (C12)** Admin tabs from Bootstrap blue `#0d6efd` to the site's brand blue `#1a3f86`, plus a scrollable tab row on phones.
- **A3 (C15/C16)** Allow small, markup-only JS edits in `admin/ui/analytics.js` (toolbar wrapper, table scroll wrapper) if CSS alone cannot do it. No logic change.
- **A4 (C17)** Allow a markup-only change in `static/js/pages.js` for the course-detail two-column layout.
- **A5** cms-dev currently serves the help-chat candidate (`21aada8`, deployment `67e815e4`) for the owner's Thunderbolt acceptance. A UI preview on cms-dev **replaces** it. Options: (a) deploy the UI preview to cms-dev and redeploy help-chat afterwards; (b) deploy the UI preview to a separate Pages preview branch alias (no new technology, same project).
- **A6** This branch is cut from `main`, which does not contain the help chat. When help chat is merged later, its launcher styles will be re-checked against these tokens (one small follow-up).

## 7. Test plan after implementation

Existing vitest (859), SQL suite, all `test/ui-mock/*.browse.sh` suites unchanged, `build-pages --check`, then per page at
320/360/375/390/768/1024/1440: horizontal overflow = 0, console errors = 0, site.css loaded, focus ring visible on
tab-through, tap targets ≥24px (goal 40px for row actions), heading order unchanged, before/after screenshots.
