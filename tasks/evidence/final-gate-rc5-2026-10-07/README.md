# RC5 final release gate — 2026-10-07 — PASS (26/26)

**Gated commit: `3ac6cfa7487d04ca20b63322f697632a9e0b2840`** (`release/finance-psu-production-rc5`), one commit on top
of RC4 `f9be315`. Runtime change (browser code only): owner routing after sign-in (`/admin/` for an owner, `/dashboard/`
otherwise, decided by the owner API 200/403) and an owner-only Admin nav link. No change under `functions/`, `lib/`,
`db/`; no migrations; no data changes. Run from the clean worktree `D:/financepsuguide-rc2` (tree clean before/after).

| Step | Result |
|---|---|
| vitest | 764/764 (RC4 748 + 16 RC5 tests) |
| script tests | 53/53 |
| live branch guard / migration dry run | OK phase9-development / nothing pending |
| build + pages check + tree clean | OK |
| browser suites | 168 ok, 0 fail |
| SQL suite | 328/328 |
| guarded cms-dev preview deploy | `3ac6cfa` → deployment `04d060c4` |
| hosted D32 smoke / 12 public routes / anon 401 / WhatsApp+poster / phone UI hidden | PASS / all 200 / 401,401 / PASS / PASS |
| hosted RC5 markers on `04d060c4` | Admin `<li data-auth="owner" hidden>` present; `homeAfterSignIn` in psu-auth.js |

Production untouched by the gate (still `a485f61f`, RC3).
