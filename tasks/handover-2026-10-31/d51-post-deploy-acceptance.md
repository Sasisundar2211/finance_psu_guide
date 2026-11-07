# D51 production acceptance, 2026-11-01

Commit `65778156f1c91007cade48f8debe8a8dbc3574d5`, Cloudflare deployment `e8fb7cc1`, deployed by the owner. Ledger 21 applied, 0 pending. `RAZORPAY_ALLOW_LIVE` bound `"false"`.

**Status: TECHNICALLY ACCEPTED, with the exceptions below. No critical production check failed.** This is not client design approval and not final handover.

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Custom domain serves D51 | **PASS.** Cloudflare source `6577815`; 63 of 63 static files byte-identical to the guarded build | `verifier.txt`, `public-browser.txt` |
| 2 | HTML hero on real content | **PASS.** Text in delivered HTML, 9 of 9 fields, artwork loads with alt text, one h1 | `public-browser.txt`, `shots/` |
| 3 | Premium look | **PASS.** 10 public pages and 3 signed-in pages: Poppins loaded on headings and buttons, logo, footer, dark toggle hidden, no test data | `public-browser.txt`, `owner-browser.txt` |
| 4 | Layout | **PASS.** Public: 10 pages at 320, 375, 768, 1024, 1200, 1366, 1920, 2560 px, no overflow or clipping. Signed in: 3 pages at 375, 768, 1366, 1920, 2560 px, no page overflow | same |
| 5 | Owner edit, save, restore | **PASS.** Owner signed in personally. One highlight saved with a full stop added, public in 2 s; cleared, shipped wording back in 55 s; other 4 slots, hero image and public data unchanged | `owner-browser.txt` |
| 6 | 26 protected PDFs | **PASS.** Owner 26 of 26 rendered, private or no-store, same origin, no Download or Print. Anonymous and forged bearer 401; after logout nothing served | `verifier.txt`, `owner-browser.txt` |
| 7 | Student authorization and entitlement | **NOT VERIFIED.** No approved test account. No account was created on production | |
| 8 | Auth, logout, headers, CSP, console | Auth, logout, headers, CSP **PASS**. Console **FAIL (I1, not critical):** Cloudflare's injected analytics beacon is blocked by CSP on every page. No other script error, CSP violation or failed request | `public-browser.txt` |
| 9 | Database | **PASS.** 21 applied, 0 pending. See below | `db-compare-*.txt` |
| 10 | Payments | **PASS.** LIVE flag `"false"`, checkout 503, 0 price plans | `verifier.txt` |
| 11 | Rollback `9e1150e1` | **PASS** for availability: retained, answers 200, serves D50. The Cloudflare rollback action itself was not exercised | `verifier.txt`, `public-browser.txt` |

## Database compared with the pre-migration backup

The 16:46 IST backup was restored locally, 0022 applied to the copy, and every table digest compared with live production in a read-only session. 39 of 47 tables are identical, including all courses, documents, papers, questions, entitlements, orders and blog content. Every difference is accounted for:

| Table | Difference | Cause |
|---|---|---|
| `psu_meta.applied_migrations` | 20 → 21 | Gate 1 |
| `cms.homepage_slots` | only `version`, `updated_by`, `updated_at`; `hero_text` empty | Check 5: version 1 → 3 |
| `cms.audit` | 165 → 167 | Check 5: the save and the clear |
| `public.profiles` | only `active_session_*`, `updated_at` | Owner sign-in (single active session) |
| `app_private.superseded_nonces` | 79 → 80 | Owner sign-in |
| `app_private.auth_throttle`, `auth_throttle_shard` | counters | Sign-ins, including one deliberate wrong-password check |
| `neon_auth.session` | 7 → 6 | A sign-in session row, seen before the owner signed in; cause not traced |

## Rollback: two separate operations

| | Application rollback to `9e1150e1` | Database rollback, `db/rollback/0022_homepage_hero_text.down.sql` |
|---|---|---|
| Data | None lost. `hero_text` stays in the database, unused, and shows again if D51 returns | **Saved hero text is deleted.** Earlier values remain only in `cms.audit`. Ledger returns to 20 applied, 0022 pending |
| Site | Picture banner returns; premium look goes; the Content Manager tab race returns | D50 unaffected. If D51 is still live: shipped wording, and text saves refused with 503 `BANNER_TEXT_UNAVAILABLE` |
| Tested | D50 on schema 0022 on `cms-dev` (separate database): card save and invisible hero text pass. **Not tested:** D50 saving the hero image while hero text is saved | Up, down, up on a restored production copy; second rollback refused |

Order: application first. An application fault never needs the database rollback. Today no hero text is saved, so the database rollback would lose nothing, but this changes as soon as the owner saves banner text. Do not restore the backup to undo the migration: that would also erase every later order, entitlement and content change.

## Exceptions and limits

- Client approval of the design is not recorded. The comparison page remains the request.
- Student access: NOT VERIFIED. Real email journeys and Google consent: untested. Backup excludes R2.
- Cloudflare beacon console error: owner setting, not changed.
- The on-screen "saved" notice was not read by the script; the server state and the public page were.
- Cosmetic: at 375 px the hero tag line wraps and leaves a separator at the end of a line.
- The verifier's first run reported 2 FAIL, both defects in the script, not production: a stale D48 check and a mistyped `&&`. The original output is kept in `verifier-first-run-with-script-bugs.txt`.
- Production runs a commit on draft PR #20, not on `main`.
- Owner dashboard screenshots show the account email and are not published.
