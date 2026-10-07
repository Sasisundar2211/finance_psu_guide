"""READ-ONLY verification of the production AAI import (Neon READ ONLY session + R2 GETs; nothing is written).

Database: exact counts, kinds, draft state, topic mapping, no PAPER_PDF / questions, no duplicates; every asset's current
object row (sha256, size, storage key under prod/). R2: downloads all 28 objects from finance-psu-content (wrangler
`r2 object get --remote`, into a temp dir that is deleted) and compares SHA-256 + size with the client ZIP.
"""
import hashlib
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, r"D:/financepsuguide-rc2/serverless/scripts")
import import_aai_topics as aai  # noqa: E402  (the RC4 mapping: file -> (topic, title))
import neon_prod  # noqa: E402

ZIP = r"E:/Downloads/AAI_Topics_1_30_Beautiful_Clean_With_WhatsApp - Copy.zip"
WRANGLER_CWD = r"D:/financepsuguide-rc2/serverless"
results = []


def check(cond, label):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + label)


def main():
    ref = {}
    with zipfile.ZipFile(ZIP) as z:
        for i in z.infolist():
            if not i.is_dir():
                b = z.read(i)
                ref[Path(i.filename).name] = (hashlib.sha256(b).hexdigest(), len(b))
    want = {f"Topic {n} — {t}": (n, f) for f, (n, t) in aai.TITLES.items()}

    env = neon_prod.load_env()
    neon_prod.identify(env)
    with neon_prod.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        one = lambda q: c.execute(q).fetchone()[0]
        check(one("SELECT count(*) FROM cms.courses") == 1, "courses = 1")
        check(one("SELECT count(*) FROM cms.subjects") == 1, "subjects = 1")
        check(one("SELECT count(*) FROM cms.course_subjects") == 1, "subject linked to course (1 link)")
        check(one("SELECT count(*) FROM cms.chapters") == 30, "chapters = 30")
        check(one("SELECT count(*) FROM cms.assets") == 28, "assets = 28")
        check(one("SELECT count(*) FROM cms.asset_objects") == 28, "stored files (asset_objects) = 28")
        check(one("SELECT count(*) FROM cms.assets WHERE kind = 'PAPER_PDF'") == 0, "PAPER_PDF = 0")
        check(one("SELECT (SELECT count(*) FROM cms.practice_questions) + (SELECT count(*) FROM cms.mock_questions)") == 0,
              "questions created = 0 (practice + mock)")
        check(one("SELECT count(*) FROM cms.assets WHERE kind <> 'STUDY_PDF'") == 0, "every asset kind = STUDY_PDF")
        check(one("SELECT count(*) FROM cms.assets WHERE state <> 'draft'") == 0, "every asset state = draft (unpublished)")
        check(one("SELECT count(*) FROM cms.courses WHERE status <> 'draft'") == 0, "course status = draft")
        check(one("SELECT count(*) FROM (SELECT title, chapter_id FROM cms.assets GROUP BY 1, 2 HAVING count(*) > 1) d") == 0
              and one("SELECT count(*) FROM (SELECT title FROM cms.chapters GROUP BY 1 HAVING count(*) > 1) d") == 0,
              "no duplicate chapters or resources")
        chapters = dict(c.execute("SELECT title, id FROM cms.chapters").fetchall())
        check(sorted(chapters) == sorted(t for _, t, _ in aai.plan()), "chapter titles = the RC4 plan (Topic 1..30)")
        empty = sorted(t for t in chapters if not one(f"SELECT count(*) FROM cms.assets WHERE chapter_id = '{chapters[t]}'"))
        check(empty == ["Topic 1 — Not specified", "Topic 10 — Not specified", "Topic 2 — Not specified"],
              f"Topics 1, 2, 10 have no resource ({empty})")
        t4 = sorted(r[0] for r in c.execute("SELECT title FROM cms.assets WHERE chapter_id = %s", (chapters["Topic 4"],)).fetchall())
        check(t4 == ["Topic 4 — Auditing", "Topic 4 — Overheads"], f"Topic 4 = {t4}")
        singles = {t: [x for _, x in fs] for n, t, fs in aai.plan() if len(fs) == 1}
        got = {t: sorted(r[0] for r in c.execute("SELECT title FROM cms.assets WHERE chapter_id = %s", (chapters[t],)).fetchall())
               for t in singles}
        check(len(singles) == 26 and all(got[t] == singles[t] for t in singles),
              f"every other supplied topic has exactly its one PDF ({sum(len(v) == 1 for v in got.values())}/26: Topics 3, 5-9, 11-30)")
        rows = c.execute("""SELECT a.title, o.storage_key, o.sha256, o.byte_size, a.storage_key = o.storage_key
                            FROM cms.assets a JOIN cms.asset_objects o ON o.id = a.current_object_id ORDER BY a.title""").fetchall()
    check(len(rows) == 28 and all(r[4] for r in rows), "every asset points at its current stored object")
    check(all(r[1].startswith("prod/assets/") and r[1].endswith(".pdf") for r in rows), "every storage key is under prod/assets/")
    db_ok = all(r[0] in want and (r[2], r[3]) == ref[want[r[0]][1]] for r in rows)
    check(db_ok, "database SHA-256 + size of all 28 = the client ZIP")

    tmp = Path(tempfile.mkdtemp(prefix="aai-r2-"))
    try:
        r2_ok = 0
        for title, key, _, _, _ in rows:
            out = tmp / "obj.pdf"
            r = subprocess.run(["npx.cmd", "wrangler", "r2", "object", "get", f"finance-psu-content/{key}", "--remote",
                                "--file", str(out)], cwd=WRANGLER_CWD, capture_output=True, text=True)
            b = out.read_bytes() if r.returncode == 0 and out.exists() else b""
            if (hashlib.sha256(b).hexdigest(), len(b)) == ref[want[title][1]]:
                r2_ok += 1
            else:
                print(f"   mismatch or missing in R2: {title!r} ({key})")
            out.unlink(missing_ok=True)
        check(r2_ok == 28, f"R2: all objects present and byte-identical to the ZIP ({r2_ok}/28 downloaded + hashed)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("AAI PRODUCTION VERIFICATION:", "PASS" if all(results) else "FAIL", f"({sum(results)}/{len(results)})")


if __name__ == "__main__":
    main()
