# Local render check with the production CSP (no upload, no login)

Renders a PDF in the REAL reader (`public/library/read/`) under the site's own
Content-Security-Policy (read from `public/_headers`), without the Worker, Neon or R2.
Used for the JPEG 2000 / JBIG2 compatibility test and for checking real client PDFs
locally BEFORE they are uploaded (content acceptance plan, `tasks/content-acceptance/`).

```bash
H=$(mktemp -d)/harness && cp -r serverless/public "$H"
cp serverless/test/compat/psu-auth.fixtures.js "$H/static/js/psu-auth.js"   # stub: serves /fixtures/<name>.pdf
mkdir -p "$H/fixtures" && cp serverless/test/fixtures/pdf-compat/synthetic-jbig2.pdf "$H/fixtures/jbig2.pdf"
python serverless/test/compat/serve_with_csp.py "$H" 8799
# open http://127.0.0.1:8799/library/read/?id=33333333-3333-4333-8333-333333333333
```

Ids in the stub: `1111…` → `jpx.pdf`, `2222…` → `dct.pdf`, `3333…` → `jbig2.pdf`; copy a real PDF
over one of those names to check it. Pass: status box hidden, page count right, page visibly drawn
(no blank image areas), no "Unable to decode image" warning in the console. The stub never ships:
it is only copied into a throwaway directory.
