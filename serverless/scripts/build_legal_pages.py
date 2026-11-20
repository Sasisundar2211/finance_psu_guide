"""Policy pages from the client-supplied PDFs (client UI directive 2026-10-04) — the PDFs are the ONLY source.

    python serverless/scripts/build_legal_pages.py

For each PDF in serverless/design/client-assets/legal/ this writes
  * <name>.txt next to the PDF: the raw extracted text (the test fixture the pages are checked against), and
  * public/<route>/index.html: the same words as semantic HTML (h1 title, h2 numbered sections, h3 sub-headings,
    lists, paragraphs), in the original order, with nothing summarised, reworded or added.
Only layout is changed: the per-page running header ("Finance PSU Guide | Privacy Policy") and PDF line wraps
are removed, wrapped lines are re-joined, e-mail addresses and the site URL become links.
Needs pypdf (a local dev tool only; nothing at runtime). Run scripts/build-pages.mjs afterwards to stamp the
shared header/footer.
"""
import html
import re
from pathlib import Path

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent.parent
LEGAL = ROOT / "design" / "client-assets" / "legal"
PAGES = {
    "Finance_PSU_Guide_Privacy_Policy.pdf": ("privacy-policy", "Privacy Policy",
        ["Account Information", "Contact Information", "Purchase and Transaction Information", "Payment Information"]),
    "Finance_PSU_Guide_Terms_and_Conditions_Final.pdf": ("terms-and-conditions", "Terms & Conditions", []),
    "Finance_PSU_Guide_Refund_Cancellation_Policy.pdf": ("refund-policy", "Refund & Cancellation Policy", []),
}
# Owner-approved amendments to a PDF's text (D67-7): the amendment file holds the supplied wording verbatim ("### " marks
# a sub-heading); it is inserted after the anchor line and the "Last Updated" line is replaced. The PDF itself stays the
# original client document. A missing anchor or date line stops the build, so a new PDF can never drop an amendment.
AMENDMENTS = {
    "Finance_PSU_Guide_Privacy_Policy.pdf": [{
        "file": "Finance_PSU_Guide_Privacy_Policy.amendment-2026-11-14.md",   # PIN Code section supplied by the owner
        "after": "Passwords should be stored using appropriate security measures and should not be stored in plain text.",
        "date": ("Last Updated: 3 October 2026", "Last Updated: 14 November 2026"),   # owner decision, 14 Nov 2026
    }],
}
# Head tags the published pages carry (D47: favicon, description, canonical); the descriptions are the committed ones.
DESCRIPTIONS = {
    "privacy-policy": "How Finance PSU Guide collects, uses, discloses, stores and protects information when you use financepsuguide.com.",
    "terms-and-conditions": "The Terms & Conditions that govern access to and use of financepsuguide.com, including study materials, digital products, courses and services.",
    "refund-policy": "Finance PSU Guide's Refund & Cancellation Policy: refund eligibility, how to request a refund, and cancellation of orders.",
}
RUNNING_HEADER = re.compile(r"^Finance PSU Guide \| .+$")
SECTION = re.compile(r"^\d{1,2}\. \S")
BULLET = re.compile(r"^[•\-] ")
CONTACT_LINE = re.compile(r"^(Website|Email): |^Last Updated: |^Finance PSU Guide$|^financepsuguide@gmail\.com$")
ENDS = (".", ":", ";", "?")


def extract(pdf):
    lines = []
    for page in PdfReader(pdf).pages:
        for raw in page.extract_text().splitlines():
            line = raw.strip()
            if line and not RUNNING_HEADER.match(line):
                lines.append(line)
    return lines


def link(text):
    out = html.escape(text, quote=False)
    out = re.sub(r"financepsuguide@gmail\.com", '<a href="mailto:financepsuguide@gmail.com">financepsuguide@gmail.com</a>', out)
    return re.sub(r"https://financepsuguide\.com", '<a href="https://financepsuguide.com">https://financepsuguide.com</a>', out)


def join(a, b):
    return a + b if a.endswith("-") and not a.endswith(" -") else f"{a} {b}"   # "third-" + "party" → "third-party"


def blocks(lines, subheads):
    """[(kind, text)] with kind in title|meta|h2|h3|li|p, wrapped lines re-joined."""
    out = []
    title_done = False
    for line in lines:
        prev = out[-1] if out else None
        if not title_done:                       # the document title is the first line
            out.append(("title", line)); title_done = True; continue
        if SECTION.match(line):
            out.append(("h2", line)); continue
        if line in subheads:
            out.append(("h3", line)); continue
        if BULLET.match(line):
            out.append(("li", BULLET.sub("", line))); continue
        if CONTACT_LINE.match(line):
            out.append(("meta", line)); continue
        if prev and prev[0] in ("p", "li") and not prev[1].endswith(ENDS):
            out[-1] = (prev[0], join(prev[1], line)); continue
        out.append(("p", line))
    return out


def render(route, title, blks):
    body, in_list = [], False
    for kind, text in blks:
        if kind != "li" and in_list:
            body.append("                </ul>"); in_list = False
        if kind == "title":
            continue                              # the page's own <h1> carries the title
        if kind == "li":
            if not in_list:
                body.append("                <ul>"); in_list = True
            body.append(f"                    <li>{link(text)}</li>")
        elif kind in ("h2", "h3"):
            body.append(f"                <{kind}>{link(text)}</{kind}>")
        elif kind == "meta":
            body.append(f'                <p class="legal-meta">{link(text)}</p>')
        else:
            body.append(f"                <p>{link(text)}</p>")
    if in_list:
        body.append("                </ul>")
    content = "\n".join(body)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="icon" href="/favicon.ico" sizes="any">
    <link rel="icon" href="/favicon.svg" type="image/svg+xml">
    <title>{html.escape(title)} — Finance PSU Guide</title>
    <meta name="description" content="{html.escape(DESCRIPTIONS[route], quote=False).replace('"', "&quot;")}">
    <link rel="canonical" href="https://financepsuguide.com/{route}/">
    <link rel="stylesheet"
          href="/static/vendor/bootstrap-5.3.3/bootstrap.min.css"
          integrity="sha384-QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH">
    <link rel="preload" as="font" type="font/woff2" href="/static/fonts/poppins-latin-600-normal.woff2" crossorigin>
    <link rel="stylesheet" href="/static/css/site.css">
    <script src="/static/js/ux.js"></script>
</head>
<body class="d-flex flex-column min-vh-100" data-page="legal">
<!-- psu:header -->
<!-- /psu:header -->
    <main id="main" class="flex-grow-1" tabindex="-1">
        <header class="page-header">
            <div class="container">
                <h1 id="page-title">{html.escape(title)}</h1>
            </div>
        </header>
        <div class="container page-body">
            <article class="legal" data-legal-source="{route}">
{content}
            </article>
        </div>
    </main>
<!-- psu:footer -->
<!-- /psu:footer -->
    <script src="/static/js/config.js"></script>
    <script src="/static/js/psu-auth.js"></script>
    <script src="/static/js/nav.js"></script>
    <script src="/static/js/pages.js"></script>
</body>
</html>
"""


def amend(lines, subheads, name):
    for a in AMENDMENTS.get(name, []):
        old, new = a["date"]
        if lines.count(a["after"]) != 1 or lines.count(old) != 1:
            raise SystemExit(f"{name}: amendment {a['file']} no longer matches the PDF (anchor or date line not found once)")
        add = []
        for raw in (LEGAL / a["file"]).read_text(encoding="utf-8").splitlines():
            if raw.startswith("### "):
                subheads = [*subheads, raw[4:].strip()]; add.append(raw[4:].strip())
            elif raw.strip():
                add.append(raw.strip())
        i = lines.index(a["after"]) + 1
        lines = [new if x == old else x for x in lines[:i] + add + lines[i:]]
    return lines, subheads


def main():
    for name, (route, title, subheads) in PAGES.items():
        pdf = LEGAL / name
        lines, subheads = amend(extract(pdf), subheads, name)
        (LEGAL / name.replace(".pdf", ".txt")).write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
        target = ROOT / "public" / route / "index.html"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render(route, title, blocks(lines, subheads)), encoding="utf-8", newline="\n")
        print(f"{name} → /{route}/ ({len(lines)} source lines)")


if __name__ == "__main__":
    main()
