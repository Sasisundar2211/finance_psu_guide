# D26 serverless backup job: local rehearsal (dev only), 2026-09-29 18:48 IST

Command: `PYTHON=<venv python> bash serverless/scripts/rehearse_backup_job.sh <scratch dir outside the repo>`.

What it exercised:
- The **real** `deploy/backup/entrypoint.sh backup`, in the image built from `deploy/backup/Dockerfile` (PostgreSQL 18 client, OpenSSL, boto3 pinned).
- Target: Neon `phase9-development`, confirmed by `neon_dev.py verify`.
- The workflow's session settings: `PGSSLMODE=verify-full` with `PGSSLROOTCERT=system`, and a read-only session (`default_transaction_read_only=on`).
- The only substitution: the R2 upload is a stub helper with the same argument contract and key check, which writes into the scratch directory. **The backup bucket and its scoped token do not exist yet; the client creates them (D26/D30).**

Output:

```
== job run (entrypoint.sh backup) ==
backup-service: dumping database (custom format)
backup-service: encrypting (AES-256-CBC, PBKDF2)
backup-service: uploading to R2
backup-service: uploaded backups/postgres/neondb-20260929T131807Z-1f8e592f.dump.enc
== checks ==
PASS 1: one non-empty artifact neondb-20260929T131807Z-1f8e592f.dump.enc (89968 bytes)
PASS 1b: no plaintext dump in workdir
PASS 2: artifact is not readable without decryption
PASS 3: decrypts to a readable pg_dump archive (151 TOC entries)
PASS 4: wrong passphrase fails
```

Static guards: `tests/test_ops_config.py` passes 36/36, including 3 new `NeonBackupWorkflowTests`. Three mutations were each caught (1 failure each):
- enabling the schedule;
- `PGSSLMODE: require`;
- `contents: write`.

What was not verified here:
- a real upload to R2 (`r2_transfer.py` upload and size verification);
- the GitHub-hosted run itself;
- the nightly schedule (deliberately off until 9I);
- the weekly R2 content copy (D26, not built).

Restoring such an artifact was rehearsed separately (`rehearse_restore.sh`, digest-identical; `tasks/evidence/r2-2026-09-29/`).

Nothing was written to Neon, R2 or Cloudflare. The scratch artifacts were encrypted and are removed with the scratch directory.
