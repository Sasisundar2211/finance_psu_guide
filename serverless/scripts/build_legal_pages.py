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
# pdf: (route, title, sub-headings, meta description). The descriptions are the D47 SEO text (e77cbc2), kept here so a
# re-run reproduces the published pages, head tags included.
PAGES = {
    "Finance_PSU_Guide_Privacy_Policy.pdf": ("privacy-policy", "Privacy Policy",
        ["Account Information", "Contact Information", "Purchase and Transaction Information", "Payment Information"],
        "How Finance PSU Guide collects, uses, discloses, stores and protects information when you use financepsuguide.com."),
    "Finance_PSU_Guide_Terms_and_Conditions_Final.pdf": ("terms-and-conditions", "Terms & Conditions", [],
        "The Terms & Conditions that govern access to and use of financepsuguide.com, including study materials, "
        "digital products, courses and services."),
    "Finance_PSU_Guide_Refund_Cancellation_Policy.pdf": ("refund-policy", "Refund & Cancellation Policy", [],
        "Finance PSU Guide's Refund & Cancellation Policy: refund eligibility, how to request a refund, and cancellation "
        "of orders."),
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


def render(route, title, blks, description):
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
    <meta name="description" content="{html.escape(description, quote=False)}">
    <link rel="canonical" href="https://financepsuguide.com/{route}/">
    <link rel="stylesheet"
          href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css"
          integrity="sha384-QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH"
          crossorigin="anonymous">
    <link rel="stylesheet" href="/static/css/site.css">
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


def main():
    for name, (route, title, subheads, description) in PAGES.items():
        pdf = LEGAL / name
        lines = extract(pdf)
        (LEGAL / name.replace(".pdf", ".txt")).write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
        target = ROOT / "public" / route / "index.html"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render(route, title, blocks(lines, subheads), description), encoding="utf-8", newline="\n")
        print(f"{name} → /{route}/ ({len(lines)} source lines)")


if __name__ == "__main__":
    main()
