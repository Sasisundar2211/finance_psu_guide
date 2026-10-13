# Motion audit: public + student UI (2026-10-13)

Emil Kowalski skills: `find-animation-opportunities` (step 1), `improve-animations` (step 17), `review-animations`
(step 19). Admin (`/admin/`) is out of scope. Stack: static HTML + vanilla JS + Bootstrap 5.3.3 (self-hosted) + one
`site.css`. No animation library; no `@keyframes` in `site.css`. Shared timing token today: `--psu-dur: .18s`.

The help launcher is NOT on this branch (it lives on `feature/help-chat`, main-site launcher still OFF); it is audited
from that branch's design notes only and nothing is changed for it here.

## Step 1: interaction inventory

| Component | Frequency | Animate? | Purpose | Recommended motion | Reason |
|---|---|---|---|---|---|
| Header nav links (desktop) | 100+/day | No | none | instant colour/background | core navigation; motion would feel slow |
| Active-nav underline | per page load | No | none | static inset underline | it marks the current page, nothing moves between pages |
| Mobile menu (Bootstrap collapse) | occasional | Yes (exists) | prevent jarring change | keep the open/close bridge, shorten 350ms to 200ms, `--ease-out` | today 350ms `ease` on `height` reads sluggish on a menu opened several times per visit |
| Buttons (all) | tens/day | Yes, tiny | feedback | `:active { transform: scale(.98) }`, 120ms `--ease-out` | confirms the press; replaces the 1px translate so there is one press system |
| Button hover colours | tens/day | Yes (Bootstrap) | feedback | colour/border 150ms `ease`, pointer devices only | already exists; gate so touch never sticks |
| Course / mock / blog cards (`.card-grid .card`, `.product-card`) | tens/day | Yes, subtle | feedback (clickability) | shadow only, 180ms `ease`, hover-capable pointers only | static information first; no lift on cards that contain their own buttons |
| Home promo tiles (`.promo-link`, whole tile is one link) | occasional | Yes, subtle | feedback | border + shadow, no translate | today lift + shadow + border all at once: one response is enough |
| Static panels, stats, subject groups, benefit tiles | n/a | No | none | none | not interactive |
| Form inputs (auth, practice, account) | tens/session | Yes (exists) | state indication (focus) | border + focus ring 150ms | already right; no layout motion |
| Inline field errors / form status | occasional | No | none | appear instantly in reserved line | text the user must read; motion would delay it |
| `<details>` (phone login, topic groups) | occasional | No | none | native toggle | animating would need height or Chrome-only `::details-content`; not worth it |
| Analytics consent banner | once per visitor | Maybe (needs approval) | prevent jarring change | `@starting-style` fade + `translateY(8px)`, 200ms `--ease-out` | rare; currently pops in. New motion pattern, so owner approval |
| Announcement strip / home sections filled from the API | per visit | No | none | none; reserve space instead (needs approval) | they appear when data arrives and push content down (layout shift); fixing it is layout, not motion |
| Pending buttons (`disabled = true` while saving) | occasional | No | feedback | instant disabled state | already immediate; no spinner needed |
| Practice answer feedback | tens/session | No | none | instant | repeated study action; must feel instant |
| Mock attempt (timer, question nav) | 100+/attempt | No | none | none | timed exam, keyboard-heavy; zero motion |
| PDF reader page turns | 100+/session | No | none | none | reading surface |
| Help launcher + panel (`feature/help-chat`) | occasional | review on merge | feedback / prevent jarring change | launcher: press scale .97 + pointer-only hover, no pulse; panel: opacity + `translateY(8px)` 200ms enter / 150ms exit, Escape instant | not on this branch; recheck when help-chat merges |
| Modals, toasts, dropdowns, tabs, accordions, pagination | none on public pages | n/a | n/a | n/a | the public and student pages have none of these |

## Step 17: findings on existing motion

| # | Severity | Category | Location | Finding | Fix |
|---|---|---|---|---|---|
| 1 | P1 | Easing and duration | Bootstrap `.collapsing` (mobile menu) | 350ms `ease` on `height`: slowest UI motion on the site, over the 300ms budget, animates layout | `.site-nav .collapsing { transition-duration: 200ms; transition-timing-function: var(--psu-ease-out) }`. Height stays (Bootstrap's mechanism; changing it needs JS). Reduced motion: Bootstrap already sets `transition: none` |
| 2 | P1 | Touch | `site.css` `.promo-link:hover`, `.card-grid .card:hover`, `.product-card:hover`, `.site-nav .nav-link:hover` | hover rules are not gated, so on touch screens a tapped card keeps its hover lift/shadow (sticky hover) | wrap these hovers in `@media (hover: hover) and (pointer: fine)` |
| 3 | P2 | Physicality | `.promo-link:hover` | translateY(-2px) + shadow + border change together: three responses for one hover | border + shadow only |
| 4 | P2 | Cohesion | `.btn:active` | `translateY(1px)` press; brief asks one coherent system based on scale | `scale(.98)`, transform 120ms `--psu-ease-out`; reduced motion: no transform, colour feedback stays |
| 5 | P3 | Cohesion and tokens | `site.css` | one duration token (`--psu-dur`), easing written ad hoc (`ease`, `.15s` literals) | add `--psu-ease-out: cubic-bezier(0.23, 1, 0.32, 1)` and `--psu-dur-press: 120ms`; use them in the touched rules only |

No P0: nothing janky, no `transition: all`, no `scale(0)`, no keyframes, no looping animation, no animation on keyboard
actions. Reduced motion is already handled for cards, promo tiles, product cards, buttons and (by Bootstrap) the collapse.

## Rejected candidates

- Scroll-reveal for home sections: rejected (purpose). Content people come to read must not wait to appear.
- Animated counters / staggered card entrances on the catalogue: rejected (frequency + function). The catalogue is
  scanned repeatedly; moving data hinders reading.
- Mock-attempt question transitions: rejected (frequency). Hundreds per attempt, keyboard-driven.
- `<details>` height animation: rejected (speed/function). Needs `height` or browser-specific CSS for a small gain.
- Login/payment success animation: rejected (brief). Account and payment events stay sober.
