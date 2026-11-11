#!/usr/bin/env bash
# D62: rehearse PROPOSED 0026 on a local copy of the DEVELOPMENT database (phase9-development). READS the dev branch in a
# read-only session; writes nothing to any Neon database. Restores into a throwaway PostgreSQL 18, then 0026 up / checks /
# down / up on the copy, and destroys the copy. Only counts and PASS/FAIL reach the log.
#   WT=<D62 worktree> PY=<venv python> PGBIN=<postgres bin> bash rehearse_0026_dev.sh
# APPLY=1 (owner-approved 2026-11-11, DECISIONS.md D62, development only): after every rehearsal check passes, keep the
# verified dump AES-256 encrypted (passphrase in an owner-only file beside it), prove the dev branch has not changed since
# the dump, apply 0026 to the dev branch, prove every pre-existing table is unchanged, and refresh the Data API schema.
# 0026 is not recorded in psu_meta.applied_migrations (it is still under db/proposed/); roll it back on dev before it is
# promoted to db/migrations.
set -euo pipefail
export PGTZ=UTC PGDATESTYLE="ISO, MDY"
: "${WT:?}" "${PY:?}" "${PGBIN:?}"
LQ=$(brew --prefix libpq)/bin; TS=$(date +%Y%m%dT%H%M%S); umask 077
OUT="$HOME/PSU-backups/d62-0026-dev-$TS"; mkdir -p "$OUT"; TMP=$(mktemp -d "$HOME/PSU-backups/.work-XXXXXX")
PORT=55435; DB="$TMP/pg"; SCR="$WT/serverless/scripts"; UP="$WT/serverless/db/proposed/0026_auth0_identity.sql"; DOWN="$WT/serverless/db/proposed/0026_auth0_identity.down.sql"
exec > >(tee "$OUT/rehearsal.txt") 2>&1
die() { echo "REHEARSAL FAILED: $*" >&2; exit 1; }; ok() { echo "PASS $*"; }; step() { echo "[$(date +%H:%M:%S)] $*"; }
cleanup() { "$PGBIN/pg_ctl" -D "$DB" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }; trap cleanup EXIT

step "1 guard: development branch only"
(cd "$SCR" && "$PY" neon_dev.py verify) | head -1 | grep -q 'branch=phase9-development (br-wild-voice-b3s29q3b)' || die "not the development branch"
PGURL=$(cd "$SCR" && "$PY" -c 'import neon_dev as n; e=n.load_env(); assert e["NEON_PROJECT_ID"]=="wandering-pine-77607644"; print(e["NEON_MIGRATION_DATABASE_URL"])'); export PGURL
case "$PGURL" in *ep-twilight-voice-b3jjivst*) ;; *) die "URL is not the development endpoint";; esac
ok "development project wandering-pine-77607644, branch phase9-development, endpoint ep-twilight-voice-b3jjivst"
DIGEST_SQL="SELECT n.nspname||'.'||c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text, (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text) COLLATE \"C\")), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','neon_auth','psu_meta') ORDER BY 1"
step "2 dump in a read-only session"
RO() { PGOPTIONS="-c default_transaction_read_only=on" "$LQ/psql" "$PGURL" -tA -F '|' -v ON_ERROR_STOP=1 -c "$1"; }
LEDGER=$(RO "SELECT count(*) FROM psu_meta.applied_migrations"); RO "$DIGEST_SQL" > "$TMP/source.txt"; cp "$TMP/source.txt" "$OUT/source-digest.txt"
[ "$(RO "SELECT to_regclass('public.principal') IS NULL")" = "t" ] || die "0026 is already applied on the dev branch"
PGOPTIONS="-c default_transaction_read_only=on" "$LQ/pg_dump" "$PGURL" --format=custom --no-owner --no-acl -f "$TMP/p.dump" || die "pg_dump"
unset PGURL; ok "dump: $(wc -l < "$TMP/source.txt" | tr -d ' ') tables; dev ledger $LEDGER applied"

step "3 restore into a new local PostgreSQL 18"
"$PGBIN/initdb" -D "$DB" -U postgres -A trust -E UTF8 --locale=C >/dev/null || die "initdb"
"$PGBIN/pg_ctl" -D "$DB" -o "-p $PORT -c listen_addresses=127.0.0.1 -k $TMP" -w -l "$TMP/pg.log" start >/dev/null || die "start"
Q=(-h 127.0.0.1 -p "$PORT" -U postgres); "$LQ/psql" "${Q[@]}" -d postgres -qc 'CREATE DATABASE restored' || die "createdb"
"$LQ/pg_restore" --list "$TMP/p.dump" | grep -vE "EXTENSION - pg_session_jwt|COMMENT - EXTENSION pg_session_jwt" > "$TMP/toc.f"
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
"$LQ/pg_restore" "${Q[@]}" -d restored --no-owner --no-acl --single-transaction --exit-on-error -L "$TMP/toc.f" "$TMP/p.dump" 2>"$TMP/restore.err" || { tail -3 "$TMP/restore.err" | cut -c1-200; die "pg_restore"; }
if [ "${APPLY:-}" = 1 ]; then
  PASS_FILE="$OUT/keys/dev-before-0026.pass"; mkdir -p "$OUT/keys"; openssl rand -base64 36 > "$PASS_FILE"; chmod 600 "$PASS_FILE"
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass file:"$PASS_FILE" -in "$TMP/p.dump" -out "$OUT/dev-before-0026.dump.enc" || die "encrypt"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:"$PASS_FILE" -in "$OUT/dev-before-0026.dump.enc" | cmp -s - "$TMP/p.dump" || die "decrypt round-trip"
  if openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:"wrong-$RANDOM" -in "$OUT/dev-before-0026.dump.enc" -out /dev/null 2>/dev/null; then die "wrong passphrase decrypted"; fi
  shasum -a 256 "$OUT/dev-before-0026.dump.enc" | cut -d' ' -f1 > "$OUT/dev-before-0026.sha256"
  ok "encrypted backup kept: decrypt round-trip identical, wrong passphrase refused (key file owner-only)"
fi
rm -f "$TMP/p.dump"
q() { "$LQ/psql" "${Q[@]}" -d restored -tA -F '|' -v ON_ERROR_STOP=1 -c "$1"; }
# The copy is restored --no-acl (as every rehearsal), so it has no grants: functions are called as the superuser here.
# Grants (Worker-only execute, roles refused) are covered by db/tests/test_proposed_0026.py in CI.
qw() { q "$1"; }
psqlf() { "$LQ/psql" "${Q[@]}" -d restored -q -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e.txt" || { tail -2 "$TMP/e.txt" | cut -c1-200; return 1; }; }
q "$DIGEST_SQL" > "$TMP/r0.txt"; diff -q "$TMP/source.txt" "$TMP/r0.txt" >/dev/null && ok "copy identical to the dev branch (every table)" || die "restored copy differs"
FKS="SELECT conrelid::regclass||'|'||conname||'|'||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype='f' AND connamespace::regnamespace::text <> 'neon_auth' ORDER BY 1"
q "$FKS" > "$TMP/fk0.txt"; ACTOR0=$(q "SELECT md5(pg_get_functiondef('app_private.cms_actor(uuid,uuid,uuid,boolean)'::regprocedure))")
USERS=$(q 'SELECT count(*) FROM neon_auth."user"'); TOREF=$(grep -c 'REFERENCES neon_auth."user"' "$TMP/fk0.txt" || true)
LIVE=$(q "SELECT p.user_id||'|'||p.active_session_id||'|'||p.active_session_nonce FROM public.profiles p JOIN neon_auth.session s ON s.id=p.active_session_id AND s.\"userId\"=p.user_id AND s.\"expiresAt\">now() LIMIT 1")
ok "copy: $USERS Neon Auth users, $TOREF foreign keys to neon_auth.user, live claimed session available: $([ -n "$LIVE" ] && echo yes || echo no)"

REPL="'app_private.claim_session(uuid,uuid,text)','app_private.my_profile()','app_private.review_eligible(uuid,uuid)','app_private.cms_student_list(uuid,uuid,uuid,text,text,integer)','app_private.cms_student_detail(uuid,uuid,uuid,uuid)','app_private.cms_student_search(uuid,uuid,uuid,text)','app_private.cms_student_access(uuid,uuid,uuid,uuid)','app_private.cms_grant_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)','app_private.cms_grant_mock_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)'"
FUNCS="SELECT md5(string_agg(pg_get_functiondef(f), '' ORDER BY f::text)) FROM unnest(ARRAY[$REPL]::regprocedure[]) f"
FUNCS0=$(q "$FUNCS")
step "4 0026 up on the copy"
psqlf "$UP" || die "0026 up"
EXCL="principal|identity_link|ext_session|d62_saved|suspension"
q "$DIGEST_SQL" | grep -vE "\.($EXCL)\|" > "$TMP/r1.txt"; grep -vE "\.($EXCL)\|" "$TMP/r0.txt" > "$TMP/r0x.txt"
diff -q "$TMP/r0x.txt" "$TMP/r1.txt" >/dev/null && ok "up: every pre-existing table byte-identical" || die "0026 up changed existing data"
[ "$(q 'SELECT count(*) FROM public.principal p JOIN neon_auth."user" u ON u.id=p.id')" = "$USERS" ] && [ "$(q 'SELECT count(*) FROM public.principal')" = "$USERS" ] && ok "every principal is an existing user id ($USERS), none new" || die "principal set"
[ "$(q "$FKS" | grep -c 'REFERENCES neon_auth."user"' || true)" = 0 ] && ok "no foreign key still points at neon_auth.user ($TOREF moved to principal)" || die "fk left"
if [ -n "$LIVE" ]; then IFS='|' read -r U S N <<<"$LIVE"
  [ "$(qw "SELECT app_private.cms_actor('$U','$S','$N',false)")" = "$U" ] && ok "an existing student's live session still passes cms_actor" || die "existing session refused"
fi
H=$("$PY" -c 'import os; print(os.urandom(32).hex())')
[ "$(q 'SELECT count(*) FROM app_private.d62_students()')" = "$USERS" ] && ok "owner directory source reads the real neon_auth schema (account table): $USERS students" || die "d62_students"
R=$(qw "SELECT status||'|'||user_id||'|'||created FROM app_private.a0_sign_in('sms|rehearsal0026', '+919800000026', '\\x$H'::bytea)")
IFS='|' read -r ST PID CR <<<"$R"; [ "$ST|$CR" = "ok|true" ] && ok "phone-only sign-in on the copy creates a principal with no Neon Auth user" || die "a0_sign_in: $R"
[ "$(q "SELECT count(*) FROM neon_auth.\"user\" WHERE id='$PID'")" = 0 ] || die "phone user has a neon identity"
FREE=$(q "SELECT count(*) FROM cms.courses WHERE free_for_registered"); GOT=$(q "SELECT count(*) FROM cms.entitlements e JOIN cms.courses c ON c.id=e.course_id WHERE e.user_id='$PID' AND c.free_for_registered AND e.source='free-registered'")
[ "$GOT" = "$FREE" ] && ok "phone-only student holds every free course ($GOT of $FREE)" || die "free courses $GOT of $FREE"
if psqlf "$DOWN" 2>/dev/null; then die "down ran with a phone-only student present"; else ok "rollback refused while a phone-only student exists"; fi
q "DELETE FROM public.principal WHERE id='$PID'" >/dev/null

step "5 0026 down on the copy"
psqlf "$DOWN" || die "0026 down"
q "$DIGEST_SQL" > "$TMP/r2.txt"; diff -q "$TMP/r0.txt" "$TMP/r2.txt" >/dev/null && ok "down: every table back to the restored state" || die "down left differences: $(diff "$TMP/r0.txt" "$TMP/r2.txt" | grep '^>' | cut -d'|' -f1 | tr '\n' ' ')"
q "$FKS" > "$TMP/fk2.txt"; diff -q "$TMP/fk0.txt" "$TMP/fk2.txt" >/dev/null && ok "down: every foreign key definition restored exactly" || die "fk definitions differ"
[ "$(q "SELECT md5(pg_get_functiondef('app_private.cms_actor(uuid,uuid,uuid,boolean)'::regprocedure))")" = "$ACTOR0" ] && ok "down: cms_actor restored exactly" || die "cms_actor differs"
[ "$(q "$FUNCS")" = "$FUNCS0" ] && ok "down: all 9 functions D62 replaced restored exactly" || die "replaced functions differ"
psqlf "$UP" && ok "re-apply after rollback succeeds" || die "re-apply"

step "6 destroy the copy"
"$PGBIN/pg_ctl" -D "$DB" -m fast stop >/dev/null; rm -rf "$TMP"; trap - EXIT
ok "local copy destroyed"
if [ "${APPLY:-}" != 1 ]; then
  echo "summary: rehearsal PASS on a copy of the development branch; no Neon database was written; 0026 is applied nowhere"; exit 0
fi

step "7 APPLY to the development branch (owner-approved, development only)"
(cd "$SCR" && "$PY" neon_dev.py verify) | head -1 | grep -q 'branch=phase9-development (br-wild-voice-b3s29q3b)' || die "not the development branch"
PGURL=$(cd "$SCR" && "$PY" -c 'import neon_dev as n; print(n.load_env()["NEON_MIGRATION_DATABASE_URL"])'); export PGURL
case "$PGURL" in *ep-twilight-voice-b3jjivst*) ;; *) die "URL is not the development endpoint";; esac
RO "$DIGEST_SQL" > "$OUT/pre-apply-digest.txt"
cmp -s "$OUT/pre-apply-digest.txt" "$OUT/source-digest.txt" || die "the dev branch changed since the backup was taken; nothing applied (rerun)"
ok "dev branch unchanged since the backup"
"$LQ/psql" "$PGURL" -q -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$OUT/apply.err" || { tail -2 "$OUT/apply.err" | cut -c1-200; die "0026 up on dev"; }
ok "0026 applied to phase9-development"
RO "$DIGEST_SQL" | grep -vE "\.($EXCL)\|" > "$OUT/post-apply.txt"; grep -vE "\.($EXCL)\|" "$OUT/pre-apply-digest.txt" > "$OUT/pre-apply.txt"
diff -q "$OUT/pre-apply.txt" "$OUT/post-apply.txt" >/dev/null && ok "dev: every pre-existing table unchanged by 0026" || die "dev data changed (rollback: run 0026 down, or restore the encrypted backup)"
[ "$(RO 'SELECT count(*) FROM app_private.d62_students()')" = "$(RO 'SELECT count(*) FROM neon_auth."user"')" ] && ok "dev: directory lists every existing account" || die "dev directory count"
unset PGURL
(cd "$SCR" && "$PY" neon_dev.py refresh-schema) >/dev/null && ok "Data API schema cache refreshed" || echo "WARN refresh-schema failed: run neon_dev.py refresh-schema"
echo "summary: rehearsal PASS; encrypted backup kept in $OUT; 0026 APPLIED to the development branch only (not in the ledger)"
