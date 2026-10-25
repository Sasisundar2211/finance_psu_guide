# 0020 owner browser acceptance on financepsuguide.com (prepared 2026-10-25; run with the owner present)

D46 is SQL-only; production front end 37146d6 already calls public.my_courses and /api/assets/<id>/pdf, so no deploy is
needed. The operator never handles the owner's password: gstack browse `handoff` opens a visible browser at the login
page, the owner signs in, then `resume` returns control. Screenshots stay outside the repository (they show the
owner's email). Nothing is created, edited, published or purchased.

| # | Step | PASS when |
|---|---|---|
| 1 | `goto /accounts/login/`, `handoff`, owner signs in, `resume` | lands signed in; no session_conflict |
| 2 | `/dashboard/` → My Courses | the published course is listed with "26 materials" and no "Access until" date |
| 3 | `/library/?course=<id>` | 26 "Open PDF" entries; Topics 29/30 (drafts) not listed |
| 4 | each of the 26 `/library/read/?id=…` | `/api/assets/<id>/pdf` → 200 application/pdf; page renders; no print/download control (D43) |
| 5 | learner path on the 2 draft ids (`/library/read/?id=<draft>`) | denied (not 200 application/pdf) — admin preview is a separate owner CMS path |
| 6 | `/my/mock-tests/` | empty (0 published mocks) without error |
| 7 | console | no new errors; no 5xx in network |
| 8 | Log out | session cleared; `/api/assets/<id>/pdf` → 401 again |

Non-owner isolation in the browser needs a non-owner test account (optional; the read-only verifier already shows
8 non-owner users with 0 readable assets).
