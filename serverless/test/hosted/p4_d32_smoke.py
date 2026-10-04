"""Hosted D32 smoke on a Pages PREVIEW (T-12 automated part) — small and spaced, never a burst.

    python serverless/test/hosted/p4_d32_smoke.py --app https://cms-dev.finance-psu-guide.pages.dev

Uses ONE random, non-existent throwaway address (the limiter counts unknown and real e-mails identically,
rev 1 §6), so no real account is touched and no e-mail is ever sent to a real person:
  S1  five wrong-password sign-ins → 401 each (forwarded to Neon Auth)
  S2  the sixth → 429 {"code":"TOO_MANY_ATTEMPTS"} with Retry-After 60 (counted before forwarding)
  S3  while blocked → 429 again, Retry-After 1..60, not escalated
  S4  a second random address is unaffected (per-account key)
  S5  no trusted-device or handoff cookie is set on any of these (no 2xx sign-in)
  S6  a malformed e-mail is forwarded, not counted (Neon's own 4xx, never 429/503)
Requests are spaced 3 s apart (lesson 2026-09-27). The production hostname is refused. The interactive parts
(trusted device still signs in, verified reset clears and revokes, page countdown) run in the browser.
"""
import argparse
import json
import re
import secrets
import sys
import time
import urllib.error
import urllib.request

PREVIEW_APP = re.compile(r"https://[a-z0-9-]+\.finance-psu-guide\.pages\.dev")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
SPACING_S = 3
failures = 0


def check(ok, label, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {label}{f' ({detail})' if detail and not ok else ''}", flush=True)
    failures += 0 if ok else 1


def sign_in(app, email, password="wrong-password-d32-smoke"):
    body = json.dumps({"email": email, "password": password}).encode()
    req = urllib.request.Request(f"{app}/api/auth/sign-in/email", data=body, method="POST",
                                 headers={"User-Agent": UA, "Origin": app, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            status, headers, text = r.status, r.headers, r.read().decode()
    except urllib.error.HTTPError as e:
        status, headers, text = e.code, e.headers, e.read().decode()
    time.sleep(SPACING_S)
    cookies = [c.split("=")[0] for c in headers.get_all("Set-Cookie") or []]
    return status, headers.get("Retry-After"), text, cookies


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", required=True)
    app = ap.parse_args().app.rstrip("/")
    if not PREVIEW_APP.fullmatch(app):
        sys.exit(f"UNSAFE: --app must be https://<preview>.finance-psu-guide.pages.dev, not {app!r}")
    email = f"d32-smoke-{secrets.token_hex(6)}@example.invalid"
    print(f"app {app}; throwaway address d32-smoke-…@example.invalid (no such account)")
    seen_cookies = []
    for i in range(1, 6):
        status, retry, _, cookies = sign_in(app, email)
        seen_cookies += cookies
        check(status == 401, f"S1 attempt {i}: forwarded, 401", f"got {status}")
    status, retry, text, cookies = sign_in(app, email)
    seen_cookies += cookies
    check(status == 429, "S2 sixth attempt: 429", f"got {status}")
    check(retry == "60", "S2 Retry-After 60", f"got {retry!r}")
    check(text.strip() == '{"code":"TOO_MANY_ATTEMPTS"}', "S2 neutral body", text[:80])
    status, retry, _, cookies = sign_in(app, email)
    check(status == 429 and retry is not None and 1 <= int(retry) <= 60, "S3 still blocked, not escalated", f"{status} {retry!r}")
    status, _, _, cookies = sign_in(app, f"d32-smoke-{secrets.token_hex(6)}@example.invalid")
    check(status == 401, "S4 another address is unaffected", f"got {status}")
    check(not any(n.startswith("__Host-psu-td") for n in seen_cookies + cookies), "S5 no trusted-device/handoff cookie without a 2xx")
    status, _, _, _ = sign_in(app, "not-an-email-" * 30)
    check(status not in (429, 503), "S6 malformed e-mail forwarded, not counted", f"got {status}")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
