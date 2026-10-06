"""Import the client-supplied AAI topic PDFs as an owner-CMS course (client UI directive 2026-10-04).

    PSU_OWNER_COOKIE=... PSU_OWNER_NONCE=... python serverless/scripts/import_aai_topics.py \
        --app https://cms-dev.finance-psu-guide.pages.dev --src "<folder with the AAI_Topic_*.pdf files>" [--dry-run]

Builds, through the EXISTING owner API only (no SQL, no new access path):
  course  "AAI Finance Course Bundle" (exam-specific, exam "AAI"), thumbnail = the supplied
          "AAI Finance Course Bundle Poster_Thumbnail.png" (--thumbnail), status left as it is;
  subject "AAI Topics 1–30" linked to that course, so entitled access is inherited from the course
          entitlement (course_subjects → chapters → resources; never per-document or per-student grants);
  chapters "Topic 1" … "Topic 30" in order; the client supplied no file for Topics 1, 2 and 10, so those
          chapters are titled "Topic N — Not specified" and get no resource;
  one STUDY_PDF resource per supplied file (Topic 4 has two), access "entitled", titled from the file
          name only (TITLES below; nothing invented). Uploads are drafts: the CMS never publishes on upload.
Idempotent by title: re-running creates nothing twice. --dry-run prints the plan and writes nothing.
Publishing needs the owner's own rights attestation and is NOT done here.
Credentials come only from the environment (the owner's signed-in session); nothing is printed or stored.
"""
import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

PREVIEW_APP = re.compile(r"https://[a-z0-9-]+\.finance-psu-guide\.pages\.dev|http://127\.0\.0\.1:\d+")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
COURSE = {"title": "AAI Finance Course Bundle", "offeringKind": "exam-specific", "examTag": "AAI"}
SUBJECT = "AAI Topics 1–30"
NOT_SPECIFIED = "Not specified"
# Supplied file → (topic, resource title). Titles are the cleaned file names (client directive list).
TITLES = {
    "AAI_Topic_3 Income tax_100_Best_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (3, "Income Tax"),
    "AAI_Topic_4_Auditing_100_MCQ.pdf": (4, "Auditing"),
    "AAI_Topic_4_Overheads_100_Best_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (4, "Overheads"),
    "AAI_Topic_5_Companies_Act_Auditor_100_Best_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (5, "Companies Act — Auditor"),
    "AAI_Topic_6_Cost_Accounting_Overheads_100_Best_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (6, "Cost Accounting — Overheads"),
    "AAI_Topic_7_Standard_Costing_Variance_100_Best_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (7, "Standard Costing / Variance"),
    "AAI_Topic_8_Marginal_Costing_100_Best_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (8, "Marginal Costing"),
    "AAI_Topic_9_BRS_100_Best_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (9, "BRS"),
    "AAI_Topic_11_Branch_Accounting_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (11, "Branch Accounting"),
    "AAI_Topic_12_Sectional_Balancing_Self_Balancing_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf":
        (12, "Sectional Balancing / Self Balancing"),
    "AAI_Topic_13_Accounting_Principles_Concepts_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf":
        (13, "Accounting Principles / Concepts"),
    "AAI_Topic_14_Capital_vs_Revenue_Expenditure_100_MCQs.pdf": (14, "Capital vs Revenue Expenditure"),
    "AAI_Topic_15_Final_Accounts_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (15, "Final Accounts"),
    "AAI_Topic_16_Non_Profit_Organisation_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (16, "Non-Profit Organisation"),
    "AAI_Topic_17_Bills_of_Exchange_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (17, "Bills of Exchange"),
    "AAI_Topic_18_Financial_Ratios_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (18, "Financial Ratios"),
    "AAI_Topic_19_Cash_Flow_Fund_Flow_100_Different_MCQs(2)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (19, "Cash Flow / Fund Flow"),
    "AAI_Topic_20_Financial_Management_100_Different_MCQs.pdf": (20, "Financial Management"),
    "AAI_Topic_21_Material_Cost_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (21, "Material Cost"),
    "AAI_Topic_22_Labour_Cost_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (22, "Labour Cost"),
    "AAI_Topic_23_Cost_Accounting_Standards_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (23, "Cost Accounting Standards"),
    "AAI_Topic_24_Companies_Act_Share_Capital_Prospectus_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf":
        (24, "Companies Act — Share Capital / Prospectus"),
    "AAI_Topic_25_Sale_of_Goods_Act_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (25, "Sale of Goods Act"),
    "AAI_Topic_26_Payment_of_Bonus_Act_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (26, "Payment of Bonus Act"),
    "AAI_Topic_27_Payment_of_Wages_Act_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (27, "Payment of Wages Act"),
    "AAI_Topic_28_Information_Technology_Act_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf":
        (28, "Information Technology Act"),
    "AAI_Topic_29_Computer_MS_Office_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf": (29, "Computer / MS Office"),
    "AAI_Topic_30_Deferred_Revenue_Expenditure_100_Different_MCQs(1)_BEAUTIFUL_COLOURFUL_WITH_WHATSAPP.pdf":
        (30, "Deferred Revenue Expenditure"),
}


def plan():
    """[(topic, chapter title, [(file, resource title)])] for topics 1..30."""
    by_topic = {}
    for f, (n, t) in TITLES.items():
        by_topic.setdefault(n, []).append((f, f"Topic {n} — {t}"))
    out = []
    for n in range(1, 31):
        files = sorted(by_topic.get(n, []), key=lambda x: x[1])
        if not files:
            chapter = f"Topic {n} — {NOT_SPECIFIED}"
        elif len(files) == 1:
            chapter = files[0][1]
        else:
            chapter = f"Topic {n}"
        out.append((n, chapter, files))
    return out


class Api:
    def __init__(self, app, cookie, nonce, dry):
        self.app, self.cookie, self.nonce, self.dry = app, cookie, nonce, dry

    def call(self, method, path, body=None, files=None):
        headers = {"User-Agent": UA, "Origin": self.app, "x-psu-session": self.nonce, "Cookie": self.cookie}
        data = None
        if files is not None:
            boundary = uuid.uuid4().hex
            parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n{json.dumps(body)}\r\n'.encode()]
            name, blob, ctype = files
            parts.append((f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
                          f"Content-Type: {ctype}\r\n\r\n").encode() + blob + b"\r\n")
            parts.append(f"--{boundary}--\r\n".encode())
            data = b"".join(parts)
            headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
        elif body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.app + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                text = r.read().decode()
        except urllib.error.HTTPError as e:
            sys.exit(f"{method} {path} → HTTP {e.code}: {e.read().decode()[:300]}")
        return json.loads(text) if text else None

    def write(self, label, method, path, body=None, files=None):
        print(("would " if self.dry else "") + label, flush=True)
        return None if self.dry else self.call(method, path, body, files)


def one(items, match, what):
    """The single existing item that matches (reuse it), None (create it), or stop: two matches = ambiguous."""
    found = [x for x in items if match(x)]
    if len(found) > 1:
        sys.exit(f"{len(found)} existing {what}s match; refusing to guess which to reuse (resolve in the owner CMS)")
    return found[0] if found else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", required=True)
    ap.add_argument("--src", required=True, type=Path)
    ap.add_argument("--thumbnail", type=Path)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    app = a.app.rstrip("/")
    if not PREVIEW_APP.fullmatch(app):
        sys.exit("UNSAFE: --app must be a *.finance-psu-guide.pages.dev preview or a local http://127.0.0.1:<port> mock")
    found = sorted(p.name for p in a.src.glob("*.pdf"))
    unknown = [f for f in found if f not in TITLES]
    missing = [f for f in TITLES if f not in found]
    if unknown or missing:
        sys.exit(f"source folder does not match the supplied set: unknown={unknown} missing={missing}")
    cookie, nonce = os.environ.get("PSU_OWNER_COOKIE", ""), os.environ.get("PSU_OWNER_NONCE", "")
    if not a.dry_run and (not cookie or not nonce):
        sys.exit("set PSU_OWNER_COOKIE and PSU_OWNER_NONCE (the owner's signed-in session) for a real run")
    api = Api(app, cookie, nonce, a.dry_run)
    cat = api.call("GET", "/api/admin/catalog") if cookie else {"courses": [], "subjects": [], "chapters": [], "assets": []}

    course = one(cat["courses"], lambda c: c["title"] == COURSE["title"], "course")
    if not course:
        course = api.write(f"create course {COURSE['title']!r}", "POST", "/api/admin/courses", COURSE) or {"id": "<new>", "subjectIds": []}
    subject = one(cat["subjects"], lambda s: s["title"] == SUBJECT, "subject")
    if not subject:
        subject = api.write(f"create subject {SUBJECT!r}", "POST", "/api/admin/subjects", {"title": SUBJECT}) or {"id": "<new>"}
    if subject["id"] not in (course.get("subjectIds") or []):
        # Same call as the owner UI (admin/model.js linkSubject): JSON `{}` — every non-DELETE admin write must
        # declare a Content-Type (lib/cms/http.mjs), and a bodiless POST carries none (hosted 415, 2026-10-06).
        api.write(f"link subject to course", "POST", f"/api/admin/courses/{course['id']}/subjects/{subject['id']}", {})
    if a.thumbnail and not course.get("thumbnailId"):
        api.write("set course thumbnail", "POST", f"/api/admin/courses/{course['id']}/thumbnail",
                  {"version": course.get("version", 1)}, (a.thumbnail.name, a.thumbnail.read_bytes(), "image/png"))
    created = 0
    for n, chapter_title, files in plan():
        chapter = one(cat["chapters"], lambda c: c.get("subjectId") == subject["id"] and c["title"] == chapter_title, "chapter")
        if not chapter:
            chapter = api.write(f"create chapter {chapter_title!r}", "POST", "/api/admin/chapters",
                                {"title": chapter_title, "subjectId": subject["id"]}) or {"id": "<new>"}
        for f, title in files:
            if any(x["title"] == title and x.get("chapterId") == chapter["id"] for x in cat["assets"]):
                continue
            api.write(f"upload {title!r} (entitled, draft)", "POST", "/api/admin/resources",
                      {"title": title, "kind": "STUDY_PDF", "chapterId": chapter["id"], "accessPolicy": "entitled"},
                      (f"aai-topic-{n}.pdf", (a.src / f).read_bytes(), "application/pdf"))
            created += 1
    print(f"{'planned' if a.dry_run else 'done'}: 30 chapters, {len(TITLES)} supplied PDFs, {created} uploads "
          f"{'to make' if a.dry_run else 'made'}; Topics 1, 2, 10 = {NOT_SPECIFIED}; nothing published")


if __name__ == "__main__":
    main()
