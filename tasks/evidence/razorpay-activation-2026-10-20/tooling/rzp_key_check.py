"""Owner-run Razorpay key-pair check. Nothing is printed, logged, stored or sent anywhere except Razorpay.

    python rzp_key_check.py --expect test     # the pair you install in Cloudflare PREVIEW (cms-dev)
    python rzp_key_check.py --expect live     # the pair you install in Cloudflare PRODUCTION

Both values are read with hidden prompts (getpass), so they never appear on screen, in shell history or in chat.
The only call is GET https://api.razorpay.com/v1/orders?count=1 — a read: it creates no order, moves no money and
changes nothing in the Razorpay account. Output: the key MODE (from the public key-id prefix) and Razorpay's HTTP status.
"""
import argparse, base64, getpass, json, re, sys, urllib.error, urllib.request

p = argparse.ArgumentParser()
p.add_argument("--expect", choices=["test", "live"], required=True)
want = p.parse_args().expect
key_id = getpass.getpass("RAZORPAY_KEY_ID (hidden): ").strip()
key_secret = getpass.getpass("RAZORPAY_KEY_SECRET (hidden): ").strip()
m = re.fullmatch(r"rzp_(test|live)_[A-Za-z0-9]{8,32}", key_id)
if not m:
    sys.exit("FAIL: the key id is not in the rzp_test_… / rzp_live_… format (value not shown)")
mode = m.group(1)
print(f"key mode: {mode.upper()} (expected {want.upper()})")
if mode != want:
    sys.exit(f"FAIL: this is a {mode.upper()} key; do not install it where a {want.upper()} key belongs")
if not key_secret:
    sys.exit("FAIL: empty key secret")
req = urllib.request.Request("https://api.razorpay.com/v1/orders?count=1",
                             headers={"authorization": "Basic " + base64.b64encode(f"{key_id}:{key_secret}".encode()).decode()})
try:
    with urllib.request.urlopen(req, timeout=15) as r:
        status, body = r.status, json.loads(r.read() or b"{}")
except urllib.error.HTTPError as err:
    status, body = err.code, {}
except OSError as err:
    sys.exit(f"FAIL: could not reach Razorpay ({type(err).__name__}); check the network and retry")
finally:
    key_secret = None  # noqa: F841 — drop the reference
if status == 200 and body.get("entity") == "collection":
    print(f"PASS: Razorpay accepted the {mode.upper()} key pair (HTTP 200, read-only orders list)")
elif status == 401:
    sys.exit("FAIL: HTTP 401 — Razorpay rejected the pair (wrong/regenerated secret, revoked key, or id and secret from different keys)")
else:
    sys.exit(f"FAIL: unexpected HTTP {status} from Razorpay")
