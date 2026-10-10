# Safe-mode release (D38-13) — release gate — 2026-10-10 — PASS (30/30)

**Candidate: `b13e91d810272da38f068e43e1812c44ac8cbd36`** (`feature/owner-analytics`, worktree
`D:/financepsuguide-final-production`) = analytics candidate `35f89b1` + one commit: the D38-13 collection gate.

| `b13e91d` | Scope |
|---|---|
| UI | dashboard About-you + feedback panels ship `hidden`, shown only when `PUBLIC_ANALYTICS_COLLECTION=on`; course page lists published reviews but offers no review form/prompt while off |
| DB | migration 0018 revokes EXECUTE on `set_my_demographics` / `submit_review` / `submit_feedback` (public + app_private) from `authenticated` (42501 even for a hand-made Data API call); `db/activation/d38_collection_{on,off}.sql`; `neon_dev.py d38-collection-on/off` (dev branch only) |
| Docs | DECISIONS.md D38-13 (+ D38-3 cross-reference); REQUIREMENTS.md REQ-ANALYTICS-01 |
| Tests | `test_0018_d38_collection_gate.py` (5), 0017 behaviour tests run activated, neon_dev offline (+2), browser suite OFF + ON states |

| Step | Result |
|---|---|
| vitest | 859/859 |
| script tests | 55/55 |
| live branch guard / migration dry run | OK `phase9-development` / nothing pending (0018 applied to **dev**, then `d38-collection-on` so the preview collects) |
| build + pages check + tree clean | OK |
| browser suites (12) | 256 ok, 0 fail (analytics suite 43, incl. 6 new OFF/ON gate checks) |
| SQL suite | 378/378 |
| guarded cms-dev preview deploy | `b13e91d` → deployment `5d52364e` |
| hosted: D32 smoke, public pages 200, anon 401, announcements, analytics (anon 401, collect 400/202, banner flag on), WhatsApp/poster, phone UI hidden | PASS |
| hosted: dashboard ships both D38 panels hidden by default | PASS (2) |
| secret scan (diff `35f89b1..b13e91d` + this evidence) | clean |

Driver: `gate.sh` (the analytics gate + one hosted check). Logs: `logs/`.

## Production impact (not deployed)
- 0017 + 0018 additive; rehearsed locally with the REAL `neon_prod.py` on a 0001–0016 copy: ledger 17/17, 34
  pre-existing tables unchanged, 6 new tables RLS on and empty, demographic columns nullable/empty, the 3 collection RPCs
  not executable by `authenticated`.
- Production stays `ANALYTICS_COLLECTION="off"`, build without `PUBLIC_ANALYTICS_COLLECTION` → no banner, no beacon
  (404 before any DB work), no student form, database refuses the 3 RPCs.
- Operator procedure: `../production-safe-mode-2026-10-10/`.

## Not covered here
- Hosted signed-in owner/student acceptance on the preview (blocked on development passwords; see the dev reset links).
