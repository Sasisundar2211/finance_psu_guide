"""Responsive delivery copies of the client-supplied site artwork (client UI directive 2026-10-04).

    python serverless/scripts/optimize_client_images.py            # (re)writes public/static/img/site/
    python serverless/scripts/optimize_client_images.py --check    # fails if a copy is missing or stale

Originals live UNCHANGED in serverless/design/client-assets/images/ (not deployed). Each is resized only
(never recoloured, edited or cropped) to a few widths at its own
aspect ratio: WebP for every width plus one JPEG fallback. No upscaling beyond the original width. A manifest records each original's SHA-256,
pixel size and the delivered files, so the page markup can carry exact width/height (no layout shift).
Needs Pillow (a local dev tool only; nothing at runtime).
"""
import hashlib
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "design" / "client-assets" / "images"
OUT = ROOT / "public" / "static" / "img" / "site"
# slug: (original file name, delivery widths, fallback JPEG width). Only artwork a page actually
# uses is delivered (client feedback 2026-10-05: no image gallery); every original stays in design/.
IMAGES = {
    # Owner imagery remediation: preserve the full original banner, including its original aspect ratio.
    "hero-art": ("Finance PSU Guide_ Homepage Banner.png", [480, 800, 962, 1440, 2048], 800),
    # "previous-papers" was withdrawn in RC6.2 (its "130+" was read as a published count). D43: the client uses it as
    # the label of an UPCOMING collection, so it returns on a "Coming Soon" homepage module card only.
    "previous-papers": ("1_130+ PSU Finance Previous Papers.png", [480, 960, 1440], 960),
    "study-bundle": ("2_Finance PSU Guide_ Complete Study Bundle.png", [480, 960, 1440], 960),
    "mock-tests": ("4_PSU Exam Mock Test Mastery.png", [480, 960, 1440], 960),
    # "aai-bundle" (AAI Finance Course Bundle Poster_Thumbnail.png) is no longer delivered (D42): the homepage module
    # section shows exactly four modules. The original stays in design/client-assets.
    # Model Question Sets artwork (D41/D42): the homepage module card and the AAI question-set page.
    "model-question-sets": ("3_PSU Finance Model Question Sets.png", [480, 960, 1440], 960),
    "prepare-for-success": ("Finance PSU Guide_ Prepare for Success.png", [640, 1200, 1774], 1200),
}
WEBP_QUALITY = 82
JPEG_QUALITY = 84


def sha256(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def plan():
    manifest = {}
    for slug, (name, widths, fallback) in IMAGES.items():
        src = SRC / name
        with Image.open(src) as im:
            w, h = im.size
        ws = sorted({min(x, w) for x in widths})
        delivery_slug = "hero-art-full" if slug == "hero-art" else slug
        manifest[slug] = {
            "source": name, "sha256": sha256(src), "width": w, "height": h,
            "webp": {x: f"{delivery_slug}-{x}.webp" for x in ws},
            "jpeg": {min(fallback, w): f"{delivery_slug}-{min(fallback, w)}.jpg"},
        }
    return manifest


def render(manifest):
    OUT.mkdir(parents=True, exist_ok=True)
    for slug, m in manifest.items():
        with Image.open(SRC / m["source"]) as im:
            im = im.convert("RGB")
            for fmt, files in (("webp", m["webp"]), ("jpeg", m["jpeg"])):
                for width, fname in files.items():
                    height = round(m["height"] * width / m["width"])
                    copy = im if width == m["width"] else im.resize((width, height), Image.LANCZOS)
                    kw = {"quality": WEBP_QUALITY, "method": 6} if fmt == "webp" else \
                        {"quality": JPEG_QUALITY, "optimize": True, "progressive": True}
                    copy.save(OUT / fname, "WEBP" if fmt == "webp" else "JPEG", **kw)
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n", encoding="utf-8")


def main():
    manifest = plan()
    if "--check" in sys.argv:
        stored = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
        files = [f for m in manifest.values() for f in [*m["webp"].values(), *m["jpeg"].values()]]
        missing = [f for f in files if not (OUT / f).exists()]
        same = json.loads(json.dumps(manifest, sort_keys=True)) == stored
        if missing or not same:
            sys.exit(f"stale: missing={missing} manifest_matches={same}")
        print(f"ok: {len(files)} delivery files match {len(manifest)} originals")
        return
    render(manifest)
    total = sum((OUT / f).stat().st_size for m in manifest.values() for f in [*m["webp"].values(), *m["jpeg"].values()])
    print(f"wrote {len(manifest)} images → {OUT} ({total / 1e6:.1f} MB total)")


if __name__ == "__main__":
    main()
