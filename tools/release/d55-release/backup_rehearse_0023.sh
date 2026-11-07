#!/usr/bin/env bash
# Issue #27: real production backup and restore rehearsal for migration 0023. READS production (read-only session); writes nothing there.
# 1 guard target and ledger; 2 pg_dump + source digests; 3 encrypt, drop plaintext, refuse wrong passphrase, decrypt;
# 4 restore into a new local PostgreSQL 18; 5 compare every table; 6 0023 up, down, up ON THE COPY; 7 write the manifest
# neon_prod.py checks; 8 destroy the copy and all plaintext. Only counts and PASS/FAIL reach the log; never data or secrets.
# The key is stored only in the login Keychain, under the service name it prints.
#   WT=<worktree> PY=<python> PGBIN=<postgres server bin> bash backup_rehearse_0023.sh
set -euo pipefail
# Digests compare text forms: both sides must print timestamps the same way.
export PGTZ=UTC PGDATESTYLE="ISO, MDY"
: "${WT:?}" "${PY:?}" "${PGBIN:?}"
LQ=$(brew --prefix libpq)/bin; TS=$(date +%Y%m%dT%H%M%S); umask 077
OUT="$HOME/PSU-backups/d55-0023-$TS"; TMP=$(mktemp -d "$HOME/PSU-backups/.work-XXXXXX" 2>/dev/null || { mkdir -p "$HOME/PSU-backups"; mktemp -d "$HOME/PSU-backups/.work-XXXXXX"; })
PORT=55434; DB="$TMP/pg"; SCR="$WT/serverless/scripts"; MIG="$WT/serverless/db/migrations/0023_free_course_access.sql"; DOWN="$WT/serverless/db/rollback/0023_free_course_access.down.sql"
mkdir -p "$OUT"; chmod 700 "$HOME/PSU-backups" "$OUT"; exec > >(tee "$OUT/rehearsal.txt") 2>&1
die() { echo "REHEARSAL FAILED: $*" >&2; exit 1; }; ok() { echo "PASS $*"; }; step() { echo "[$(date +%H:%M:%S)] $*"; }
cleanup() { "$PGBIN/pg_ctl" -D "$DB" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }; trap cleanup EXIT
case "$OUT" in "$WT"/*) die "output is inside the repository";; esac

step "1 guard: production target; ledger 21 applied, only 0023 pending"
plan=$(cd "$SCR" && "$PY" neon_prod.py --production plan 2>&1) || die "plan"
grep -q 'branch production (default)' <<<"$plan" && grep -q 'applied: 21; pending: 1' <<<"$plan" && grep -q '0023_free_course_access.sql (sha256 5a3d7e35eec5)' <<<"$plan" || die "unexpected target or ledger"
ok "target production, applied 21, pending only 0023 (digest 5a3d7e35eec5)"
[ "$(shasum -a 256 "$MIG" | cut -c1-12)" = 5a3d7e35eec5 ] || die "0023 digest"; [ "$(shasum -a 256 "$DOWN" | cut -c1-12)" = 2e5310dbaabb ] || die "rollback digest"
IDS=$(cd "$SCR" && "$PY" -c 'import neon_prod as n; e=n.load_env(); print(e["PRODUCTION_PROJECT_ID"], e["PRODUCTION_ENDPOINT_ID"])')
PGURL=$(cd "$SCR" && "$PY" -c 'import neon_prod as n; print(n.load_env()["NEON_MIGRATION_DATABASE_URL"])'); export PGURL

step "2 dump in a read-only session (custom format, no owner, no acl)"
DIGEST_SQL="SELECT n.nspname||'.'||c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text, (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text) COLLATE \"C\")), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','neon_auth','psu_meta') ORDER BY 1"
PGOPTIONS="-c default_transaction_read_only=on" "$LQ/psql" "$PGURL" -tA -F '|' -v ON_ERROR_STOP=1 -c "$DIGEST_SQL" > "$TMP/source.txt" || die "source digests"
PGOPTIONS="-c default_transaction_read_only=on" "$LQ/pg_dump" "$PGURL" --format=custom --no-owner --no-acl -f "$TMP/p.dump" || die "pg_dump"
PGOPTIONS="-c default_transaction_read_only=on" "$LQ/psql" "$PGURL" -tA -F '|' -v ON_ERROR_STOP=1 -c "$DIGEST_SQL" > "$TMP/source2.txt" || die "source digests 2"
unset PGURL; CREATED=$(date +%s)
[ -s "$TMP/source.txt" ] || die "no source digests"
"$LQ/pg_restore" --list "$TMP/p.dump" > "$TMP/toc.txt"
TABLES=$(wc -l < "$TMP/source.txt" | tr -d ' '); ROWS=$(awk -F'|' '{s+=$2} END {print s+0}' "$TMP/source.txt")
ok "dump taken: $TABLES tables, $ROWS rows, $(wc -c < "$TMP/p.dump" | tr -d ' ') bytes"
if diff -q "$TMP/source.txt" "$TMP/source2.txt" >/dev/null; then ok "source unchanged during the dump"; else echo "INFO the live site changed $(diff "$TMP/source.txt" "$TMP/source2.txt" | grep -c '^>') table(s) during the dump (session rows); those are compared against the digest taken right before the dump only if identical"; fi
grep -E ' EXTENSION ' "$TMP/toc.txt" | sed 's/^[^;]*; *//' | awk '{print "INFO extension in dump:", $NF, $(NF-1)}' | sort -u || true

step "3 encrypt (AES-256-CBC, PBKDF2, project parameters), remove plaintext, refuse a wrong passphrase, decrypt"
# The key goes only into the login Keychain, never a file, and reaches openssl through the environment.
NAME="production-$TS.dump.enc"; SVC="psu-backup-$NAME"; BACKUP_AES_PASSPHRASE=$(openssl rand -base64 36 | tr -d '\n'); export BACKUP_AES_PASSPHRASE
printf 'add-generic-password -U -a psu-backup -s %s -l "Finance PSU backup key" -T /usr/bin/security -w %s\n' "$SVC" "$BACKUP_AES_PASSPHRASE" | security -i >/dev/null 2>&1 || die "keychain"
[ "$(security find-generic-password -a psu-backup -s "$SVC" -w)" = "$BACKUP_AES_PASSPHRASE" ] || die "keychain read-back"
PLAIN=$(shasum -a 256 "$TMP/p.dump" | cut -c1-64)
openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_AES_PASSPHRASE -in "$TMP/p.dump" -out "$OUT/$NAME" || die "encrypt"; rm -f "$TMP/p.dump"
[ "$(head -c 8 "$OUT/$NAME")" = "Salted__" ] || die "not encrypted"
if openssl enc -d -aes-256-cbc -pbkdf2 -pass "pass:wrong-$RANDOM" -in "$OUT/$NAME" -out /dev/null 2>/dev/null; then die "wrong passphrase decrypted"; fi
ok "wrong passphrase refused"
ENC=$(shasum -a 256 "$OUT/$NAME" | cut -c1-64)
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_AES_PASSPHRASE -in "$OUT/$NAME" -out "$TMP/p.dump" || die "decrypt"
[ "$(shasum -a 256 "$TMP/p.dump" | cut -c1-64)" = "$PLAIN" ] || die "decrypted bytes differ"; ok "decrypted bytes match the dump"; unset BACKUP_AES_PASSPHRASE

step "4 restore into a new local PostgreSQL 18 (127.0.0.1:$PORT)"
"$PGBIN/initdb" -D "$DB" -U postgres -A trust -E UTF8 --locale=C >/dev/null || die "initdb"
"$PGBIN/pg_ctl" -D "$DB" -o "-p $PORT -c listen_addresses=127.0.0.1 -k $TMP" -w -l "$TMP/pg.log" start >/dev/null || die "start"
Q=(-h 127.0.0.1 -p "$PORT" -U postgres); "$LQ/psql" "${Q[@]}" -d postgres -qc 'CREATE DATABASE restored' || die "createdb"
# Neon-only pg_session_jwt cannot exist on vanilla Postgres: same exclusion and stubs as rehearse_restore.sh and db/tests/local_stubs.sql.
grep -vE "EXTENSION - pg_session_jwt|COMMENT - EXTENSION pg_session_jwt" "$TMP/toc.txt" > "$TMP/toc.f"
cat > "$TMP/pre.sql" <<'SQL'
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['neon_auth','authenticated','anonymous','psu_worker','authenticator','neon_service','neondb_owner'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.user_id() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub' $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT CASE WHEN auth.user_id() ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN auth.user_id()::uuid END $$;
SQL
"$LQ/psql" "${Q[@]}" -d restored -q -v ON_ERROR_STOP=1 -f "$TMP/pre.sql" || die "prepare"
"$LQ/pg_restore" "${Q[@]}" -d restored --no-owner --no-acl --single-transaction --exit-on-error -L "$TMP/toc.f" "$TMP/p.dump" 2>"$TMP/restore.err" || { sed -E 's/(postgres(ql)?:\/\/)[^ ]*/\1***/' "$TMP/restore.err" | tail -3 | cut -c1-200; die "pg_restore"; }
ok "restored in one transaction (excluded only pg_session_jwt: $(( $(wc -l < "$TMP/toc.txt") - $(wc -l < "$TMP/toc.f") )) entries)"
q() { "$LQ/psql" "${Q[@]}" -d restored -tA -F '|' -v ON_ERROR_STOP=1 -c "$1"; }
step "5 compare every table with production"
q "$DIGEST_SQL" > "$TMP/r0.txt"
if diff -q "$TMP/source.txt" "$TMP/r0.txt" >/dev/null || diff -q "$TMP/source2.txt" "$TMP/r0.txt" >/dev/null; then ok "$TABLES tables: row counts and content digests identical to production"
else echo "INFO tables that differ: $(diff "$TMP/source2.txt" "$TMP/r0.txt" | grep '^>' | cut -d'|' -f1 | sed 's/^> //' | tr '\n' ' ')"; cp "$TMP/source2.txt" "$OUT/.src-diff"; cp "$TMP/r0.txt" "$OUT/.rst-diff"; die "restored data differs"; fi
[ "$(q "SELECT count(*) FROM psu_meta.applied_migrations")" = 21 ] && ok "copy ledger 21 applied" || die "copy ledger"
CAT=$(q "SELECT jsonb_array_length(app_private.cms_published_catalog())"); ok "published catalogue function answers on the copy ($CAT items)"
HOME0=$(q "SELECT app_private.cms_public_catalog()::text")

step "6 0023 up, down, up ON THE COPY"
psqlf() { "$LQ/psql" "${Q[@]}" -d restored -q -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e.txt" || { tail -2 "$TMP/e.txt" | cut -c1-200; return 1; }; }
chg() { { diff "$1" "$2" || true; } | { grep '^>' || true; } | cut -d'|' -f1 | sed 's/^> //' | tr '\n' ' ' | sed 's/ $//'; }
psqlf "$MIG" || die "0023 up"; q "$DIGEST_SQL" > "$TMP/r1.txt"; C=$(chg "$TMP/r0.txt" "$TMP/r1.txt")
[ "$(q "SELECT count(*) FROM cms.courses WHERE free_for_registered")" = 1 ] || die "exactly one course must be free"
[ "$(q "SELECT title FROM cms.courses WHERE free_for_registered")" = "AAI Finance Course Bundle" ] || die "wrong free course"
for t in $C; do case "$t" in cms.courses|cms.entitlements|cms.audit) ;; *) die "0023 up changed another table: $t";; esac; done; ok "up: only courses, entitlements and audit changed ($C)"
P=$(q "SELECT count(*) FROM public.profiles"); F=$(q "SELECT count(*) FROM cms.entitlements WHERE source = 'free-registered' AND revoked_at IS NULL AND expires_at IS NULL")
[ "$P" = "$F" ] && ok "every existing profile holds the free entitlement ($F of $P)" || die "backfill: $F of $P"
[ "$(q "SELECT count(*) FROM cms.price_plans WHERE archived_at IS NULL AND course_id IN (SELECT id FROM cms.courses WHERE free_for_registered)")" = 0 ] && ok "no live plan on the free course" || die "plans"
[ "$(q "SELECT jsonb_array_length(app_private.cms_published_catalog())")" = "$CAT" ] && ok "catalogue unchanged after up" || die "catalogue after up"
psqlf "$DOWN" || die "0023 down"; q "$DIGEST_SQL" > "$TMP/r2.txt"
D=$(chg "$TMP/r0.txt" "$TMP/r2.txt"); [ -z "$D" ] || [ "$D" = "cms.audit" ] && ok "down: every table back to the restored state (the audit row is kept by design)" || die "down left differences: $D"
[ "$(q "SELECT count(*) FROM information_schema.columns WHERE table_schema='cms' AND table_name='courses' AND column_name='free_for_registered'")" = 0 ] || die "column left"
[ "$(q "SELECT app_private.cms_public_catalog()::text")" = "$HOME0" ] && ok "public catalogue output identical after down" || die "catalogue after down"
psqlf "$MIG" || die "0023 re-up"; ok "re-apply after rollback succeeds"
psqlf "$DOWN" || die "0023 second down"; if psqlf "$DOWN" 2>/dev/null; then echo "INFO a second rollback on an already rolled-back copy is a no-op"; else ok "second rollback refused"; fi

step "7 manifest neon_prod.py checks"
read -r PID EP <<<"$IDS"; "$PY" - "$OUT/$NAME" "$PID" "$EP" "$ENC" "$CREATED" "$OUT/manifest.json" <<'PY'
import json,sys
f,p,e,s,c,o=sys.argv[1:]; json.dump({"project_id":p,"endpoint_id":e,"file":f,"encrypted_sha256":s,"created_at":int(c),"restore_verified":True},open(o,"w"),indent=1)
PY
(cd "$SCR" && "$PY" -c 'import sys,neon_prod as n; e=n.load_env(); n.check_backup(sys.argv[1],e,e["PRODUCTION_ENDPOINT_ID"])' "$OUT/manifest.json") | cut -c1-70 | sed 's/^/INFO /'
(cd "$OUT" && shasum -a 256 "$NAME" > SHA256SUMS); ok "manifest accepted by neon_prod.py's own check; valid for 6 hours"
step "8 destroy the copy and plaintext"; trap - EXIT; cleanup; [ ! -e "$TMP" ] && ok "local copy and plaintext destroyed"
echo "encrypted sha256 $ENC"; echo "backup dir $OUT"; echo "keychain service $SVC"; echo "summary: rehearsal PASS; production not written; 0023 not applied to production"
