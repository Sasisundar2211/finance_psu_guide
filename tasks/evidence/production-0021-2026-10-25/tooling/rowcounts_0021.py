"""READ-ONLY post-APPLY data integrity check for migration 0021 (D48).

    python rowcounts_0021.py <backup log 01-backup-restore-rehearsal.txt>

Reads the per-table row counts the pre-APPLY backup recorded ("source rows per table:") and compares them with the
production row counts now, in one server-enforced READ ONLY transaction. 0021 adds one table (cms.homepage_slots,
5 seeded rows) and otherwise only the ledger (+1) may differ. Tables written by normal site use (sign-in sessions, throttles, superseded
nonces, audit) are reported separately as activity, never hidden. Prints table names and counts only.
"""
import re
import sys

sys.path.insert(0, r"D:/financepsuguide-0021-release/serverless/scripts")
import neon_prod  # noqa: E402

ACTIVITY = {"neon_auth.session", "neon_auth.verification", "app_private.auth_throttle", "app_private.auth_throttle_shard",
            "app_private.auth_email_budget", "app_private.superseded_nonces", "app_private.auth_device_epoch", "cms.audit"}
COUNT_SQL = """SELECT n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'"""

line = next(l for l in open(sys.argv[1], encoding="utf-8") if "source rows per table:" in l)
before = {k: int(v) for k, v in re.findall(r"(\S+)=(\d+)", line.split(":", 1)[1])}
env = neon_prod.load_env()
neon_prod.identify(env)
with neon_prod.connect(env) as c:
    c.autocommit = False
    c.execute("SET TRANSACTION READ ONLY")
    now = dict(c.execute(COUNT_SQL).fetchall())
    c.rollback()

print(f"tables: before {len(before)}, now {len(now)}; added {sorted(set(now) - set(before)) or 'none'} (rows {[now[t] for t in sorted(set(now) - set(before))]}); "
      f"removed {sorted(set(before) - set(now)) or 'none'}")
changed = {t: (before[t], now[t]) for t in sorted(set(before) & set(now)) if before[t] != now[t]}
ledger = changed.pop("psu_meta.applied_migrations", None)
activity = {t: d for t, d in changed.items() if t in ACTIVITY}
other = {t: d for t, d in changed.items() if t not in ACTIVITY}
print(f"ledger psu_meta.applied_migrations: {ledger or 'unchanged'}")
print(f"activity tables changed (normal site use): {activity or 'none'}")
print(f"content/payment/account tables changed: {other or 'none'}")
ok = set(now) - set(before) == {"cms.homepage_slots"} and now["cms.homepage_slots"] == 5 and not set(before) - set(now) and ledger == (before["psu_meta.applied_migrations"], before["psu_meta.applied_migrations"] + 1) and not other
print("ROW COUNT CHECK PASS" if ok else "ROW COUNT CHECK FAIL")
sys.exit(0 if ok else 1)
