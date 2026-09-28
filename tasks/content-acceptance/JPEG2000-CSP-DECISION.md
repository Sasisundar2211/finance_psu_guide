# JPEG 2000 in client PDFs: CSP stays as is; JPEG export is the recommended alternative (S6)

Client directive 2026-09-28 item 6: keep the WebAssembly restriction; do not relax the CSP without a separate
approval; document the JPEG export alternative.

## Current state (unchanged, verified)

- CSP `script-src 'self' https://cdn.jsdelivr.net` — **no** `'unsafe-eval'`, **no** `'wasm-unsafe-eval'`
  (served on `cms-dev` `bea875f9`; guarded by `serverless/test/build-config.test.js`).
- PDF.js 6.3.289 first tries its WebAssembly decoders; the browser refuses them (one console warning per open:
  `#instantiateWasm: CompileError … violates … Content Security Policy`), and PDF.js falls back to its
  **pure-JavaScript** decoders. JPEG 2000 and JBIG2 pages render correctly (hosted S3: 15.78 % / 15.74 % ink,
  0 decode errors — `tasks/evidence/cms-dev-2026-09-28-jpx/`).
- Cost of the fallback (local, desktop CPU, 375 px): JPEG page ≈ 0.4–0.6 s, JBIG2 ≈ 0.5 s, **JPEG 2000
  1.3–2.0 s** (`tasks/evidence/usage-perf-2026-09-28/`). On a low-end phone a JPEG 2000-heavy scanned paper may
  take several seconds per page.

## Recommended alternative: publish PDFs whose images are JPEG (DCT), not JPEG 2000

No code or security change. Applies at content-preparation time, before upload:

1. **Detect.** Run the local pre-flight on every file before upload:
   `python serverless/scripts/pdf_preflight.py <file.pdf>` → the `codecs` field lists `JPXDecode` when a file
   contains JPEG 2000 images (the verdict can still be `OK`: the file renders, only more slowly).
2. **Re-export** only those files, keeping the page look, with any one of:
   - **Adobe Acrobat Pro:** *File → Save as Other → Optimized PDF → Images*: for colour and greyscale set
     *Compression* = **JPEG**, *Quality* = high (or medium for large scans); leave monochrome as JBIG2/CCITT.
   - **Scanner / scanning app:** choose "PDF (JPEG)" or "compatible PDF" instead of "high-compression PDF
     (JPEG 2000)" when scanning previous papers.
   - **Ghostscript** (free, on the operator's machine; not installed on the dev machine, so this command is
     untested here — step 3 is what proves the result):
     `gs -sDEVICE=pdfwrite -dCompatibilityLevel=1.7 -dPassThroughJPXImages=false -dAutoFilterColorImages=false -dColorImageFilter=/DCTEncode -dAutoFilterGrayImages=false -dGrayImageFilter=/DCTEncode -dNOPAUSE -dBATCH -o out.pdf in.pdf`
     (`-dPassThroughJPXImages=false` matters: by default pdfwrite copies JPEG 2000 images unchanged.)
3. **Re-check** `out.pdf` with the pre-flight (no `JPXDecode`) and in the local render harness
   (`serverless/test/compat/README.md`), then compare page count and legibility with the original.
4. Keep the original file as the source record (D29 provenance for previous papers); upload the JPEG version.

JBIG2 (black-and-white scans) needs no action: its JS decoder is as fast as JPEG in our measurements.

## Not recommended without a separate approval: `'wasm-unsafe-eval'`

Adding `'wasm-unsafe-eval'` to `script-src` would let PDF.js use its faster WebAssembly decoders. Security
implication for the review: it allows **any** script the page may run (our origin and `cdn.jsdelivr.net`) to
compile and run WebAssembly, which widens what an injected or compromised script could do; it does not allow
JavaScript `eval`. If ever approved, prefer serving the reader from a separate path with its own stricter CSP
(no third-party script origin) so the permission applies only there. Status: **not changed**.
