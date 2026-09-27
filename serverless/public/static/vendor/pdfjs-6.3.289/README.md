# PDF.js 6.3.289 (self-hosted, unmodified)

The same pinned release the approved Django reader loads from jsDelivr
(`templates/student/chapter_viewer.html` on `main`). Self-hosted because the Pages CSP
(`script-src 'self' …`) and the browser's same-origin rule for workers would otherwise
need a `blob:` worker wrapper.

Source: `https://cdn.jsdelivr.net/npm/pdfjs-dist@6.3.289/build/` (Apache-2.0, `LICENSE`).

| File | Check |
|---|---|
| `pdf.min.mjs` | SRI `sha384-z3N/QnTq7KUG0r5jEmpE9EQ2Yw9XQxeHTtq/XWs9uR7UDmdiZAI2xGZ7t151ou8z` — identical to the Django pin; SHA-256 `f80490490320511e5df18c580b9edd6b5db8058dceebaf6f161992e0a964b9e2` |
| `pdf.worker.min.mjs` | SHA-256 `8ab0e5e30031b4a06ecfddd5ae9562f0227f830ee7ec9ed1a968b134243d2386` |

`test/reader.test.js` fails if either file changes.
