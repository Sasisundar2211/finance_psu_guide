# Step 9 — production signed-in checks (operator-run `04_signed_in.py`, masked prompts) — 2026-10-10 — PASS

Run by the operator on the Windows machine against https://financepsuguide.com (deployment `eea5caa1`, `b13e91d`).
The script printed results only to the operator's terminal; this file records them as reported by the operator.
No password, cookie, nonce or token was stored.

First run: owner part PASS; student sign-in 401 — the entered account was not a password-login production student
(read-only triage: the only verified password-login student is `ha***@gmail.com`; `sa***@gmail.com` is Google-only;
two `fi***` student accounts are unverified; no D32 block). Second run `--student-only` with the password-login student: PASS.

| Check | Result |
|---|---|
| anonymous `/api/admin/analytics` | 401 |
| student sign-in / D20 claim | 200 / 200 |
| student `/api/admin/analytics` | 403 |
| signed-in beacon `/api/analytics/collect` | 404 `COLLECTION_OFF` |
| student Data API token | 200 |
| Data API `set_my_demographics` (invalid value) | 403 / 42501 permission denied for function |
| Data API `submit_review` (invalid value) | 403 / 42501 permission denied for function |
| Data API `submit_feedback` (invalid value) | 403 / 42501 permission denied for function |
| owner sign-in / D20 claim | 200 / 200 |
| owner `/api/admin/analytics` (30-day range) | 200, every section present |
| `collectionEnabled` / `collection.hasEvents` | false / false |
| visitors / active today | 0 / 0 (UI shows "—" + activation notice) |
| existing-data KPIs | real production counts |
| daily buckets | 30 |
| student e-mail in owner analytics | absent |
| `/admin/` Analytics tab | present |
