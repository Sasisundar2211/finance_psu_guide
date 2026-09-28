"""Pre-upload check for real client PDFs (content acceptance, CL-03/04/05/08/15).

    python serverless/scripts/pdf_preflight.py FILE.pdf [FILE.pdf ...] [--json]

Runs LOCALLY on the operator's machine; uploads nothing. Standard library only: it scans
the raw file and every Flate-compressed stream (so object streams are covered too).

Verdict per file:
  REJECT  — the CMS would refuse it or the reader cannot open it (not a PDF, > 15 MB,
            encrypted/password-protected).
  REVIEW  — opens, but needs a human decision before publishing (scripts, launch actions,
            embedded files, forms/XFA, rich media, non-embedded fonts).
  OK      — nothing flagged. Still render-check it in the reader (see the acceptance plan).
Image codecs are reported for the render check: JPXDecode (JPEG 2000) and JBIG2Decode
(scanned papers) need the reader's decoders (static/vendor/pdfjs-6.3.289/wasm/).
"""
import json
import re
import sys
import zlib
from pathlib import Path

MAX_BYTES = 15 * 1024 * 1024  # lib/cms/validation.mjs PDF_MAX_BYTES
RISKY = {  # name → why a reviewer must look
    "/JavaScript": "document JavaScript", "/JS": "JavaScript action", "/Launch": "launch action",
    "/EmbeddedFile": "embedded file attachment", "/RichMedia": "rich media", "/XFA": "XFA form",
    "/AcroForm": "interactive form", "/OpenAction": "action on open", "/SubmitForm": "form submission",
}
CODECS = ["/DCTDecode", "/JPXDecode", "/JBIG2Decode", "/CCITTFaxDecode", "/FlateDecode", "/LZWDecode", "/RunLengthDecode"]
STREAM = re.compile(rb"stream\r?\n(.*?)\r?\nendstream", re.S)


def _texts(raw: bytes):
    yield raw
    for m in STREAM.finditer(raw):
        try:
            yield zlib.decompress(m.group(1))
        except zlib.error:
            continue  # image data or another filter: not searched for keywords


def _count(texts, token: bytes) -> int:
    pat = re.compile(re.escape(token) + rb"(?![A-Za-z0-9])")
    return sum(len(pat.findall(t)) for t in texts)


def check(path: Path) -> dict:
    raw = path.read_bytes()
    out = {"file": path.name, "bytes": len(raw), "problems": [], "review": [], "codecs": {}, "verdict": "OK"}
    if not raw.startswith(b"%PDF-"):
        out["problems"].append("not a PDF (no %PDF- header; the CMS refuses it)")
    if len(raw) > MAX_BYTES:
        out["problems"].append(f"larger than the CMS limit ({len(raw)} > {MAX_BYTES} bytes)")
    if b"%%EOF" not in raw[-2048:]:
        out["review"].append("no %%EOF near the end (truncated or appended data?)")
    texts = list(_texts(raw))
    if _count(texts, b"/Encrypt"):
        out["problems"].append("encrypted / password-protected (students cannot open it)")
    out["pages"] = _count(texts, b"/Type /Page") + _count(texts, b"/Type/Page")
    for c in CODECS:
        n = _count(texts, c.encode())
        if n:
            out["codecs"][c[1:]] = n
    for token, why in RISKY.items():
        if _count(texts, token.encode()):
            out["review"].append(f"{why} ({token})")
    fonts = _count(texts, b"/Type /Font") + _count(texts, b"/Type/Font")
    embedded = sum(_count(texts, t) for t in (b"/FontFile", b"/FontFile2", b"/FontFile3"))
    out["fonts"] = {"font_objects": fonts, "embedded_programs": embedded}
    if fonts and embedded < fonts:
        out["review"].append(f"{fonts - embedded} font(s) may not be embedded (check glyphs, esp. Hindi/symbols)")
    for key in (b"/Producer", b"/Creator"):
        m = re.search(re.escape(key) + rb"\s*\(([^)]{0,120})\)", raw)
        if m:
            out[key.decode()[1:].lower()] = m.group(1).decode("latin-1")
    out["verdict"] = "REJECT" if out["problems"] else ("REVIEW" if out["review"] else "OK")
    return out


def main(argv):
    files = [a for a in argv if not a.startswith("--")]
    if not files:
        print(__doc__)
        return 2
    results = [check(Path(f)) for f in files]
    if "--json" in argv:
        print(json.dumps(results, indent=2))
    else:
        for r in results:
            print(f"{r['verdict']:6} {r['file']}  {r['bytes']} B  pages≈{r['pages']}  codecs={r['codecs']}  fonts={r['fonts']}")
            for p in r["problems"]:
                print(f"         REJECT: {p}")
            for p in r["review"]:
                print(f"         review: {p}")
    return 1 if any(r["verdict"] == "REJECT" for r in results) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
