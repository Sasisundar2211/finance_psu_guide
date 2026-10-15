# Design System — current approved UI

**Source of truth:** `serverless/public/static/css/site.css` on `main` (RC7, 355 lines), which sits on top of Bootstrap 5.3.3. Its header records the client UI directive of 2026-10-04: "Navy + gold palette taken from the client-supplied artwork".

**This document records; it does not redesign.**

**Unmerged UI branches (not current):**
- `feature/ui-premium-restructure` — self-hosted Bootstrap, extra colour tokens, 44 px targets, calm refinement layer. Status PLANNED under WS-6 in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
- `content/aai-junior-executive-model-sets` — reader no-print (D43).

## 1. Rules

1. **NO new colours without owner approval.** A colour not listed in §2 MUST NOT be introduced by any change.
2. Existing hard-coded values MAY be converted to named tokens **only if the value is identical**. Renaming that changes a value is a new colour and needs approval.
3. No inline styles or scripts. The CSP forbids `unsafe-inline`, and all styling lives in `site.css`.
4. No web fonts. The system font stack only.
5. Bootstrap 5.3.3 components are used as-is and themed through `--bs-*` overrides. No other UI framework is used.
6. Client artwork goes through the image optimiser: WebP 480/960/1440 plus JPEG 960, each under 300 KB (D43-5). Originals are not deployed.

## 2. Colour tokens (approved palette)

### 2.1 Named tokens (`:root` in `site.css`)

| Token | Value | Use |
|---|---|---|
| `--psu-navy` | `#0b1f3a` | Headings, brand mark, footer background, hero/CTA gradient start, announcement strip |
| `--psu-navy-2` | `#14305a` | Hero gradient end, subject badge text, legal h3 |
| `--psu-blue` | `#1a3f86` | Primary buttons, links, active nav, checkboxes, progress, chart bars (`--bs-primary`) |
| `--psu-blue-hover` | `#133070` | Primary/link hover |
| `--psu-blue-soft` | `#e9eef8` | Outline-primary hover, subject badge background, selected plan, papers teaser |
| `--psu-gold` | `#f2b01e` | `.btn-gold`, nav bottom border, footer top border, heading underline, promo border, chart series B |
| `--psu-gold-hover` | `#e09f0c` | Gold button hover |
| `--psu-gold-ink` | `#8a5a00` | Gold used as text on white (5.9:1): tagline, kicker, list markers, chart key B |
| `--psu-gold-soft` | `#fdf3dc` | Defined; currently unused |
| `--psu-surface` | `#faf8f3` | Alternate sections, page header, auth wrapper, nav hover, support panel |
| `--psu-border` | `#e2e7ef` | Default borders (`--bs-border-color`) |
| `--psu-text` | `#172033` | Body text (`--bs-body-color`) |
| `--psu-muted` | `#566174` | Secondary text (`--bs-secondary-color`) |

### 2.2 Approved hard-coded values

These are not yet tokens. Identical-value tokenisation is allowed under §1.2.

| Value | Use | Proposed token name (identical value only) |
|---|---|---|
| `#cbd3df` | Auth input border | `--psu-grey-line-input` |
| `#6f8cc7` | Form-control and auth-input focus border | `--psu-blue-mid` |
| `#b9c9f3` | `.btn-outline-primary` border | `--psu-blue-line` |
| `#cfd6e1` | `.btn-outline-secondary` border | `--psu-grey-line` |
| `#aeb8c8` | `.btn-outline-secondary` hover/active border | `--psu-grey-line-strong` |
| `#2e8b57` | Chart series C line and key (owner analytics) | `--psu-chart-green` |

### 2.3 Other existing values (recorded; may only be tokenised at identical value)

| Group | Values |
|---|---|
| White | `#fff` |
| On-navy text | `#dbe4f2`, `#cdd8ea`, `#c9d4e6`, `#b9c6da`, `#b8c6dc`, `#9fb8e6`, `#93a3bd` |
| Active/hover states | `#0e2656` (primary active), `#c98c06` (gold active), `#e8efff`, `#d6e2ff` (`.btn-on-dark`), `#dbe6ff` (outline-primary active), `#e9edf3` (outline-secondary active) |
| Lines and tracks | `#e7ecf3` (progress track), `#eef1f6` (check-list rule), `#cdd5e1` (empty-state dashed border), `#d9c48f` (promo hover border) |
| Misc | `#6f95ea` (hero bullet), `#3b4658` (nav link) |
| RGBA | `rgba(11,31,58,.05/.06/.08/.09)` (shadows); `rgba(26,63,134,.2/.35/.55/.6)` (focus); `rgba(255,255,255,.1/.12/.14/.16/.45)` (on-dark) |

**Off-palette (recorded, not approved for reuse):** `#0d6efd`. It appears as the Razorpay Checkout `theme.color` (`learn.js:453`) and as stock Bootstrap owner nav-pills. Replacing it with `--psu-blue` needs owner approval (CR-65).

### 2.4 Bootstrap overrides

| Variable | Value |
|---|---|
| `--bs-body-font-family` | `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif` |
| `--bs-body-color` | `var(--psu-text)` |
| `--bs-body-bg` | `#fff` |
| `--bs-secondary-color` | `var(--psu-muted)` |
| `--bs-primary` | `var(--psu-blue)` |
| `--bs-primary-rgb` | `26,63,134` |
| `--bs-link-color` | `var(--psu-blue)` |
| `--bs-link-color-rgb` | `26,63,134` |
| `--bs-link-hover-color` | `var(--psu-blue-hover)` |
| `--bs-link-hover-color-rgb` | `19,48,112` |
| `--bs-border-color` | `var(--psu-border)` |
| `--bs-border-radius` | `.5rem` |
| `--bs-focus-ring-color` | `rgba(26,63,134,.35)` |

## 3. Typography

- **Family:** the system stack above. No web fonts.
- **Headings:** colour `--psu-navy`, weight 650, letter-spacing −.01em.

**Display sizes (fluid)**

| Element | Size |
|---|---|
| Hero h1 | `clamp(2rem, 1.4rem + 2.2vw, 2.85rem)` |
| Page h1 | `clamp(1.6rem, 1.2rem + 1.2vw, 2.1rem)` |
| Section h2 | `clamp(1.45rem, 1.15rem + 1vw, 1.95rem)` |

**Fixed sizes in use (rem):** .62, .7, .75, .78, .8, .825, .84, .85, .875, .9, .92, .925, .93, .95, 1, 1.02, 1.05, 1.1, 1.12, 1.125, 1.15, 1.2, 1.25, 1.5, 1.75. Chart labels are 12 px.

**Canonical type scale for new work** (a subset of the values above; no new sizes):

| Role | Size |
|---|---|
| Caption | .75rem |
| Small / help text | .8rem / .875rem |
| Body | 1rem |
| Lead | 1.125rem |
| h4 | 1.25rem |
| h3 | 1.5rem |
| h2 | Section clamp |
| h1 | Page clamp |
| Hero | Hero clamp |

Consolidating the existing ad hoc sizes onto this scale is PLANNED under WS-6.

## 4. Spacing

| Context | Values |
|---|---|
| Section | `.section` block padding 3.5rem |
| Page header | 2rem / 1.75rem |
| Page body | 2.25rem / 3.5rem |
| Hero | 3.5rem / 3rem |
| Footer | 2.75rem / 1.5rem |
| Auth wrapper | 3rem / 4rem |
| Containers | `.panel` 1.5rem; `.auth-card` 2rem; `.card-body` 1.35rem |
| Grid gaps | 1.5rem, 1.25rem, 1rem, .5rem |
| Small gaps | .35, .5, .6, .75, .85rem |

**Canonical spacing scale for new work:** .25, .5, .75, 1, 1.25, 1.5, 2, 2.75, 3.5 rem (all already present).

## 5. Radius and elevation

**Radius**

| Value | Use |
|---|---|
| `--psu-radius` .75rem | Cards, panels |
| .6rem | — |
| .5rem | Buttons, inputs, `--bs-border-radius` |
| .55rem | Brand mark |
| .4rem | Nav link |
| 999px | Subject badge pill |
| 50% | Dots |

**Elevation**

| Token | Value |
|---|---|
| `--psu-shadow` | `0 1px 2px rgba(11,31,58,.06), 0 4px 16px rgba(11,31,58,.05)` |
| `--psu-shadow-hover` | `0 2px 4px rgba(11,31,58,.08), 0 10px 28px rgba(11,31,58,.09)` |

## 6. Components

### Buttons

- **`.btn` base:** padding .55rem/1.1rem, weight 600, radius .5rem. Sizes `.btn-sm`, `.btn-lg`.

| Variant | Use |
|---|---|
| `.btn-primary` | Blue: main actions |
| `.btn-outline-primary` | Border `#b9c9f3`; hover `--psu-blue-soft` |
| `.btn-outline-secondary` | Border `#cfd6e1`; hover border `#aeb8c8` |
| `.btn-gold` | Main conversion CTA, "Create account"; hover `--psu-gold-hover`, active `#c98c06` |
| `.btn-light-on-dark`, `.btn-on-dark` | Buttons on navy sections |

- **Rules:**
  - One primary or gold CTA per view section.
  - Destructive owner actions (unpublish, delete, revoke) use outline-secondary and a confirmation step.
  - Browser automation MUST target exact selectors (lessons 2026-09-28).

### Form fields

- Bootstrap `.form-control` / `.form-select` / `.form-check-input`, with brand checked and focus states.
- Focus: border `#6f8cc7` plus ring `0 0 0 .2rem rgba(26,63,134,.2)`.
- `.auth-card` inputs: padding .6/.8rem, 1rem font, border `#cbd3df`, radius .5rem.
- Help text: `.helptext` / `.field-help` at .8rem, muted.
- Every field has a visible `<label>`; errors are announced in the page message area.

### Border colours

| Kind | Value |
|---|---|
| Default | `--psu-border` |
| Inputs | `#cbd3df` |
| Outline buttons | `#b9c9f3` / `#cfd6e1` |
| Empty state | Dashed `#cdd5e1` |
| Promo hover | `#d9c48f` |

### Focus states

- Global `:focus-visible { outline: 3px solid rgba(26,63,134,.55); outline-offset: 2px }`.
- Nav link, toggler, `.btn` and dropdown items use `rgba(26,63,134,.6)` with no box-shadow.
- Hero, CTA, footer and promo links use a gold outline.
- Focus MUST never be removed without a visible replacement.

### Cards

- `.card`: border `--psu-border`, radius .75rem, `--psu-shadow`; −2px hover lift in `.card-grid`.
- `.card-grid`: `auto-fit, minmax(17.5rem, 1fr)`.
- Parts: `.card-kicker`, `.card-meta`, `.card-price` / `.amount` / `.note`, `.card-actions`, `.clamp-3`.
- Variants: `.product-card` (16:9 image), `.article-card`, `.promo-card` / `.promo-link` / `.promo-body` / `.promo-title` / `.promo-sub` / `.promo-cta`, `.kpi-card` / `.kpi-value`, `.stat-grid` / `.stat`.

### Badges

- `.badge-subject`: pill, `--psu-blue-soft` background, `--psu-navy-2` text.
- Status badges use Bootstrap `text-bg-{primary,secondary,success,warning,info,danger}`, set by JS.

### Alerts

- Bootstrap `.alert-info`, `.alert-warning`, `.alert-secondary`, rendered through `show(kind, text)`.
- One message area per page.

### Tables

- Bootstrap `.table.table-sm`.
- Analytics tables wrap cells (`.analytics-section .table td`).
- Tables MUST be readable at 375 px: they wrap or scroll inside their own container, never the page.

### Tabs

- The owner CMS uses Bootstrap `nav nav-pills` with stock active colour `#0d6efd` (CR-65).
- No custom tab styles.

### Navigation

- `.site-nav`: white, 3px gold bottom border, `sticky-top`, `navbar-expand-xl`, padding `--bs-navbar-padding-y: .55rem`.
- `.brand-mark`: "FP" navy tile, gold text, inset gold bar. `.brand-text`, `.brand-tagline` (gold-ink).
- `.nav-link.active`: gold inset underline.
- Links per [PRD.md](PRD.md) §4.1.

### Hero sections

- `.hero`: navy gradient `#0b1f3a → #14305a`; parts `.hero-eyebrow`, `.hero-lead`, `.hero-note`, `.hero-points`.
- `.home-hero` / `-img` / `-bar` / `-note`: client artwork.
- `.home-section-head`: gold underline bar.
- `.home-cta`: navy → blue gradient.
- `.announce-strip`: navy.

### Dashboards

- `.page-header` plus `.page-body`.
- Summaries use `.stat-grid` / `.kpi-card`; lists use cards.
- "Access until <date>" is muted meta text.

### Admin UI

- `/admin/`: nav-pills tabs; `.panel` sections; tables; forms per above; charts via `.chart-svg`, `-label`, `-value`, `-bar`, `-axis`, `-line` (series B gold, series C `#2e8b57`), `-dot`, `-key`.
- Every destructive action is confirmed and version-checked (PSU09 conflict → reload message).

### Empty states

- `.empty-state`: dashed `#cdd5e1` border, muted text, one next action.
- Copy states the fact ("No data yet", "Collection not enabled yet", "Not yet available") and never invents content (D36-3, D39-1).

### Error states

- No dedicated class. A Bootstrap alert carries the error text.
- A non-2xx response always shows an error, never a neutral success (lessons 2026-09-27).
- `session_conflict` and `google` errors use login-page banners (`?error=`).

### Loading states

- No skeleton or spinner classes exist.
- Buttons are disabled with an in-progress label while a request runs.
- Pages show a text placeholder until data arrives.
- A spinner or skeleton component is PLANNED (WS-6) and MUST use existing tokens only.

## 7. Modal and panel behaviour

- There are no custom modals. The analytics consent `.analytics-banner` is a fixed, non-blocking bottom aside (z-index 1080), shown only when collection is ON.
- The Razorpay Checkout modal is the vendor's own.
- Bootstrap collapse (mobile nav) is the only Bootstrap JS behaviour used.
- **Help panel (D40, PENDING_CLIENT_APPROVAL):**
  - `role="dialog"`, labelled;
  - Escape and Close return focus to the launcher;
  - full-screen below 576 px;
  - sits above the analytics banner via `--help-banner`;
  - z-index 1070.

## 8. Icon and image treatment

- There is no icon font or icon library. Text labels are primary.
- Decorative images have empty `alt`. Content images have descriptive `alt`.
- Client artwork only, through the responsive pipeline (`<picture>`, WebP plus JPEG fallback, explicit width/height).
- Thumbnails are JPEG/PNG/WebP ≤ 2 MB, served from `/api/thumbs/<id>` (immutable).
- No stock photography and no AI-generated imagery without owner approval.
- D43-6: Model Question Sets browsing pages are text-only.

## 9. Motion

- Transitions are limited to card, promo-link and product-card hover lift and shadow.
- Three `prefers-reduced-motion: reduce` blocks remove those transforms and transitions. Any new motion MUST respect the same media query.

## 10. Responsive breakpoints

| Breakpoint | Behaviour |
|---|---|
| `max-width: 575.98px` | Announcement strip compact; help panel full-screen (branch) |
| `min-width: 768px` | Promo grid two columns |
| `max-width: 1199.98px` | Collapsed navbar |
| `min-width: 1200px` | Expanded navbar, nowrap links |
| `print` | Production: reader prints the page (D15). PLANNED D43: reader prints only "Printing is not available for study material."; other pages print normally |

The supported width range is 360–1920 px with no horizontal page scroll.

## 11. Touch targets

- **Current (main):** footer links and auth-card small links have ≥ 24 px tap height (WCAG 2.5.8 minimum). Buttons follow Bootstrap sizing.
- **Canonical rule for new or changed interactive elements:** ≥ 44 × 44 px tap area, which the help-chat and UI branches already apply. Bringing existing controls up to 44 px is PLANNED (WS-6, CR-66).

## 12. Accessibility rules

1. Skip link (`visually-hidden-focusable` → `#main`) on every page.
2. Landmarks: header, nav, main, footer.
3. All controls keyboard-operable, with a visible focus (§6).
4. Text contrast ≥ 4.5:1, large text ≥ 3:1. Gold is used as text only via `--psu-gold-ink`.
5. Non-text UI borders that convey state ≥ 3:1 (the UI branch audit fixed borders to 3:1).
6. Form errors in text, not by colour alone.
7. Language `en` on `<html>`.
8. Reduced motion honoured.
9. The PDF text layer is disabled for copy deterrence (D15/D43). This is a documented accessibility trade-off: reader content is not screen-reader accessible.

No formal WCAG conformance level is contractually set (owner decision).

## 13. Change procedure

A UI change MUST:
- name the tokens it uses;
- show before/after screenshots at 375/390 px and 1440 px;
- pass `shell.test.js` (design-system checks) and the `ui-mock` browser suites.

Any colour, typeface or new component variant beyond this document needs owner approval, recorded as a decision.
