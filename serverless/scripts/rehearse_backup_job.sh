#!/usr/bin/env bash
# Local rehearsal of the D26 serverless backup job (.github/workflows/neon-backup.yml), DEVELOPMENT ONLY.
#
#   bash serverless/scripts/rehearse_backup_job.sh <workdir outside the repo>
#
# Runs the REAL deploy/backup/entrypoint.sh (image built from deploy/backup/Dockerfile) against Neon
# `phase9-development` with the job's settings: PGSSLMODE=verify-full + system CAs, read-only session.
# The only substitution is the R2 upload: a stub helper writes the encrypted artifact into <workdir>
# instead of the (not yet created) backup bucket. Then it checks:
#   1. exactly one *.dump.enc artifact, non-empty, and no plaintext dump anywhere in <workdir>;
#   2. the artifact is not a readable archive without decryption;
#   3. the right passphrase decrypts it into a readable pg_dump archive (TOC listed and counted);
#   4. a wrong passphrase fails.
# Nothing is written to Neon, R2 or Cloudflare. Credentials and the passphrase travel only in the
# environment and are never printed.
set -euo pipefail
# Git Bash: keep container paths literal for docker only (python still needs path conversion).
dk() { MSYS_NO_PATHCONV=1 docker "$@"; }
WORK="${1:?usage: rehearse_backup_job.sh <workdir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ROOT_W="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"
case "$(cd "$WORK" 2>/dev/null && pwd || echo "$WORK")" in "$ROOT"*) echo "workdir must be outside the repo"; exit 1;; esac
mkdir -p "$WORK/out" "$WORK/stub"

PY="${PYTHON:-python}"
"$PY" "$HERE/neon_dev.py" verify >/dev/null   # refuses unless the target is phase9-development

# Connection parts from the git-ignored env file; exported, never echoed.
eval "$("$PY" - "$ROOT/serverless/.env.neon.development" <<'EOF'
import re, sys, shlex
from urllib.parse import urlsplit, unquote
env = dict(m.groups() for m in (re.match(r"^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$", l) for l in open(sys.argv[1], encoding="utf-8")) if m)
u = urlsplit(env["NEON_MIGRATION_DATABASE_URL"].strip().strip('"').strip("'"))
for k, v in (("DB_HOST", u.hostname), ("DB_NAME", u.path.lstrip("/")), ("DB_USER", unquote(u.username)), ("DB_PASSWORD", unquote(u.password))):
    print(f"export {k}={shlex.quote(v)}")
EOF
)"
export BACKUP_AES_PASSPHRASE="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
export R2_BUCKET_NAME=stub R2_ENDPOINT_URL=https://stub.invalid R2_ACCESS_KEY_ID=stub R2_SECRET_ACCESS_KEY=stub

cat > "$WORK/stub/r2_stub.py" <<'EOF'
# Stand-in for r2_transfer.py upload: same argument contract and key check, writes to /out.
import os, shutil, sys
_, cmd, src, key = sys.argv
assert cmd == "upload" and key.startswith("backups/postgres/") and ".." not in key, "bad call"
shutil.copyfile(src, os.path.join("/out", os.path.basename(key)))
EOF

dk build -q -t psu-backup:local "$ROOT_W/deploy/backup" >/dev/null
echo "== job run (entrypoint.sh backup) =="
dk run --rm -e DB_HOST -e DB_NAME -e DB_USER -e DB_PASSWORD -e BACKUP_AES_PASSPHRASE \
  -e R2_BUCKET_NAME -e R2_ENDPOINT_URL -e R2_ACCESS_KEY_ID -e R2_SECRET_ACCESS_KEY \
  -e PGSSLMODE=verify-full -e PGSSLROOTCERT=system -e PGOPTIONS="-c default_transaction_read_only=on" \
  -e R2_HELPER=/stub/r2_stub.py -v "$WORK/stub:/stub:ro" -v "$WORK/out:/out" \
  psu-backup:local backup

echo "== checks =="
n=$(ls "$WORK/out"/*.dump.enc | wc -l); [ "$n" -eq 1 ] || { echo "FAIL: $n artifacts"; exit 1; }
ART="$(basename "$(ls "$WORK/out"/*.dump.enc)")"
[ -s "$WORK/out/$ART" ] && echo "PASS 1: one non-empty artifact $ART ($(wc -c < "$WORK/out/$ART") bytes)"
if find "$WORK" -name '*.custom' | grep -q .; then echo "FAIL: plaintext dump left"; exit 1; fi
echo "PASS 1b: no plaintext dump in workdir"
check() { dk run --rm -e P="$1" -v "$WORK/out:/out:ro" --entrypoint sh psu-backup:local -c \
  'openssl enc -d -aes-256-cbc -pbkdf2 -pass env:P -in /out/'"$ART"' -out /tmp/d 2>/dev/null && pg_restore --list /tmp/d | grep -vc "^;"'; }
if dk run --rm -v "$WORK/out:/out:ro" --entrypoint sh psu-backup:local -c "pg_restore --list /out/$ART" >/dev/null 2>&1; then
  echo "FAIL: artifact readable without decryption"; exit 1; fi
echo "PASS 2: artifact is not readable without decryption"
toc=$(check "$BACKUP_AES_PASSPHRASE") || { echo "FAIL: decrypt/list with the right passphrase"; exit 1; }
echo "PASS 3: decrypts to a readable pg_dump archive ($toc TOC entries)"
if check "wrong-$BACKUP_AES_PASSPHRASE" >/dev/null 2>&1; then echo "FAIL: wrong passphrase decrypted"; exit 1; fi
echo "PASS 4: wrong passphrase fails"
