# Backup automation — owner setup checklist (D26) — 2026-10-25

**Finding (2026-10-25).** No automated production backup has ever run. The old OCI nightly job is retired (it failed every
night until 2026-10-08). The D26 jobs `neon-backup.yml` (database, nightly) and `r2-content-backup.yml` (PDF objects,
weekly) have zero runs: the `production-backup` environment did not exist, so they had no credentials. Operator backups
work (fresh encrypted backup + verified restore, 2026-10-25), but they are manual.

**Done by engineering (2026-10-25).**
- GitHub environment `production-backup` created. Deployment branches: **`main` only** (no other branch, tag or fork
  workflow can read its secrets). No required reviewer, because a scheduled run would otherwise wait for a click every night.
- Secrets: **none installed.** Engineering never handles the values.

These credentials are separate from the website's runtime secrets (Cloudflare Pages / Workers). Never reuse the
`psu_worker`, `neondb_owner` or website R2 keys here.

## 1. Neon: read-only backup role (owner runs once, Neon SQL editor, production branch, as `neondb_owner`)

Production has no backup role today (read-only check: login roles are `authenticator`, `neon_auth`, `neon_service`,
`neondb_owner`, `psu_worker`). `pg_dump` must read every row including RLS-protected tables, so the role needs
`BYPASSRLS` and `pg_read_all_data`, and is forced read-only:

```sql
CREATE ROLE psu_backup LOGIN BYPASSRLS PASSWORD '<generate in a password manager, 32+ chars>';
GRANT pg_read_all_data TO psu_backup;
ALTER ROLE psu_backup SET default_transaction_read_only = on;
```

The workflow also sets `default_transaction_read_only=on` per session. Use the **direct** (non-pooler) host.

## 2. Cloudflare R2: two API tokens

| Token | Permission | Bucket |
|---|---|---|
| backup-writer | Object Read & Write | the private **backup** bucket only (create it if it does not exist; never public) |
| content-reader | Object Read only | the production **content** bucket only |

## 3. Install the secrets (owner, own terminal — values are typed at the prompt, never pasted into chat or files)

```bash
for s in NEON_BACKUP_HOST NEON_BACKUP_DB NEON_BACKUP_USER NEON_BACKUP_PASSWORD \
         R2_BACKUP_BUCKET R2_BACKUP_ENDPOINT_URL R2_BACKUP_ACCESS_KEY_ID R2_BACKUP_SECRET_ACCESS_KEY \
         BACKUP_AES_PASSPHRASE \
         R2_CONTENT_BUCKET R2_CONTENT_ACCESS_KEY_ID R2_CONTENT_SECRET_ACCESS_KEY CONTENT_PREFIX; do
  gh secret set "$s" --env production-backup --repo Sasisundar2211/finance_psu_guide
done
```

| Secret | Value |
|---|---|
| `NEON_BACKUP_HOST` / `NEON_BACKUP_DB` | production direct host / database name |
| `NEON_BACKUP_USER` / `NEON_BACKUP_PASSWORD` | `psu_backup` / its password (step 1) |
| `R2_BACKUP_BUCKET`, `R2_BACKUP_ACCESS_KEY_ID`, `R2_BACKUP_SECRET_ACCESS_KEY` | backup bucket + backup-writer token |
| `R2_BACKUP_ENDPOINT_URL` | `https://<account id>.r2.cloudflarestorage.com` |
| `BACKUP_AES_PASSPHRASE` | new random 32+ chars. **Also store it in the client's password manager**: without it no backup can be restored |
| `R2_CONTENT_*`, `CONTENT_PREFIX` | content bucket + content-reader token; prefix of the PDF objects (e.g. `prod/assets/`) |

Then tell engineering "secrets installed" (names only). Engineering checks `gh secret list --env production-backup` shows all 13.

## 4. Engineering, after the secrets exist (approved 2026-10-25)

1. Manual run of `neon-backup.yml` (Actions → Run workflow, branch `main`) → must succeed. The job writes
   `<name>.dump.enc` + `<name>.manifest.json` (SHA-256 of the encrypted object and of the plaintext dump, size, TOC
   count, timestamps, run id) and then runs `entrypoint.sh verify <key>` itself (download, SHA-256 vs manifest,
   decrypt, dump SHA-256, archive listed). Any checksum difference fails the run.
2. Download that encrypted object and its manifest, verify both SHA-256 values, decrypt, restore into a disposable
   PostgreSQL 18, compare per-table row counts and digests with a read-only production snapshot
   (`serverless/scripts/rehearse_restore.sh` procedure: vanilla PostgreSQL needs the Neon-only `pg_session_jwt`
   excluded and its roles/`auth.*` stubs pre-created; `entrypoint.sh restore` as-is targets a fresh **Neon** branch).
3. Manual run of `r2-content-backup.yml` → every source object and backup copy is SHA-256-compared and a run manifest
   `backups/manifests/content-<UTC>.json` is written; then `python deploy/backup/r2_content_copy.py restore
   <manifest-key> <empty dir>` (backup credentials only) must rebuild every object with matching SHA-256.
4. Only after 1–3 pass: uncomment both `schedule:` blocks (one commit to `main`, normal PR and CI).
5. Confirm the first **scheduled** run of each succeeds; record run IDs in the handover evidence.

Integrity added 2026-10-26 (security audit R4); rehearsed locally on `phase9-development` with
`serverless/scripts/rehearse_backup_job.sh` (real image, entrypoint and helper; R2 replaced by a directory).
Retention (D28): no job deletes or overwrites anything (write-once keys); `python deploy/backup/r2_transfer.py
inventory` reports count, size, oldest/newest and unpaired objects. Any deletion needs a client-confirmed retention
policy (then an R2 lifecycle rule), never code in these jobs. Encryption (AES-256-CBC/PBKDF2) is unchanged (D11.3, D26).
