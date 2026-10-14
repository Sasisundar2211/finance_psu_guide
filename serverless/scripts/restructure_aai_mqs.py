"""Guarded AAI "Model Question Sets" restructure through the EXISTING owner API (owner decisions 2026-10-14):
converts the RC4–RC6.2 layout (import_aai_topics.legacy_plan()) into the canonical one (import_aai_topics.plan()).

    python serverless/scripts/restructure_aai_mqs.py --app <cms-dev URL> --src <pdfs> --thumbnail <derivative.webp>  # dry run
    python serverless/scripts/restructure_aai_mqs.py --app https://financepsuguide.com --production --src ... --thumbnail ...
    ... add --apply to write; it then asks for the exact line APPLY_AAI_MODEL_QUESTION_STRUCTURE

Default is a DRY RUN: GET requests only. Credentials come only from PSU_OWNER_COOKIE / PSU_OWNER_NONCE in the
operator's own terminal and are never printed. Every step is idempotent (re-running after a partial apply finishes
the remaining steps and changes nothing already done). Changes, all metadata-only, all audited by the database:
  1. subject "AAI Topics 1–30" -> "Model Question Sets" (same subject id; course link untouched);
  2. archive (never delete) "Topic 1/2/10 — Not specified" (each must hold 0 resources and 0 practice questions);
  3. "Topic 4 — Auditing + Overheads" -> "Topic 4 — Auditing"; new chapter "Topic 4 — Overheads" in the same
     subject; the existing Overheads resource is MOVED into it (same resource id, same stored object, same
     state and access policy);
  4. chapters reordered numerically (Topic 4 Auditing, then Topic 4 Overheads);
  5. course thumbnail = the supplied pixel-identical WebP derivative, only if the course has NO thumbnail
     (an existing different thumbnail is reported and left alone);
  6. only with --publish (owner authorization 2026-10-14): each of the 28 resources still in draft is published
     through the CMS's own publish endpoint (POST /api/admin/resources/<id>/publish) with access "entitled" —
     the same rights attestation the owner page asks for, supplied by the operator as --license-kind and
     --rights-evidence (never defaulted here). Publishing changes visibility only: the PDFs stay in private R2
     behind the entitlement check; no public URL exists.
Refuses (exit 1, nothing written) unless: exactly one course; exactly one AAI subject linked only to that course;
no other subject titled "Model Question Sets"; the 28 importer resources exist exactly once each, all MCQ_PDF, all
access "entitled", each draft or published, and ALL 28 current stored objects match the supplied files (server
SHA-256 + size); Topics 1/2/10 are empty; the Topic 4 chapter(s) hold exactly the expected resources and no
practice questions. No PDF is uploaded, replaced or deleted; no course status, plan, price, entitlement or access
policy is changed. After --apply the state is re-read and verified, and every changed id is printed.
"""
import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import import_aai_topics as aai  # noqa: E402  (canonical + legacy AAI layout, TITLES)

PREVIEW_APP = re.compile(r"https://[a-z0-9-]+\.finance-psu-guide\.pages\.dev")
PRODUCTION_APP = "https://financepsuguide.com"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
CONFIRM = "APPLY_AAI_MODEL_QUESTION_STRUCTURE"
COURSE = "AAI Finance Course Bundle"
OLD_SUBJECT, NEW_SUBJECT = aai.LEGACY_SUBJECT, aai.SUBJECT
EMPTY = [f"Topic {n} — {aai.NOT_SPECIFIED}" for n in (1, 2, 10)]
T4_OLD = aai.LEGACY_TOPIC4
T4_A, T4_B = (c for n, c, _files in aai.plan() if n == 4)          # canonical chapter titles
RES_A, RES_B = (t for n, _c, files in aai.plan() if n == 4 for _f, t in files)   # resource titles
assert (T4_A, T4_B, RES_A, RES_B) == ("Topic 4 — Auditing", "Topic 4 — Overheads") * 2
DERIVATIVE_SHA = "d613fc16a602067b768c28c57a52997c9c175c7af4f4883d0bfed296061878e5"


class Refused(SystemExit):
    def __init__(self, why):
        super().__init__(f"REFUSED (nothing written by this step): {why}")


class Api:
    def __init__(self, app, cookie, nonce):
        self.app, self.cookie, self.nonce = app, cookie, nonce
        self.writes = False

    def call(self, method, path, body=None, files=None, raw=False):
        if method != "GET" and not self.writes:
            raise RuntimeError("write attempted while not applying")   # belt and braces for the dry run
        headers = {"User-Agent": UA, "Origin": self.app, "x-psu-session": self.nonce, "Cookie": self.cookie}
        data = None
        if files is not None:
            b = uuid.uuid4().hex
            name, blob, ctype = files
            data = (f'--{b}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n{json.dumps(body)}\r\n'.encode()
                    + f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode()
                    + blob + f"\r\n--{b}--\r\n".encode())
            headers["Content-Type"] = f"multipart/form-data; boundary={b}"
        elif body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.app + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                out = r.read()
        except urllib.error.HTTPError as e:
            raise SystemExit(f"{method} {path.split('?')[0]} -> HTTP {e.code}: {e.read().decode(errors='replace')[:300]}")
        return out if raw else (json.loads(out.decode()) if out else None)


def read_state(api, src):
    cat = api.call("GET", "/api/admin/catalog")
    courses = [c for c in cat["courses"] if c["title"] == COURSE]
    if len(courses) != 1:
        raise Refused(f"expected exactly one course {COURSE!r}, found {len(courses)}")
    course = courses[0]
    linked = [s for s in cat["subjects"] if s["id"] in (course.get("subjectIds") or [])]
    aai_subjects = [s for s in linked if s["title"] in (OLD_SUBJECT, NEW_SUBJECT)]
    if len(aai_subjects) != 1:
        raise Refused(f"expected the course to link exactly one {OLD_SUBJECT!r}/{NEW_SUBJECT!r} subject, found {len(aai_subjects)}")
    subj = aai_subjects[0]
    others_named = [s["id"] for s in cat["subjects"] if s["title"] == NEW_SUBJECT and s["id"] != subj["id"]]
    if others_named:
        raise Refused(f"another subject is already titled {NEW_SUBJECT!r}: {others_named}")
    shared = [c["title"] for c in cat["courses"] if subj["id"] in (c.get("subjectIds") or []) and c["id"] != course["id"]]
    if shared:
        raise Refused(f"the AAI subject is also linked to {shared}; a rename would change those courses too")
    chapters = [c for c in cat["chapters"] if c["subjectId"] == subj["id"]]
    ch_ids = {c["id"] for c in chapters}
    assets = [a for a in cat["assets"] if a.get("chapterId") in ch_ids]
    practice = {c["id"]: len(api.call("GET", f"/api/admin/practice?chapterId={c['id']}") or []) for c in chapters}
    # the 28 supplied files: each exactly once, current stored object byte-identical
    want = {f"Topic {n} — {t}": f for f, (n, t) in aai.TITLES.items()}
    by_title, objects, mismatches = {}, {}, []
    for title, f in want.items():
        found = [a for a in assets if a["title"] == title]
        if len(found) != 1:
            mismatches.append(f"{f}: {len(found)} resources titled {title!r}")
            continue
        a = found[0]
        blob = (src / f).read_bytes()
        cur = [v for v in (api.call("GET", f"/api/admin/resources/{a['id']}/versions") or []) if v.get("current")]
        if len(cur) != 1 or cur[0].get("sha256") != hashlib.sha256(blob).hexdigest() or int(cur[0].get("byteSize") or -1) != len(blob):
            mismatches.append(f"{f}: stored object differs from the supplied file")
            continue
        by_title[title], objects[a["id"]] = a, cur[0]["id"]
    extra = [a["title"] for a in assets if a["title"] not in want]
    return {"course": course, "subject": subj, "chapters": chapters, "assets": assets, "practice": practice,
            "by_title": by_title, "objects": objects, "mismatches": mismatches, "extra": extra}


def live(st, title):
    found = [c for c in st["chapters"] if c["title"] == title and not c.get("archivedAt")]
    if len(found) > 1:
        raise Refused(f"{len(found)} live chapters titled {title!r}")
    return found[0] if found else None


def in_chapter(st, ch):
    return sorted(a["title"] for a in st["assets"] if a.get("chapterId") == ch["id"])


def plan(st, thumb_blob):
    """[(label, method, path, body, files)] still needed; raises Refused on any unexpected state."""
    if st["mismatches"]:
        raise Refused("production bytes are not 28/28: " + "; ".join(st["mismatches"]))
    if st["extra"]:
        raise Refused(f"unexpected resources in the AAI subject: {st['extra']}")
    kinds = sorted({a["kind"] for a in st["assets"]})
    if kinds != ["MCQ_PDF"]:
        raise Refused(f"the AAI resources must all be MCQ_PDF (RC6.2), found {kinds}")
    if {a.get("accessPolicy") for a in st["assets"]} != {"entitled"}:
        raise Refused(f"the AAI resources must all be access 'entitled', found {sorted({a.get('accessPolicy') for a in st['assets']})}")
    if not {a["state"] for a in st["assets"]} <= {"draft", "published"}:
        raise Refused(f"unexpected resource states {sorted({a['state'] for a in st['assets']})}")
    steps = []
    s = st["subject"]
    if s["title"] == OLD_SUBJECT:
        steps.append((f"rename subject {s['id']} {OLD_SUBJECT!r} -> {NEW_SUBJECT!r}", "PATCH", f"/api/admin/subjects/{s['id']}",
                      {"title": NEW_SUBJECT}, None))
    for t in EMPTY:
        ch = live(st, t)
        if not ch:
            continue                      # already archived (or never existed): nothing to do
        n_res = sum(1 for a in st["assets"] if a.get("chapterId") == ch["id"])   # any state, archived included
        if n_res or st["practice"][ch["id"]]:
            raise Refused(f"{t!r} holds {n_res} resources and {st['practice'][ch['id']]} practice questions")
        steps.append((f"archive chapter {ch['id']} {t!r} (0 resources, 0 practice questions)", "POST",
                      f"/api/admin/chapters/{ch['id']}/archive", {"archived": True}, None))
    old, a_ch, b_ch = live(st, T4_OLD), live(st, T4_A), live(st, T4_B)
    if old and a_ch:
        raise Refused(f"both {T4_OLD!r} and {T4_A!r} exist")
    t4 = old or a_ch
    if not t4:
        raise Refused(f"neither {T4_OLD!r} nor {T4_A!r} exists")
    for ch in (t4, b_ch):
        if ch and st["practice"][ch["id"]]:
            raise Refused(f"chapter {ch['title']!r} has practice questions; deciding where they belong needs the owner")
    t4_res, b_res = in_chapter(st, t4), (in_chapter(st, b_ch) if b_ch else [])
    if sorted(t4_res + b_res) != [RES_A, RES_B]:
        raise Refused(f"Topic 4 chapters hold {t4_res} + {b_res}, expected exactly [{RES_A!r}, {RES_B!r}]")
    if RES_A not in t4_res:
        raise Refused(f"{RES_A!r} is not in the Topic 4 Auditing chapter")
    if old:
        steps.append((f"rename chapter {t4['id']} {T4_OLD!r} -> {T4_A!r}", "PATCH", f"/api/admin/chapters/{t4['id']}",
                      {"title": T4_A}, None))
    if not b_ch:
        steps.append((f"create chapter {T4_B!r} in subject {s['id']}", "POST", "/api/admin/chapters",
                      {"title": T4_B, "subjectId": s["id"]}, None))
    if RES_B in t4_res:
        res = st["by_title"][RES_B]
        steps.append((f"move resource {res['id']} {RES_B!r} into {T4_B!r} (same id, object, state, access)", "PATCH",
                      f"/api/admin/resources/{res['id']}", {"version": res["version"], "chapterId": "<T4_B>"}, None))
    steps.append(("reorder chapters numerically", "REORDER", None, None, None))
    c = st["course"]
    if not c.get("thumbnailId"):
        steps.append((f"set course {c['id']} thumbnail (lossless WebP, sha256 {DERIVATIVE_SHA[:12]}…, {len(thumb_blob)} bytes)",
                      "POST", f"/api/admin/courses/{c['id']}/thumbnail", {"version": c["version"]},
                      ("model-question-sets.webp", thumb_blob, "image/webp")))
    return steps


def topic_key(title):
    m = re.match(r"Topic (\d+) — (.*)$", title)
    return (int(m[1]), 0 if m[2] == "Auditing" else 1) if m else (10_000, 0)


def desired_order(st):
    lv = [c for c in st["chapters"] if not c.get("archivedAt")]
    return [c["id"] for c in sorted(lv, key=lambda c: (topic_key(c["title"]), c["title"]))], \
           [c["id"] for c in sorted(lv, key=lambda c: (c.get("sortOrder", 0)))]


def invariants(st, with_state=True):
    """Per resource: stored object, (state), access policy, kind; course status + subject link — unchanged by apply."""
    return {a["id"]: (a.get("currentObjectId"), a["state"] if with_state else None, a.get("accessPolicy"), a["kind"])
            for a in st["assets"]} | {"course": (st["course"]["status"], tuple(st["course"].get("subjectIds") or []))}


def drafts(st):
    return sorted((a for a in st["assets"] if a["state"] == "draft"), key=lambda a: topic_key(a["title"]) + (a["title"],))


def counts(steps, st, publish):
    kinds = [s[0] for s in steps]
    has = lambda word: sum(1 for k in kinds if k.startswith(word))
    reorder = 1 if (has("create chapter") or desired_order(st)[0] != desired_order(st)[1]) else 0
    return {"PDF_UPLOADS_PLANNED": 0, "IMAGE_UPLOADS_PLANNED": has("set course"),
            "DB_CREATES_PLANNED": has("create chapter") + has("set course"),
            "DB_UPDATES_PLANNED": has("rename subject") + has("rename chapter") + has("move resource") + reorder + has("set course"),
            "DB_ARCHIVES_PLANNED": has("archive chapter"),
            "RESOURCE_PUBLISH_COUNT_PLANNED": len(drafts(st)) if publish else 0}


def summary(st):
    lv = sorted((c for c in st["chapters"] if not c.get("archivedAt")), key=lambda c: c.get("sortOrder", 0))
    print(f"  course {st['course']['id']} {st['course']['title']!r} status={st['course']['status']} "
          f"thumbnail={'yes' if st['course'].get('thumbnailId') else 'no'}")
    print(f"  subject {st['subject']['id']} {st['subject']['title']!r}")
    print(f"  live chapters ({len(lv)}): " + " | ".join(c["title"] for c in lv))
    print(f"  resources: {len(st['assets'])}; byte-identical: {len(st['objects'])}/28; "
          f"states={sorted({a['state'] for a in st['assets']})}; access={sorted({a.get('accessPolicy') for a in st['assets']})}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", required=True)
    ap.add_argument("--src", required=True, type=Path)
    ap.add_argument("--thumbnail", required=True, type=Path)
    ap.add_argument("--production", action="store_true")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--publish", action="store_true", help="also publish the 28 drafts (access stays 'entitled')")
    ap.add_argument("--license-kind", choices=["owned", "written-permission", "public-domain", "compatible-license"])
    ap.add_argument("--rights-evidence", help="the owner's rights record (12–500 characters), as on the owner page")
    a = ap.parse_args()
    if a.publish and (not a.license_kind or not a.rights_evidence or not 12 <= len(a.rights_evidence.strip()) <= 500):
        sys.exit("--publish needs the owner's own --license-kind and --rights-evidence (12–500 characters)")
    app = a.app.rstrip("/")
    if a.production != (app == PRODUCTION_APP):
        sys.exit(f"UNSAFE: production needs exactly --app {PRODUCTION_APP} --production (both or neither)")
    if not a.production and not PREVIEW_APP.fullmatch(app):
        sys.exit("UNSAFE: --app must be a *.finance-psu-guide.pages.dev preview (or production with --production)")
    files = sorted(p.name for p in a.src.glob("*.pdf"))
    if files != sorted(aai.TITLES):
        sys.exit("the --src folder is not exactly the 28 supplied PDFs")
    thumb = a.thumbnail.read_bytes()
    if hashlib.sha256(thumb).hexdigest() != DERIVATIVE_SHA or len(thumb) > 2_097_152 or thumb[8:12] != b"WEBP":
        sys.exit("the --thumbnail file is not the approved lossless WebP derivative")
    cookie, nonce = os.environ.get("PSU_OWNER_COOKIE", ""), os.environ.get("PSU_OWNER_NONCE", "")
    if not cookie or not nonce:
        sys.exit("set PSU_OWNER_COOKIE and PSU_OWNER_NONCE in this terminal (never printed)")
    api = Api(app, cookie, nonce)
    print(f"target {app} ({'PRODUCTION' if a.production else 'preview'}) — {'APPLY' if a.apply else 'DRY RUN (GET only)'}")
    st = read_state(api, a.src)
    print("BEFORE:")
    summary(st)
    steps = plan(st, thumb)
    want, have = desired_order(st)
    real = [s for s in steps if s[1] != "REORDER"]
    print("PLAN:" if real else "PLAN: structure already canonical")
    for label, *_ in real:
        print("  -", label)
    print("  - reorder chapters numerically" + ("" if want != have or real else " (already in order: skipped)"))
    if a.publish:
        for x in drafts(st):
            print(f"  - publish resource {x['id']} {x['title']!r} (access stays 'entitled'; file stays private)")
    planned = counts(real, st, a.publish)
    for k, v in planned.items():
        print(f"{k}={v}")
    if not a.apply:
        print("dry run: nothing written")
        return
    if input(f"type {CONFIRM} to apply to {app}: ").strip() != CONFIRM:
        sys.exit("confirmation did not match; nothing written")
    before = invariants(st, with_state=not a.publish)
    api.writes = True
    changed, t4b = [], None
    for label, method, path, body, files in real:
        if body and body.get("chapterId") == "<T4_B>":
            body = {**body, "chapterId": t4b or live(read_state(api, a.src), T4_B)["id"]}
        out = api.call(method, path, body, files)
        if method == "POST" and path == "/api/admin/chapters":
            t4b = out["id"]
        changed.append(f"{label} -> ok{(' id ' + out['id']) if isinstance(out, dict) and out.get('id') and 'create' in label else ''}")
        print("  done:", changed[-1])
    st = read_state(api, a.src)
    want, have = desired_order(st)
    if want != have:
        api.call("POST", "/api/admin/reorder", {"kind": "chapters", "parentId": st["subject"]["id"], "ids": want})
        changed.append(f"reorder {len(want)} chapters in subject {st['subject']['id']}")
        print("  done:", changed[-1])
    if a.publish:
        st = read_state(api, a.src)          # current versions (the move bumped one)
        for x in drafts(st):
            api.call("POST", f"/api/admin/resources/{x['id']}/publish", {
                "version": x["version"], "accessPolicy": "entitled", "attest": True, "editorialApproved": True,
                "licenseKind": a.license_kind, "evidence": a.rights_evidence.strip()})
            changed.append(f"publish resource {x['id']} {x['title']!r} (entitled)")
            print("  done:", changed[-1])
    st = read_state(api, a.src)              # verify the end state from scratch
    leftover = [s for s in plan(st, thumb) if s[1] != "REORDER"]
    want, have = desired_order(st)
    after = invariants(st, with_state=not a.publish)
    drift = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))
    unpublished = [x["title"] for x in drafts(st)] if a.publish else []
    if leftover or want != have or len(st["objects"]) != 28 or drift or unpublished:
        sys.exit(f"VERIFY FAILED after apply: leftover={[s[0] for s in leftover]} order_ok={want == have} "
                 f"bytes={len(st['objects'])}/28 changed_object_state_or_access={drift} still_draft={unpublished}")
    print("AFTER:")
    summary(st)
    print(f"CHANGED ({len(changed)}):")
    for c in changed:
        print("  ", c)


if __name__ == "__main__":
    main()
