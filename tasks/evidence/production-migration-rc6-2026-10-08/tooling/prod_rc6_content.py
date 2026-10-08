"""READ-ONLY production content check after the RC6 deploy (no secrets printed).

    python prod_rc6_content.py <before-counts file: schema.table=n per line>

Prints the AAI course status, chapter count, assets by kind/state, question/mock/blog/announcement counts and a
per-table row-count comparison with the pre-migration snapshot. Last line: `ASSET <id>` of one draft asset (used by
the public smoke to prove its PDF route refuses anonymous access).
"""
import sys
from pathlib import Path

sys.path.insert(0, r"D:/financepsuguide-rc2/serverless/scripts")
import neon_prod  # noqa: E402

COUNTS = """SELECT n.nspname||'.'||c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' ORDER BY 1"""

before = dict(l.strip().rsplit("=", 1) for l in Path(sys.argv[1]).read_text().splitlines() if l.strip())
with neon_prod.connect(neon_prod.load_env()) as c:
    c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
    print("read only:", c.execute("SELECT current_setting('transaction_read_only')").fetchone()[0])
    for title, status in c.execute("SELECT title, status FROM cms.courses ORDER BY created_at").fetchall():
        print(f"course: {title!r} status={status}")
    print("chapters:", c.execute("SELECT count(*) FROM cms.chapters").fetchone()[0])
    for kind, state, n in c.execute("SELECT kind, state, count(*) FROM cms.assets GROUP BY 1, 2 ORDER BY 1, 2").fetchall():
        print(f"assets: kind={kind} state={state} n={n}")
    print("PAPER_PDF assets:", c.execute("SELECT count(*) FROM cms.assets WHERE kind = 'PAPER_PDF'").fetchone()[0])
    for t in ("cms.practice_questions", "cms.mock_tests", "cms.mock_questions", "cms.blog_posts", "cms.announcements",
              "cms.orders", "cms.payments", "cms.entitlements"):
        if c.execute("SELECT to_regclass(%s)", (t,)).fetchone()[0]:
            s, r = t.split(".")
            print(f"{t}: {c.execute(f'SELECT count(*) FROM {s}.{r}').fetchone()[0]}")
    after = {}
    for (t,) in c.execute(COUNTS).fetchall():
        s, r = t.split(".", 1)
        after[t] = str(c.execute(f'SELECT count(*) FROM "{s}"."{r}"').fetchone()[0])
    asset = c.execute("SELECT id FROM cms.assets WHERE state <> 'published' ORDER BY created_at LIMIT 1").fetchone()
for t in sorted(set(before) | set(after)):
    if before.get(t) != after.get(t):
        print(f"count changed: {t} {before.get(t)} -> {after.get(t)}")
print(f"tables compared: {len(set(before) | set(after))}")
print(f"ASSET {asset[0] if asset else ''}")
