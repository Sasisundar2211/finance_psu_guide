#!/usr/bin/env bash
# READ ONLY on production. Restores the pre-migration backup locally, applies 0022 to the copy, and compares every table digest with live production.
# Prints table names and row counts only, never data or secrets. The copy and plaintext are destroyed on exit.
#   WT=<worktree> PY=<python> PGBIN=<postgres bin> BK=<backup dir> bash compare_prod_to_backup.sh
set -euo pipefail; export PGTZ=UTC PGDATESTYLE="ISO, MDY"; umask 077
: "${WT:?}" "${PY:?}" "${PGBIN:?}" "${BK:?}"
LQ=$(brew --prefix libpq)/bin; TMP=$(mktemp -d "$HOME/PSU-backups/.work-XXXXXX"); PORT=55435; DB="$TMP/pg"; SCR="$WT/serverless/scripts"; MIG="$WT/serverless/db/migrations/0022_homepage_hero_text.sql"
cleanup() { "$PGBIN/pg_ctl" -D "$DB" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }; trap cleanup EXIT
ENC=$(ls "$BK"/*.dump.enc); NAME=$(basename "$ENC"); (cd "$BK" && shasum -a 256 -c SHA256SUMS >/dev/null) || { echo "FAIL backup checksum"; exit 1; }; echo "PASS backup checksum $NAME"
BACKUP_AES_PASSPHRASE=$(security find-generic-password -a psu-backup -s "psu-backup-$NAME" -w); export BACKUP_AES_PASSPHRASE
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_AES_PASSPHRASE -in "$ENC" -out "$TMP/p.dump"; unset BACKUP_AES_PASSPHRASE; echo "PASS backup decrypts with the Keychain key"
DIGEST_SQL="SELECT n.nspname||'.'||c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text, (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text) COLLATE \"C\")), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','neon_auth','psu_meta') ORDER BY 1"
"$PGBIN/initdb" -D "$DB" -U postgres -A trust -E UTF8 --locale=C >/dev/null
"$PGBIN/pg_ctl" -D "$DB" -o "-p $PORT -c listen_addresses=127.0.0.1 -k $TMP" -w -l "$TMP/pg.log" start >/dev/null
Q=(-h 127.0.0.1 -p "$PORT" -U postgres); "$LQ/psql" "${Q[@]}" -d postgres -qc 'CREATE DATABASE restored'
"$LQ/pg_restore" -l "$TMP/p.dump" > "$TMP/toc.txt"; grep -vE "EXTENSION - pg_session_jwt|COMMENT - EXTENSION pg_session_jwt" "$TMP/toc.txt" > "$TMP/toc.f"
cat > "$TMP/pre.sql" <<'SQL'
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['neon_auth','authenticated','anonymous','psu_worker','authenticator','neon_service','neondb_owner'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.user_id() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub' $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT CASE WHEN auth.user_id() ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN auth.user_id()::uuid END $$;
SQL
"$LQ/psql" "${Q[@]}" -d restored -q -v ON_ERROR_STOP=1 -f "$TMP/pre.sql"
"$LQ/pg_restore" "${Q[@]}" -d restored --no-owner --no-acl --single-transaction --exit-on-error -L "$TMP/toc.f" "$TMP/p.dump" 2>/dev/null
"$LQ/psql" "${Q[@]}" -d restored -q -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1; echo "PASS restored and 0022 applied on the copy"
"$LQ/psql" "${Q[@]}" -d restored -tA -F '|' -v ON_ERROR_STOP=1 -c "$DIGEST_SQL" > "$TMP/copy.txt"
PGURL=$(cd "$SCR" && "$PY" -c 'import neon_prod as n; print(n.load_env()["NEON_MIGRATION_DATABASE_URL"])')
PGOPTIONS="-c default_transaction_read_only=on" "$LQ/psql" "$PGURL" -tA -F '|' -v ON_ERROR_STOP=1 -c "$DIGEST_SQL" > "$TMP/live.txt"
echo "tables: copy $(wc -l < "$TMP/copy.txt"), live $(wc -l < "$TMP/live.txt")"
join -t '|' -a1 -a2 -e MISSING -o 0,1.2,2.2,1.3,2.3 "$TMP/copy.txt" "$TMP/live.txt" | awk -F'|' '{ if ($4==$5) same++; else print "DIFF " $1 " rows copy " $2 " live " $3 } END { print "identical tables: " same }'
# Which columns differ in tables that hold content or identity (column names only, never values).
for TK in public.profiles:user_id cms.homepage_slots:id; do T=${TK%%:*}; K=${TK##*:}
  COLS=$("$LQ/psql" "${Q[@]}" -d restored -tA -c "SELECT string_agg(a.attname, ' ') FROM pg_attribute a WHERE a.attrelid='$T'::regclass AND a.attnum>0 AND NOT a.attisdropped")
  for col in $COLS; do S="SELECT coalesce(md5(string_agg(md5(coalesce(\"$col\"::text,'~')), '' ORDER BY $K::text COLLATE \"C\")),'e') FROM $T"
    a=$("$LQ/psql" "${Q[@]}" -d restored -tA -c "$S"); b=$(PGOPTIONS="-c default_transaction_read_only=on" "$LQ/psql" "$PGURL" -tA -c "$S"); [ "$a" = "$b" ] || echo "COLUMN DIFF $T.$col"; done; done
PGOPTIONS="-c default_transaction_read_only=on" "$LQ/psql" "$PGURL" -tA -F ' ' -c "SELECT 'hero_text rows', count(*) FROM cms.homepage_slots WHERE hero_text IS NOT NULL" -c "SELECT 'price plans', (SELECT count(*) FROM cms.price_plans)+(SELECT count(*) FROM cms.mock_price_plans)"
