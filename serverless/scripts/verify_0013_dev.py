"""Post-apply check of migration 0013 on Neon `phase9-development` — READ-ONLY.

    python serverless/scripts/verify_0013_dev.py --snapshot <file>   # before the apply: cms.* row counts + digests
    python serverless/scripts/verify_0013_dev.py --compare <file>    # after the apply: full check + same data

Branch guard first, then one read-only session: 0013 is in the ledger with the file's digest; the one
replaced function app_private.mock_test_detail(uuid) keeps its signature, jsonb result, SECURITY
DEFINER, STABLE, pinned search_path and EXECUTE grants (authenticated only, through the public wrapper),
and carries the 0013 body ('accessSource', 'accessExpiresAt'); no orphan overloads; the entitlement
tables stay closed to the browser roles; every cms.* table has the same row count and content digest
as the snapshot (0013 changes no data). Exit 1 on any failure.
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402

SIG = "app_private.mock_test_detail(uuid)"
# Same per-table digest as rehearse_restore.sh, limited to cms.* (auth sessions and the ledger move on their own).
DIGEST_SQL = """SELECT n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text,
  (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text))), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname = 'cms'
ORDER BY 1"""
failures = 0


def check(ok, label, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {label}{f' ({detail})' if detail and not ok else ''}")
    failures += 0 if ok else 1


def digests(c):
    return "\n".join("|".join(r) for r in c.execute(DIGEST_SQL).fetchall()) + "\n"


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--snapshot", type=Path)
    g.add_argument("--compare", type=Path)
    a = ap.parse_args()
    env = neon_dev.load_env()
    _, branch = neon_dev.verify_branch(env)
    print(f"guard OK: {branch['name']} ({branch['id']})")
    with neon_dev.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        if a.snapshot:
            text = digests(c)
            a.snapshot.write_text(text, encoding="utf-8")
            print(f"snapshot: {text.count(chr(10))} cms tables → {a.snapshot}")
            return 0
        ledger = neon_dev.applied_migrations(c)
        check(ledger.get("0013_mock_access_metadata.sql") == neon_dev.migration_digest(
            neon_dev.MIGRATIONS / "0013_mock_access_metadata.sql"), "0013 in the ledger with the file's digest")
        check("0012" not in " ".join(ledger), "0012 not used (reserved for D32)")
        rows = c.execute("""
            SELECT p.oid::regprocedure::text, pg_get_function_result(p.oid), p.prosecdef, p.provolatile::text, p.proconfig,
                   has_function_privilege('public', p.oid, 'EXECUTE'), has_function_privilege('anonymous', p.oid, 'EXECUTE'),
                   has_function_privilege('authenticated', p.oid, 'EXECUTE'), has_function_privilege('psu_worker', p.oid, 'EXECUTE'),
                   pg_get_functiondef(p.oid)
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname IN ('app_private', 'public') AND p.proname = 'mock_test_detail'
            ORDER BY 1""").fetchall()
        found = {r[0]: r for r in rows}
        check(set(found) == {SIG, "mock_test_detail(uuid)"}, "exactly the function and its public wrapper, no orphan overloads",
              str(sorted(found)))
        r = found.get(SIG)
        if r:
            check((r[1], r[2], r[3]) == ("jsonb", True, "s"), f"{SIG}: returns jsonb, SECURITY DEFINER, STABLE", str(r[1:4]))
            check(r[4] == ["search_path=pg_catalog, pg_temp"], f"{SIG}: pinned search_path", str(r[4]))
            check(tuple(r[5:9]) == (False, False, True, False), f"{SIG}: EXECUTE authenticated only", str(r[5:9]))
            missing = [m for m in ("'accessSource'", "'accessExpiresAt'", "revoked_at IS NULL") if m not in r[9]]
            check(not missing, f"{SIG}: 0013 body", f"missing {missing}")
        for t in ("cms.mock_entitlements", "cms.entitlements"):
            bad = c.execute("SELECT has_table_privilege('anonymous', %s, 'SELECT') OR has_table_privilege('authenticated', %s, 'SELECT')",
                            (t, t)).fetchone()[0]
            check(not bad, f"{t}: no SELECT for the browser roles")
        before = a.compare.read_text(encoding="utf-8")
        after = digests(c)
        check(after == before, f"cms.* row counts and content digests unchanged ({before.count(chr(10))} tables)",
              "data differs from the snapshot")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
