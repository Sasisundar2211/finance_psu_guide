# ENCRYPTED_TRANSFER_CHECKLIST.md — private material that is deliberately outside GitHub

Companion to [`NEW_DEVICE_SETUP.md`](NEW_DEVICE_SETUP.md). Recorded 2026-10-27 from the old development computer.
File **names and locations only**: no value appears here. Nothing on this list is ever committed, pushed, pasted
into chat or tickets, or uploaded to a shared drive unencrypted.

## Rules

1. **Regenerate rather than copy** where the provider allows it: new Neon API key, new `wrangler login`, new
   `gh auth login`. Revoke the old computer's credentials once the new ones work.
2. Move everything else in **one encrypted archive** (7-Zip AES-256 with "Encrypt file names", or an `age`/GPG
   archive) on a USB drive you control or a direct device-to-device transfer. The passphrase travels separately,
   by voice or a password manager, never in the same channel as the archive.
3. Verify every copied file against `SHA256SUMS` on the new computer, then wipe the USB copy.
4. Production material (production env files, production backups) is the **client's** (D30). Copy it only if the
   client wants this computer to keep operator access, and record that decision.
5. After the new computer is verified, securely delete the old computer's copies (or keep the old disk encrypted
   and offline until the client approves disposal). Attempt-data retention follows D28.

## A. Credentials and environment files (git-ignored)

| Item | Location on the old computer | Action |
|---|---|---|
| Neon development env | `serverless/.env.neon.development` in `D:/financepsuguide-9b`, `-backup`, `-cms-crud`, `-d45-deploy`, `-d46`, `-d47`, `-d48`, `-final-production`, `-mqs-fix`, `-rc2`, `-safe-mode-deploy`, `-0019-deploy` | Copy **one** current copy, or regenerate (new `NEON_API_KEY`) and fill in the §7 names |
| Local Pages secrets | `D:/financepsuguide-9b/serverless/.dev.vars` | Encrypted copy (avoids rotating `psu_worker`, see NEW_DEVICE_SETUP §9) |
| Neon production target pins | `serverless/.env.neon.production` in `-0019-deploy`, `-0020-release`, `-0021-release`, `-d45-deploy`, `-d48-deploy`, `-d48-live-off`, `-rc2`, `-safe-mode-deploy` | Only with client approval. One current copy, placed in each recreated release worktree that needs it |
| Pages production env | `D:/financepsuguide-rc2/serverless/.env.pages.production` | Only with client approval |
| Demo env | `D:/financepsuguide-demo/.env.demo` | Not needed: `devtools/demo.sh setup` regenerates random local values |
| Wrangler OAuth token | `%APPDATA%\xdg.config\.wrangler\config\default.toml` | **Do not copy.** Run `npx wrangler login` on the new computer |
| GitHub CLI token | Windows Credential Manager / `gh` config | **Do not copy.** Run `gh auth login` |
| gstack browser tokens | `.gstack/terminal-internal-token` in `-cms-crud`, `-mqs-fix` | **Do not copy.** Session-local, regenerated automatically |
| Backup AES passphrase(s) | Operator password manager; key folders `keys/` beside the backups below | Password manager only. Never inside the backup archive itself |

## B. Database backups (customer and attempt data; encrypted at rest where noted)

| Item | Location | Contents | Action |
|---|---|---|---|
| Production backups | `E:/DevData/finance-psu-backups/production/` | Encrypted production dumps + manifests from the 0019–0021 releases | Client decision. The canonical copies are in the private R2 backup bucket (GitHub `neon-backup.yml`). Copy only if the client wants a local copy |
| Development backups | `E:/DevData/financepsu-dev-backups/` (`*.dump.enc`, `keys/`, `SHA256SUMS`) | `phase9-development` dumps | Optional. Development can be re-dumped from Neon |
| Early dev dumps | `D:/financepsu-backups/` (2026-09-27 … 2026-10-06; some **unencrypted** `.dump`, Django dev/demo dumps, `keys/`) | Development/demo data | Optional. If kept, re-encrypt the plain `.dump` files before moving |
| Pre-release backup "keep" dirs | Paths given to `01_backup_0020.sh` / `01_backup_0021.sh` (outside the repositories; see each release's evidence manifest) | Fresh encrypted production dumps + restore manifests | Client decision, as for production backups |

## C. Client content and private documents

| Item | Location | Action |
|---|---|---|
| AAI question-set packages | `D:/finance-psu-guide-imports/AAI_Junior_Executive_Model_Question_Sets_Production_Package.zip`, `D:/financepsuguide/content-imports/aai-model-question-sets/Finance_PSU_AAI_Model_Sets_Ready_For_Integration.zip` | Client's proprietary content: encrypted transfer. Already imported (`content/aai-junior-executive-model-sets` branch holds the import tooling, not the zip) |
| Client review pack | `D:/financepsuguide-review-2026-09-26/` (report, screenshots, previous-papers inventory CSV) | Encrypted transfer |
| Client agreements, invoices, private evidence | Wherever the operator keeps them (not in any repository folder) | Encrypted transfer, or leave with the client |
| Previous Papers source files (D29) | Client Google Drive (read-only importer credential) | Not copied. Remains in the client's Drive |

## D. Local-only artefacts that need no transfer

| Item | Why not |
|---|---|
| `D:/financepsuguide-handover/*.bundle` (full-history bundle 2026-10-08) | Superseded: every commit is on GitHub. Keep the old copy offline until the new clone is verified |
| `D:/financepsuguide-final-gate-7505c0b*`, `-final-scan`, `-final-scan-results` | Local gate run outputs. Their evidence is committed on the evidence branches; `-final-scan` is a local clone of `-final-production` |
| `.venv/`, `node_modules/`, `.wrangler/`, `__pycache__/` | Rebuilt by NEW_DEVICE_SETUP §4–§5 |
| `D:/financepsuguide/AutoHarness/` | Third-party repository (`github.com/aiming-lab/AutoHarness`); re-clone if wanted |
| Browser profiles, cookies, gstack browser state | Never transferred. Sign in again on the new computer |
| Claude/agent local state (`.claude/`, `.remember/`, scratchpad worktrees) | Not project source. The scratchpad worktrees' branches are on GitHub |

## Transfer record (fill in on the day)

| Step | Done | By | Date |
|---|---|---|---|
| Archive created; file list reviewed against A–C | ☐ | | |
| Passphrase sent by a separate channel | ☐ | | |
| `SHA256SUMS` verified on the new computer | ☐ | | |
| Old credentials revoked (Neon API key, wrangler, gh) | ☐ | | |
| USB copy wiped | ☐ | | |
| Old-computer copies deleted / disk retained encrypted (client decision) | ☐ | | |
