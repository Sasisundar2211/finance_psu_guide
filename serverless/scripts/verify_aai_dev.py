"""Read-only check of the AAI import on Neon `phase9-development` (client UI directive 2026-10-04).

    python serverless/scripts/verify_aai_dev.py --src "<folder with the supplied AAI_Topic_*.pdf files>"

Branch guard, then one READ ONLY session. Checks the CANONICAL layout (owner decisions 2026-10-14, after
restructure_aai_mqs.py): exactly one course "AAI Finance Course Bundle" and one subject "Model Question Sets", linked
to that course only; its live chapters are exactly import_aai_topics.plan() (28, one per supplied file; Topics 1, 2,
10 absent; "Topic 4 — Auditing" and "Topic 4 — Overheads"); archived chapters may only be the legacy placeholders
and hold nothing; exactly 28 resources — one per supplied file, each in its own planned chapter, MCQ_PDF, access
"entitled", not published, none archived — and each current object has the SHA-256 and byte size of its supplied
file. Nothing extra anywhere in that subject. Exit 1 on any failure.
"""
import argparse
import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import import_aai_topics as aai  # noqa: E402
import neon_dev  # noqa: E402

failures = 0


def check(ok, label, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {label}{f' ({detail})' if detail and not ok else ''}")
    failures += 0 if ok else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, type=Path)
    a = ap.parse_args()
    env = neon_dev.load_env()
    _, branch = neon_dev.verify_branch(env)
    print(f"guard OK: {branch['name']} ({branch['id']})")
    plan = aai.plan()
    expected_files = {title: (n, f) for n, _, files in plan for f, title in files}
    with neon_dev.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        q = lambda s, p=(): c.execute(s, p).fetchall()
        courses = q("SELECT id, status FROM cms.courses WHERE title = %s", (aai.COURSE["title"],))
        subjects = q("SELECT id FROM cms.subjects WHERE title = %s", (aai.SUBJECT,))
        check(len(courses) == 1, "exactly one AAI course", str(len(courses)))
        check(len(subjects) == 1, "exactly one AAI subject", str(len(subjects)))
        if len(courses) != 1 or len(subjects) != 1:
            print("RESULT: FAIL"); return 1
        course, subject = courses[0][0], subjects[0][0]
        links = q("SELECT course_id FROM cms.course_subjects WHERE subject_id = %s", (subject,))
        check([r[0] for r in links] == [course], "subject linked to the AAI course exactly once (and to nothing else)", str(links))
        chapters = q("SELECT id, title, archived_at IS NULL FROM cms.chapters WHERE subject_id = %s "
                     "ORDER BY sort_order, created_at", (subject,))
        live_titles = [t for _, t, live in chapters if live]
        check(live_titles == [t for _, t, _ in plan], "live chapters = the 28 planned chapters, in order, no other",
              f"{len(live_titles)} live")
        archived = [(i, t) for i, t, live in chapters if not live]
        check(all(t in aai.legacy_chapters() for _, t in archived), "archived chapters are only legacy placeholders",
              str([t for _, t in archived]))
        by_title = {t: i for i, t, live in chapters if live}
        rows = q("""SELECT a.title, a.kind, a.access_policy, a.state, a.archived_at IS NULL, a.chapter_id, o.sha256, o.byte_size
                    FROM cms.assets a LEFT JOIN cms.asset_objects o ON o.id = a.current_object_id
                    WHERE a.chapter_id = ANY(%s)""", ([i for i, _, _ in chapters],))
        check(len(rows) == 28, "exactly 28 resources in the AAI chapters", str(len(rows)))
        check(sorted(r[0] for r in rows) == sorted(expected_files), "resource titles = the 28 supplied files' titles, nothing extra")
        archived_ids = {i for i, _ in archived}
        check(not [r for r in rows if r[5] in archived_ids], "no resource under an archived chapter")
        planned_chapter = {title: chapter for _, chapter, files in plan for _f, title in files}
        check(all(by_title.get(planned_chapter.get(r[0])) == r[5] for r in rows), "every resource is in its own planned chapter")
        check(all(r[1] == "MCQ_PDF" and r[2] == "entitled" for r in rows), "all MCQ_PDF with access 'entitled'")
        check(all(r[3] != "published" for r in rows), "nothing published", str(sorted({r[3] for r in rows})))
        check(all(r[4] for r in rows), "no resource archived")
        bad = []
        for title, _, _, _, _, _, sha, size in rows:
            _n, f = expected_files.get(title, (None, None))
            if f is None:
                continue
            data = (a.src / f).read_bytes()
            if sha != hashlib.sha256(data).hexdigest() or size != len(data):
                bad.append(title)
        check(not bad, "every resource is byte-identical (SHA-256 + size) to its supplied file", str(bad[:5]))
        print(f"course status: {courses[0][1]}")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
