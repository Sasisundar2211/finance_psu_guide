"""Guarded AAI content correction (RC6.2; client decisions 1a + 3a, 2026-10-08). Never prints secrets.

    python serverless/scripts/reclassify_aai_mcq.py --production                       # dry run (READ ONLY): prints every row
    python serverless/scripts/reclassify_aai_mcq.py --production --apply --backup-manifest <manifest.json>

Exactly two changes, both limited to the AAI course's own subject:
  1. the 28 resources the AAI importer created (titles from import_aai_topics.plan()) STUDY_PDF -> MCQ_PDF
     ("Chapter-wise MCQ e-book"); version +1 so a stale CMS edit is refused; state, access, files unchanged;
  2. chapter "Topic 4" -> "Topic 4 — Auditing + Overheads" (Topics 1, 2, 10 stay "Topic n — Not specified").
Refuses unless: the target passes neon_prod.identify; the course, its single subject, all 30 chapters and exactly the
28 expected resources (all STUDY_PDF) are found; Topic 4 is still "Topic 4"; and (apply) the backup manifest is fresh
and restore-verified and the typed line matches. Apply runs in ONE transaction with row locks, writes one cms.audit
row per change (actor = the single owner), re-verifies that only those 29 rows changed, and only then commits.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import import_aai_topics as aai  # noqa: E402

NEW_KIND = "MCQ_PDF"
OLD_KIND = "STUDY_PDF"
TOPIC4_OLD = "Topic 4"
TOPIC4_NEW = f"Topic 4 — Auditing + Overheads"
UNCHANGED_TOPICS = [f"Topic {n} — {aai.NOT_SPECIFIED}" for n in (1, 2, 10)]
SNAPSHOT = """SELECT md5(coalesce(string_agg(x, '|' ORDER BY x), '')) FROM (
    SELECT 'a:' || id || ':' || kind || ':' || version || ':' || state || ':' || title FROM cms.assets WHERE NOT (id = ANY(%(a)s))
    UNION ALL SELECT 'c:' || id || ':' || title || ':' || coalesce(archived_at::text, '') FROM cms.chapters WHERE id <> %(c)s) t(x)"""


class Refused(Exception):
    pass


def expected_titles():
    return sorted(title for _n, _chapter, files in aai.legacy_plan() for _f, title in files)


def plan(c):
    """Read-only. Returns the exact intended changes or raises Refused."""
    courses = c.execute("SELECT id, status FROM cms.courses WHERE title = %s", (aai.COURSE["title"],)).fetchall()
    if len(courses) != 1:
        raise Refused(f"expected exactly one course {aai.COURSE['title']!r}, found {len(courses)}")
    course = courses[0][0]
    subjects = c.execute("""SELECT s.id FROM cms.course_subjects cs JOIN cms.subjects s ON s.id = cs.subject_id
                            WHERE cs.course_id = %s AND s.title = %s""", (course, aai.LEGACY_SUBJECT)).fetchall()
    if len(subjects) != 1:
        raise Refused(f"expected the course to link exactly one subject {aai.LEGACY_SUBJECT!r}, found {len(subjects)}")
    subject = subjects[0][0]
    chapters = {t: i for i, t in c.execute(
        "SELECT id, title FROM cms.chapters WHERE subject_id = %s AND archived_at IS NULL", (subject,)).fetchall()}
    if len(chapters) != 30:
        raise Refused(f"expected 30 chapters in the AAI subject, found {len(chapters)}")
    for t in UNCHANGED_TOPICS:
        if t not in chapters:
            raise Refused(f"chapter {t!r} missing")
    if TOPIC4_OLD not in chapters or TOPIC4_NEW in chapters:
        raise Refused(f"chapter {TOPIC4_OLD!r} not found or {TOPIC4_NEW!r} already exists")
    want = expected_titles()
    rows = c.execute("""SELECT a.id, a.title, a.kind, a.state, a.access_policy, a.version, ch.title
                        FROM cms.assets a JOIN cms.chapters ch ON ch.id = a.chapter_id
                        WHERE ch.subject_id = %s AND a.title = ANY(%s) ORDER BY a.title""", (subject, want)).fetchall()
    titles = sorted(r[1] for r in rows)
    if titles != want:
        raise Refused(f"expected exactly the {len(want)} importer resources, found {len(rows)} (titles differ)")
    if any(r[2] != OLD_KIND for r in rows):
        raise Refused(f"not all {len(rows)} resources are {OLD_KIND}: {sorted({r[2] for r in rows})}")
    return {"course": course, "subject": subject, "chapter": chapters[TOPIC4_OLD],
            "assets": [{"id": r[0], "title": r[1], "state": r[3], "access": r[4], "version": r[5], "chapter": r[6]} for r in rows]}


def show(p):
    print(f"course {aai.COURSE['title']!r} ({p['course']}), subject {aai.LEGACY_SUBJECT!r} ({p['subject']})")
    for a in p["assets"]:
        print(f"  asset {a['id']}  {a['title']!r}  {OLD_KIND} -> {NEW_KIND}  (state {a['state']}, access {a['access']}, "
              f"version {a['version']} -> {a['version'] + 1}; chapter {a['chapter']!r})")
    print(f"  chapter {p['chapter']}  {TOPIC4_OLD!r} -> {TOPIC4_NEW!r}")
    print(f"  unchanged: {', '.join(repr(t) for t in UNCHANGED_TOPICS)}")
    print(f"total: {len(p['assets'])} asset kind changes + 1 chapter rename; nothing else")


def snapshot(c, p):
    return c.execute(SNAPSHOT, {"a": [a["id"] for a in p["assets"]], "c": p["chapter"]}).fetchone()[0]


def apply(c, p, confirm, expected_line):
    """One transaction on a NON-autocommit connection `c`. Commits only after every check passes."""
    if confirm != expected_line:
        raise Refused("confirmation did not match; nothing applied")
    ids = [a["id"] for a in p["assets"]]
    owners = c.execute("SELECT user_id FROM cms.owners").fetchall()
    if len(owners) != 1:
        raise Refused(f"expected exactly one owner for the audit actor, found {len(owners)}")
    actor = owners[0][0]
    c.execute("SELECT id FROM cms.assets WHERE id = ANY(%s) FOR UPDATE", (ids,))
    c.execute("SELECT id FROM cms.chapters WHERE id = %s FOR UPDATE", (p["chapter"],))
    if plan(c)["assets"] != p["assets"]:
        raise Refused("the resources changed since the dry run; nothing applied")
    before_other = snapshot(c, p)
    by_kind_before = dict(c.execute("SELECT kind, count(*) FROM cms.assets GROUP BY kind").fetchall())
    n = c.execute(f"UPDATE cms.assets SET kind = %s, version = version + 1, updated_at = now() "
                  f"WHERE id = ANY(%s) AND kind = %s", (NEW_KIND, ids, OLD_KIND)).rowcount
    if n != len(ids):
        raise Refused(f"updated {n} resources, expected {len(ids)}")
    m = c.execute("UPDATE cms.chapters SET title = %s, updated_at = now() WHERE id = %s AND title = %s",
                  (TOPIC4_NEW, p["chapter"], TOPIC4_OLD)).rowcount
    if m != 1:
        raise Refused(f"renamed {m} chapters, expected 1")
    detail = {"by": "reclassify_aai_mcq.py", "approval": "RC6.2 client decisions 1a/3a 2026-10-08"}
    for a in p["assets"]:
        c.execute("SELECT app_private.cms_audit(%s, 'reclassify', 'asset', %s, %s::jsonb)",
                  (actor, a["id"], json.dumps({**detail, "from": OLD_KIND, "to": NEW_KIND, "title": a["title"]})))
    c.execute("SELECT app_private.cms_audit(%s, 'rename', 'chapter', %s, %s::jsonb)",
              (actor, p["chapter"], json.dumps({**detail, "from": TOPIC4_OLD, "to": TOPIC4_NEW})))
    by_kind_after = dict(c.execute("SELECT kind, count(*) FROM cms.assets GROUP BY kind").fetchall())
    expect = dict(by_kind_before)
    expect[OLD_KIND] = expect.get(OLD_KIND, 0) - len(ids)
    expect[NEW_KIND] = expect.get(NEW_KIND, 0) + len(ids)
    if {k: v for k, v in expect.items() if v} != by_kind_after:
        raise Refused(f"kind totals differ: expected {expect}, got {by_kind_after}")
    if snapshot(c, p) != before_other:
        raise Refused("another asset or chapter changed: STOP")
    kinds = {r[0] for r in c.execute("SELECT kind FROM cms.assets WHERE id = ANY(%s)", (ids,)).fetchall()}
    if kinds != {NEW_KIND}:
        raise Refused(f"post-check: kinds {kinds}")
    return {"assets": n, "chapters": m, "audit": n + 1, "by_kind": by_kind_after}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--production", action="store_true", required=True)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--backup-manifest")
    a = ap.parse_args(argv)
    import psycopg
    import neon_prod
    env = neon_prod.load_env()
    ep, _branch = neon_prod.identify(env)
    with neon_prod.connect(env) as ro:
        ro.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        p = plan(ro)
    show(p)
    if not a.apply:
        print("dry run: nothing written")
        return 0
    neon_prod.check_backup(a.backup_manifest, env, ep)
    line = f"APPLY AAI 28 MCQ + 1 RENAME TO {env['PRODUCTION_PROJECT_ID']}"
    confirm = input(f"Type exactly `{line}` to apply: ").strip()
    with psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], connect_timeout=30, autocommit=False) as c:
        try:
            out = apply(c, p, confirm, line)
        except Exception:
            c.rollback()
            raise
        c.commit()
    print(f"applied and committed: {out['assets']} resources -> {NEW_KIND}, {out['chapters']} chapter renamed, "
          f"{out['audit']} audit rows; assets by kind now {out['by_kind']}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Refused as e:
        sys.exit(f"REFUSED: {e}")
