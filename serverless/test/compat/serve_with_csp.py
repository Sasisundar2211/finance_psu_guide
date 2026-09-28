# Static server that applies the site's own CSP (from public/_headers) to every response.
import http.server, re, sys, os
root = sys.argv[1]; port = int(sys.argv[2])
csp = re.search(r"Content-Security-Policy: (.+)", open(os.path.join(root, "_headers"), encoding="utf-8").read()).group(1).strip()
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".wasm": "application/wasm"}
    def __init__(self, *a, **k): super().__init__(*a, directory=root, **k)
    def end_headers(self):
        self.send_header("Content-Security-Policy", os.environ.get("CSP_OVERRIDE", csp)); super().end_headers()
    def log_message(self, *a): pass
print("CSP:", os.environ.get("CSP_OVERRIDE", csp)); http.server.ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
