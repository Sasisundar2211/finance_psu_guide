"""DEVELOPMENT-ONLY stand-in for Cloudflare R2's S3 API, for local demos of the PDF reader.

Never used by tests of production code paths, the Docker images or any deployment.
It listens on 127.0.0.1 only and implements just what `core/r2.py` needs:

* PUT  /<bucket>/<key>  - a header-signed upload (the admin/seed upload path);
* GET  /<bucket>/<key>  - a SigV4 *presigned* download. The signature is verified
  against the configured dev secret and the X-Amz-Expires window is enforced, so a
  URL behaves like R2's: it stops working after 60 seconds;
* OPTIONS                - CORS preflight for the allowed page origin.

Objects live on disk under --data-dir (default: the OS temp directory), never in the repo.

Usage (same values as the Django dev settings; nothing is printed back):
    set R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME in the environment, then
    python devtools/fake_r2.py --port 9000 --allow-origin http://127.0.0.1:8000
"""

import argparse
import datetime as dt
import hashlib
import hmac
import os
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote, urlsplit

REGION = "auto"
SERVICE = "s3"


def _sign(key, msg):
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def signing_key(secret, date_stamp):
    k_date = _sign(("AWS4" + secret).encode("utf-8"), date_stamp)
    return _sign(_sign(_sign(k_date, REGION), SERVICE), "aws4_request")


def verify_presigned_get(raw_path, raw_query, host, access_key, secret, now=None):
    """Return None when the presigned GET is valid, else a short reason string."""
    params = dict(parse_qsl(raw_query, keep_blank_values=True))
    if params.get("X-Amz-Algorithm") != "AWS4-HMAC-SHA256":
        return "not a SigV4 presigned request"
    credential = params.get("X-Amz-Credential", "").split("/")
    if len(credential) != 5 or credential[0] != access_key:
        return "unknown credential"
    try:
        signed_at = dt.datetime.strptime(params["X-Amz-Date"], "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
        expires = int(params["X-Amz-Expires"])
    except (KeyError, ValueError):
        return "malformed date or expiry"
    now = now or dt.datetime.now(dt.timezone.utc)
    if now > signed_at + dt.timedelta(seconds=expires):
        return "expired"
    if params.get("X-Amz-SignedHeaders") != "host":
        return "unexpected signed headers"

    canonical_query = "&".join(
        f"{quote(k, safe='-_.~')}={quote(v, safe='-_.~')}"
        for k, v in sorted(params.items())
        if k != "X-Amz-Signature"
    )
    canonical_request = "\n".join(
        ["GET", raw_path, canonical_query, f"host:{host}\n", "host", "UNSIGNED-PAYLOAD"]
    )
    scope = "/".join(credential[1:])
    string_to_sign = "\n".join(
        ["AWS4-HMAC-SHA256", params["X-Amz-Date"], scope, hashlib.sha256(canonical_request.encode()).hexdigest()]
    )
    expected = hmac.new(signing_key(secret, credential[1]), string_to_sign.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, params.get("X-Amz-Signature", "")):
        return "bad signature"
    return None


def make_handler(bucket, access_key, secret, data_dir, allow_origin):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):  # never echo query strings (they carry signatures)
            print(f"fake-r2 {self.command} {urlsplit(self.path).path} -> {args[1] if len(args) > 1 else ''}")

        def _object_path(self):
            path = unquote(urlsplit(self.path).path)
            prefix = f"/{bucket}/"
            if not path.startswith(prefix) or ".." in path:
                return None
            return data_dir / path[len(prefix):]

        def _reply(self, status, body=b"", content_type="text/plain"):
            self.send_response(status)
            if allow_origin:
                self.send_header("Access-Control-Allow-Origin", allow_origin)
                self.send_header("Vary", "Origin")
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def do_OPTIONS(self):
            self.send_response(204)
            if allow_origin:
                self.send_header("Access-Control-Allow-Origin", allow_origin)
                self.send_header("Access-Control-Allow-Methods", "GET")
                self.send_header("Access-Control-Max-Age", "60")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_PUT(self):
            auth = self.headers.get("Authorization", "")
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length)
            if not auth.startswith(f"AWS4-HMAC-SHA256 Credential={access_key}/"):
                return self._reply(403, b"forbidden")
            target = self._object_path()
            if target is None:
                return self._reply(404, b"no such bucket")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(body)
            self._reply(200)

        def do_GET(self):
            parts = urlsplit(self.path)
            reason = verify_presigned_get(
                parts.path, parts.query, self.headers.get("Host", ""), access_key, secret
            )
            if reason:
                return self._reply(403, f"forbidden: {reason}".encode())
            target = self._object_path()
            if target is None or not target.is_file():
                return self._reply(404, b"not found")
            self._reply(200, target.read_bytes(), "application/pdf")

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=9000)
    parser.add_argument("--allow-origin", default="http://127.0.0.1:8000")
    parser.add_argument("--data-dir", default=os.path.join(tempfile.gettempdir(), "finance_psu_fake_r2"))
    args = parser.parse_args()

    bucket = os.environ.get("R2_BUCKET_NAME", "")
    access_key = os.environ.get("R2_ACCESS_KEY_ID", "")
    secret = os.environ.get("R2_SECRET_ACCESS_KEY", "")
    if not (bucket and access_key and secret):
        raise SystemExit("Set R2_BUCKET_NAME, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY (dev values) first.")

    data_dir = Path(args.data_dir) / bucket
    data_dir.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(bucket, access_key, secret, data_dir, args.allow_origin))
    print(f"fake-r2 (DEVELOPMENT ONLY) on http://127.0.0.1:{args.port}, bucket '{bucket}', data in {data_dir}")
    server.serve_forever()


if __name__ == "__main__":
    main()
