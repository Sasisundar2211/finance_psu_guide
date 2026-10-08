# Finance PSU Guide — source handover (2026-10-08)

## Files

| File | Purpose |
|---|---|
| `financepsuguide-full-history-2026-10-08.bundle` | Full git history: all branches and tags (49,353,669 bytes) |
| `financepsuguide-full-history-2026-10-08.bundle.sha256` | `01d00d579a47fd22234fd66f131a70f3569072a873e6e80bdbaa5ac3d02987d6` |

Release candidate: tag **`finance-psu-production-rc6`** → commit **`49f2c979e877f3232f61b59eb881c944e145d2ff`**
(branch `release/finance-psu-production-rc6`). Evidence: branch `build/owner-cms-dev`, commit `fa7e4a4`
(`tasks/evidence/final-gate-rc6-2026-10-08/`). Production currently runs RC5 (Pages deployment `45a3d286`).

The bundle contains no secrets: only `.env.example` is tracked. Secrets live in the client's Cloudflare, Neon, Google,
Brevo and Razorpay accounts (D30).

## 1. Check the file

```bash
sha256sum financepsuguide-full-history-2026-10-08.bundle      # must print the hash above
git init -q /tmp/verify && git -C /tmp/verify bundle verify "$PWD/financepsuguide-full-history-2026-10-08.bundle"
```
(On Windows PowerShell: `Get-FileHash .\financepsuguide-full-history-2026-10-08.bundle -Algorithm SHA256`.)

## 2. Restore / clone

```bash
git clone financepsuguide-full-history-2026-10-08.bundle financepsuguide
cd financepsuguide
git fetch origin 'refs/heads/*:refs/remotes/origin/*' 'refs/tags/*:refs/tags/*'
git checkout -b release/finance-psu-production-rc6 finance-psu-production-rc6
git log --oneline -1          # 49f2c97 feat(site): homepage announcement strip ...
```

## 3. Move into the client's PRIVATE repository

1. The client creates an **empty private** repository (GitHub → New repository → Private; no README/licence).
2. From the clone above:
   ```bash
   git remote remove origin                       # the bundle path
   git remote add origin git@github.com:<CLIENT_ORG>/<PRIVATE_REPO>.git
   for b in $(git branch -r | grep -v HEAD | sed 's#origin/##'); do git branch --track "$b" "origin/$b" 2>/dev/null; done
   git push origin --all
   git push origin --tags
   ```
3. In the new repo: Settings → confirm **Private**; set the default branch to `main` (or to the release branch the client
   deploys from); add the GitHub Actions secrets listed in the runbook (backup job) from the client's own accounts.
4. Do **not** push to the developer's existing personal origin: it is public.

## 4. Production steps still pending (each needs separate typed approval)

1. Backup of the production Neon branch (manifest < 6 h old), then `scripts/neon_prod.py plan` → rehearsal →
   `APPLY 15 TO <project>` for migration 0015 → `refresh-schema` → verify.
2. Deploy tag `finance-psu-production-rc6` to Cloudflare Pages production, then run the smoke checks.
3. Owner adds the first announcement / original prices / exam pattern in the CMS as needed. Nothing is invented by engineering.

## 5. Status summary

| Item | Status |
|---|---|
| RC6 (D36) engineering | DONE — gate PASS 27/27 on cms-dev preview |
| Migration 0015 | Applied on **dev** only; production pending approval |
| Google login + signup | DONE (additive; email/password unchanged) |
| Previous Papers | Presentation only, fail-closed (no list, metadata or file) |
| Mock series / sections | Out of scope (D36-4) |
| Practice progress | Out of scope (D36-4) |
| Question content | **CLIENT QUESTION CONTENT NOT SUPPLIED / NOT AVAILABLE IN PROVIDED PACKAGE** |
| Razorpay | **ENGINEERING READY — PROVIDER APPROVAL PENDING** |
| Phone OTP | UI hidden while SMS is unavailable (client exception) |
| CMS acceptance screenshots 02–06 | Waiting for the owner's manual captures |
| High-concurrency load test | NOT RUN — waiting for confirmation that Cloudflare Workers Paid is active; no PASS claimed |

## Fees

No additional platform fee is charged by the developer. Third-party provider fees (for example payment-gateway
charges) may exist; where they arise from the developer's engagement they are covered by the developer as agreed.
