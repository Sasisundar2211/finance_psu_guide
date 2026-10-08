"""Read-only check of the AAI import on Neon `phase9-development` (client UI directive 2026-10-04).

    python serverless/scripts/verify_aai_dev.py --src "<folder with the supplied AAI_Topic_*.pdf files>"

Branch guard, then one READ ONLY session. Exactly one course "AAI Finance Course Bundle" and one subject
"AAI Topics 1–30", linked once; the subject has exactly the 30 chapters of import_aai_topics.plan() (Topics 1, 2,
10 = "Not specified", Topic 4 = "Topic 4"), no other chapter; exactly 28 resources under them — one per supplied
file, STUDY_PDF (MCQ_PDF from RC6.2), access "entitled", nothing published, none archived — and each resource's current object has the
SHA-256 and byte size of its supplied source file. Nothing extra anywhere in that subject. Exit 1 on any failure.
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
        chapters = q("SELECT id, title, archived_at IS NULL FROM cms.chapters WHERE subject_id = %s", (subject,))
        titles = sorted(t for _, t, _ in chapters)
        check(titles == sorted(t for _, t, _ in plan), "exactly the 30 planned chapters, no other", f"{len(chapters)} chapters")
        check(all(live for *_, live in chapters), "no chapter archived")
        for n in (1, 2, 10):
            check(f"Topic {n} — {aai.NOT_SPECIFIED}" in titles, f"Topic {n} = Not specified")
        by_title = {t: i for i, t, _ in chapters}
        rows = q("""SELECT a.title, a.kind, a.access_policy, a.state, a.archived_at IS NULL, a.chapter_id, o.sha256, o.byte_size
                    FROM cms.assets a LEFT JOIN cms.asset_objects o ON o.id = a.current_object_id
                    WHERE a.chapter_id = ANY(%s)""", ([i for i, _, _ in chapters],))
        check(len(rows) == 28, "exactly 28 resources in the AAI chapters", str(len(rows)))
        check(sorted(r[0] for r in rows) == sorted(expected_files), "resource titles = the 28 supplied files' titles, nothing extra")
        topic4 = by_title.get("Topic 4")
        check(sorted(r[0] for r in rows if r[5] == topic4) == ["Topic 4 — Auditing", "Topic 4 — Overheads"],
              "Topic 4 holds both Auditing and Overheads")
        for n in (1, 2, 10):
            cid = by_title.get(f"Topic {n} — {aai.NOT_SPECIFIED}")
            check(not [r for r in rows if r[5] == cid], f"Topic {n} has no resource")
        check(all(r[1] in ("STUDY_PDF", "MCQ_PDF") and r[2] == "entitled" for r in rows), "all STUDY_PDF (pre-RC6.2) or MCQ_PDF with access 'entitled'")
        check(all(r[3] != "published" for r in rows), "nothing published", str(sorted({r[3] for r in rows})))
        check(all(r[4] for r in rows), "no resource archived")
        bad = []
        for title, _, _, _, _, chapter_id, sha, size in rows:
            n, f = expected_files.get(title, (None, None))
            if f is None:
                continue
            data = (a.src / f).read_bytes()
            if sha != hashlib.sha256(data).hexdigest() or size != len(data):
                bad.append(title)
            chapter_title = next((t for i, t, _ in chapters if i == chapter_id), "")
            if not (chapter_title == f"Topic {n}" or chapter_title.startswith(f"Topic {n} — ")):
                bad.append(f"{title} in {chapter_title!r}")
        check(not bad, "every resource is byte-identical (SHA-256 + size) to its supplied file, in its own topic", str(bad[:5]))
        print(f"course status: {courses[0][1]}")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
