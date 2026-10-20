"""cms-dev ONLY: time create-order to tell a Razorpay refusal (fast 503) from a timeout (~10 s 503). Prints no secret,
cookie or nonce. One throwaway account psu9b-e2e-pay-<run>-diag@example.com is KEPT (orders are ON DELETE RESTRICT)."""
import secrets, sys, time
sys.path.insert(0, r"D:/financepsuguide-d47/serverless/scripts")
import psycopg  # noqa: E402
import neon_dev  # noqa: E402
import e2e_live as e  # noqa: E402

APP = e.APP = "https://cms-dev.finance-psu-guide.pages.dev"
RUN = secrets.token_hex(3)
env = neon_dev.load_env(); neon_dev.verify_branch(env)
db = psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True, connect_timeout=30)
courses = e.Browser("anon").request("GET", f"{APP}/api/courses")[1]["courses"]
plan = next(c for c in courses if c["title"].startswith("P3 Paid Course"))["plans"][0]
b = e.Browser("diag"); email = f"psu9b-e2e-pay-{RUN}-diag@example.com"
assert b.auth("sign-up/email", {"email": email, "password": e.PASSWORD, "name": f"Pay_{RUN}_diag",
                                "callbackURL": f"{APP}/accounts/verify-email/"})[0] == 200
db.execute('UPDATE neon_auth."user" SET "emailVerified"=true WHERE email=%s AND email LIKE %s', (email, "psu9b-e2e-pay-%@example.com"))
assert b.auth("sign-in/email", {"email": email, "password": e.PASSWORD})[0] == 200
assert b.claim()[0] == 200
for i in range(2):
    t = time.monotonic()
    st, d, _ = b.request("POST", f"{APP}/api/checkout/create-order", {"targetType": "course", "planId": plan["id"]}, {"x-psu-session": b.nonce})
    dt = time.monotonic() - t
    print(f"attempt {i + 1}: HTTP {st} {d.get('error') if isinstance(d, dict) else ''} in {dt:.2f} s")
    if st == 200:
        print("  Razorpay TEST order created; key prefix", d.get("keyId", "")[:9]); break
rows = db.execute("SELECT status::text, razorpay_order_id IS NOT NULL, extract(epoch FROM (coalesce(failed_at, updated_at) - created_at))::numeric(6,2) "
                  "FROM cms.orders o JOIN neon_auth.\"user\" u ON u.id = o.user_id WHERE u.email=%s ORDER BY o.created_at", (email,)).fetchall()
print("orders (status, has razorpay id, created→failed seconds):", rows)
print(f"account kept: psu9b-e2e-pay-{RUN}-diag@example.com")
