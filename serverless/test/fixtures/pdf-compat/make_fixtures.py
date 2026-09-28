# Synthetic compatibility fixtures (NOT client content). Each page says so.
import io, img2pdf
from PIL import Image, ImageDraw, ImageFont
def page(title, color):
    im = Image.new("RGB", (1240, 1754), "white")
    d = ImageDraw.Draw(im)
    f = ImageFont.load_default(size=44)
    d.rectangle([80, 80, 1160, 360], fill=color)
    for i, line in enumerate(["SYNTHETIC TEST DOCUMENT - NOT CLIENT CONTENT", title, "Compatibility fixture for the PDF reader", "Q1. Which statement is correct?  (a) (b) (c) (d)"]):
        d.text((100, 420 + i * 90), line, fill="black", font=f)
    return im
# 1) JPEG 2000 (JPXDecode) embedded as-is by img2pdf (no re-encode)
b = io.BytesIO(); page("JPEG 2000 image page (JPXDecode)", (200, 40, 40)).save(b, "JPEG2000", quality_mode="dB", quality_layers=[40]); 
open("/out/jpx.pdf", "wb").write(img2pdf.convert(b.getvalue()))
# 2) Baseline JPEG (DCTDecode) control
b = io.BytesIO(); page("Baseline JPEG image page (DCTDecode)", (40, 120, 200)).save(b, "JPEG", quality=85)
open("/out/dct.pdf", "wb").write(img2pdf.convert(b.getvalue()))
# 3) 1-bit scan-like page for JBIG2 (encoded later if jbig2enc is available)
page("Bilevel scan page (JBIG2 when available)", (0, 0, 0)).convert("1").save("/out/scan.png")
print("ok")
