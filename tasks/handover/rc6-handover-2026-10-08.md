# Finance PSU Guide — source handover (final, 2026-10-08)

## Production (live at https://financepsuguide.com)

| Item | Value |
|---|---|
| Runtime release | tag **`finance-psu-production-rc6.2`** → **`a4fa24d29c40d3acc6f0d90d1bc9a2b27f4ab497`** (`release/finance-psu-production-rc6.2`) |
| Pages deployment | **`e53f4249-8194-4271-8401-1a727f30402d`** (rollback: `62f607d4-4dc9-4d38-b56b-1aa4ae1ddd46` = RC6.1 `ce48fa8`) |
| Database | Neon `tiny-mode-61261264`, branch `production`; ledger 15/15 (0001…0016) |
| Earlier tags | `finance-psu-production-rc6` → `49f2c97`; `finance-psu-production-rc6.1` → `ce48fa8` |
| Evidence | branch `build/owner-cms-dev`, `tasks/evidence/` (gates, production migrations, smokes, diagnoses) |

The repository holds no secrets: only `.env.example` is tracked. Secrets live in the client's Cloudflare, Neon,
Google, Brevo and Razorpay accounts (D30). Encrypted backups and their passphrase files are kept outside the repository.

## 1. Check the bundle

The bundle `financepsuguide-full-history-2026-10-08-final.bundle` (all branches and tags) ships with
`…-final.bundle.sha256` next to it; the bundle cannot contain its own checksum.

```bash
sha256sum financepsuguide-full-history-2026-10-08-final.bundle      # must equal the .sha256 file
git init -q /tmp/verify && git -C /tmp/verify bundle verify "$PWD/financepsuguide-full-history-2026-10-08-final.bundle"
```
(Windows PowerShell: `Get-FileHash .\financepsuguide-full-history-2026-10-08-final.bundle -Algorithm SHA256`.)

## 2. Restore / clone

```bash
git clone financepsuguide-full-history-2026-10-08-final.bundle financepsuguide
cd financepsuguide
git fetch origin 'refs/heads/*:refs/remotes/origin/*' 'refs/tags/*:refs/tags/*'
git checkout -b release/finance-psu-production-rc6.2 finance-psu-production-rc6.2
git log --oneline -1          # a4fa24d feat(rc6.2): AAI files are chapter-wise MCQ e-books ...
```

## 3. Private repository

The official repository is the **private** GitHub repository `Sasisundar2211/finance_psu_guide`. To recreate it
elsewhere from the bundle: create an empty private repository, add it as `origin`, then
`git push origin --all && git push origin --tags`. Confirm the repository is private before pushing.

## 4. Status

| Area | Status |
|---|---|
| Production live (RC6.2) | **PASS** — public smoke 51/51, browser smoke, Google OAuth 6/6, security checks (CSP unchanged, site JS `max-age=0`, private PDFs, anonymous admin 401) |
| Owner CMS | **PASS** — 28 AAI resources, all MCQ_PDF + draft; Announcements tab; new fields |
| Student/owner authorization | **PASS** — student 403 / owner 200 on admin + announcements |
| Email/password auth + sign-up | **PASS** — sign-up 200, verification enforced |
| Google OAuth | **PASS** — production client and callback |
| D20 single session | **PASS** — claim 200 for student and owner |
| D32 cold-start reliability | **PASS** — measured on a suspended production DB (200 in 3.9 s; limiter timeout 5 s, RC6.1) |
| AAI classification (D36-7) | **PASS** — 28 chapter-wise MCQ e-books (MCQ_PDF), private/draft; Topic 4 "Auditing + Overheads" |
| Public counts | **PASS** — published rows only; drafts never counted or named |
| "130+ Previous Papers" claim | **PASS** — not shown, artwork not delivered (original kept) |
| Previous Papers | Separate category, fail-closed, 0 in production |
| Migrations 0015, 0016 | **PASS** — guarded apply, verified against reference |
| Backup / restore | **PASS** — encrypted, restore-verified before each production change |
| Razorpay | **ENGINEERING READY — PROVIDER APPROVAL PENDING** (no live credentials; checkout fails safely) |
| Phone OTP | UI hidden while SMS is unavailable (client exception) |
| Question content | **CLIENT QUESTION CONTENT NOT SUPPLIED / NOT AVAILABLE IN PROVIDED PACKAGE** |
| 4k–5k load test | **NOT RUN** — waiting for "WORKERS PAID ACTIVE"; no PASS claimed |
| Test accounts in production | `financepsuguide+rc6diag1@gmail.com`, `financepsuguide+rc61cold1@gmail.com` (unverified) and the operator's sign-up check account — kept, not deleted |

## Fees

No additional platform fee is charged by the developer. Third-party provider fees (for example payment-gateway
charges) may exist; where they arise from the developer's engagement they are covered by the developer as agreed.
