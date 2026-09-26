"""`manage.py demo_simulate_payment`: a DEVELOPMENT-ONLY, clearly labelled SIMULATION of a
Razorpay test-mode purchase, for demos where real webhook delivery is impossible
(Razorpay cannot reach 127.0.0.1) or no test keys are configured.

What is simulated, and what is real:
* SIMULATED: the Razorpay order id. With no Razorpay test keys, `create_order` cannot
  call Razorpay, so this command writes the local Order row (status `created`) that
  `create_order` would have written, with an id prefixed `order_DEMOSIM_`.
* SIMULATED: Razorpay itself. The command builds the webhook payload and signs it
  with the dev server's RAZORPAY_WEBHOOK_SECRET, as Razorpay would.
* REAL: every decision. Each event is sent over HTTP to the running server's real
  `/checkout/webhook/`, which verifies the HMAC, the exact `payment.captured` event,
  `status == captured`, the amount and the currency, and alone grants access.

It first sends three events that must NOT grant access (tampered signature,
`payment.authorized`, wrong amount), then the valid capture, then a duplicate replay.
Fails closed outside development, exactly like `seed_demo`.
"""

import hashlib
import hmac
import json
import secrets
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

from core.models import (
    Enrollment,
    MockTestEnrollment,
    MockTestPricingPlan,
    Order,
    OrderStatus,
    PricingPlan,
)

from .seed_demo import LOCAL_HOSTS, check_environment

SIMULATED_ORDER_PREFIX = "order_DEMOSIM_"


def post_webhook(server, body, signature):
    """POST one webhook to the running dev server. Returns (status_code, parsed_json)."""
    request = Request(
        f"{server.rstrip('/')}/checkout/webhook/",
        data=body,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": signature},
        method="POST",
    )
    try:
        with urlopen(request, timeout=10) as response:
            return response.status, json.loads(response.read() or b"{}")
    except HTTPError as exc:
        return exc.code, json.loads(exc.read() or b"{}")


def sign(body, secret):
    return hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


def event_body(event, order, payment_id, status, amount):
    payload = {
        "entity": "event",
        "event": event,
        "payload": {
            "payment": {
                "entity": {
                    "id": payment_id,
                    "entity": "payment",
                    "order_id": order.razorpay_order_id,
                    "amount": amount,
                    "currency": order.currency,
                    "status": status,
                    "notes": {"simulation": "finance-psu development demo"},
                }
            }
        },
    }
    return json.dumps(payload, separators=(",", ":")).encode("utf-8")


class Command(BaseCommand):
    help = "SIMULATE a Razorpay test-mode purchase against the local dev server (never production)."

    def add_arguments(self, parser):
        parser.add_argument("--student", required=True, help="Username of the (synthetic) student.")
        target = parser.add_mutually_exclusive_group(required=True)
        target.add_argument("--course", help="Course title.")
        target.add_argument("--mock-test", help="Mock test title (standalone plan).")
        parser.add_argument("--months", type=int, default=3, help="Course plan duration (3, 6 or 12).")
        parser.add_argument("--server", default="http://127.0.0.1:8000")

    def handle(self, *args, **options):
        check_environment(with_pdfs=False)
        secret = settings.RAZORPAY_WEBHOOK_SECRET
        if not secret:
            raise CommandError("RAZORPAY_WEBHOOK_SECRET is not set; the dev server would refuse every webhook.")
        if urlsplit(options["server"]).hostname not in LOCAL_HOSTS:
            raise CommandError("Refusing to send simulated webhooks anywhere but a local dev server.")

        student = get_user_model().objects.filter(username=options["student"]).first()
        if student is None:
            raise CommandError(f"No user named {options['student']!r}.")
        if options["course"]:
            plan = PricingPlan.objects.filter(
                course__title=options["course"], duration_months=options["months"]
            ).first()
            target = {"course_pricing_plan": plan}
        else:
            plan = MockTestPricingPlan.objects.filter(mock_test__title=options["mock_test"]).first()
            target = {"mock_test_pricing_plan": plan}
        if plan is None:
            raise CommandError("No matching pricing plan.")

        order = Order.objects.create(
            student=student,
            razorpay_order_id=SIMULATED_ORDER_PREFIX + secrets.token_hex(8),
            amount_paise=plan.price_paise,
            currency="INR",
            status=OrderStatus.CREATED,
            **target,
        )
        payment_id = "pay_DEMOSIM_" + secrets.token_hex(8)
        self.stdout.write(
            self.style.WARNING(
                "SIMULATION (development only): the Razorpay order id and the webhook sender are simulated; "
                "the server's real webhook endpoint makes every decision."
            )
        )
        self.stdout.write(f"Simulated order {order.razorpay_order_id} for {order.amount_paise} paise, student {student.username}.")

        server = options["server"]
        steps = [
            ("Tampered signature (must be refused)",
             event_body("payment.captured", order, payment_id, "captured", order.amount_paise), "bad"),
            ("payment.authorized, correctly signed (must be ignored)",
             event_body("payment.authorized", order, payment_id, "authorized", order.amount_paise), "good"),
            ("payment.captured with the wrong amount (must be refused)",
             event_body("payment.captured", order, payment_id, "captured", order.amount_paise - 100), "good"),
            ("payment.captured, correctly signed (grants access)",
             event_body("payment.captured", order, payment_id, "captured", order.amount_paise), "good"),
            ("Same event replayed (must be idempotent)",
             event_body("payment.captured", order, payment_id, "captured", order.amount_paise), "good"),
        ]
        for label, body, signature_kind in steps:
            signature = sign(body, secret) if signature_kind == "good" else "0" * 64
            status, response = post_webhook(server, body, signature)
            order.refresh_from_db()
            self.stdout.write(f"  {label}: HTTP {status} {response} -> order status '{order.status}'")

        granted = (
            Enrollment.objects.filter(order=order).exists()
            or MockTestEnrollment.objects.filter(order=order).exists()
        )
        self.stdout.write(
            self.style.SUCCESS("Access granted by the verified webhook.")
            if granted
            else self.style.ERROR("No access was granted.")
        )
