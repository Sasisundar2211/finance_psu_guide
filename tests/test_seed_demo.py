"""Development-only demo dataset (`manage.py seed_demo`) and the local fake R2 server.

Not a REQ feature: review/demo tooling. The invariants that matter are safety ones:
it fails closed outside development, never fabricates purchases or attempts, never
prints a password, never uploads to non-local storage, and the fake storage
enforces presigned-URL signatures and expiry like R2 does.
"""

import datetime as dt
import io
import os
import threading
from unittest import mock
from urllib.parse import urlsplit
from urllib.request import urlopen
from urllib.error import HTTPError

import boto3
from allauth.account.models import EmailAddress
from botocore.config import Config
from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, TestCase, override_settings

from core.management.commands import _demo_content as content
from core.management.commands.seed_demo import build_demo_pdf
from core.models import (
    Attempt,
    BlogPost,
    Book,
    Chapter,
    Course,
    CourseMockTest,
    Enrollment,
    MockTest,
    MockTestEnrollment,
    MockTestPricingPlan,
    Order,
    PricingPlan,
    Question,
)
from devtools import fake_r2

OPT_IN = {"FINANCE_PSU_ALLOW_DEMO_SEED": "1"}
LOCAL_R2 = {
    "R2_BUCKET_NAME": "dev-bucket",
    "R2_ENDPOINT_URL": "http://127.0.0.1:9000",
    "R2_ACCESS_KEY_ID": "dev-access",
    "R2_SECRET_ACCESS_KEY": "dev-secret",
}


def seed(*args, env=None):
    out = io.StringIO()
    environ = {**OPT_IN, **(env or {})}
    with mock.patch.dict(os.environ, environ):
        if "DEMO_STUDENT_PASSWORD" not in environ:
            os.environ.pop("DEMO_STUDENT_PASSWORD", None)
        call_command("seed_demo", *args, stdout=out)
    return out.getvalue()


def row_counts():
    models = [Course, PricingPlan, Book, Chapter, Question, MockTest, MockTestPricingPlan,
              CourseMockTest, BlogPost, get_user_model(), EmailAddress]
    return {m.__name__: m.objects.count() for m in models}


@override_settings(DEBUG=True, RAZORPAY_KEY_ID="")
class SeedDemoGuardTests(TestCase):
    @override_settings(DEBUG=False)
    def test_refuses_when_debug_is_off(self):
        with self.assertRaisesMessage(CommandError, "DEBUG is off"):
            seed()
        self.assertEqual(Course.objects.count(), 0)

    def test_refuses_without_explicit_opt_in(self):
        with mock.patch.dict(os.environ, {"FINANCE_PSU_ALLOW_DEMO_SEED": ""}):
            with self.assertRaisesMessage(CommandError, "FINANCE_PSU_ALLOW_DEMO_SEED=1"):
                call_command("seed_demo", stdout=io.StringIO())
        self.assertEqual(Course.objects.count(), 0)

    @override_settings(RAZORPAY_KEY_ID="rzp_live_abc123")
    def test_refuses_when_a_live_razorpay_key_is_configured(self):
        with self.assertRaisesMessage(CommandError, "live Razorpay key"):
            seed()
        self.assertEqual(Course.objects.count(), 0)

    @override_settings(R2_ENDPOINT_URL="https://account.r2.cloudflarestorage.com")
    def test_pdf_upload_refuses_non_local_storage(self):
        with mock.patch("core.r2.upload_chapter_pdf") as upload:
            with self.assertRaisesMessage(CommandError, "local development storage"):
                seed("--with-pdfs")
        upload.assert_not_called()
        self.assertEqual(Course.objects.count(), 0)


@override_settings(DEBUG=True, RAZORPAY_KEY_ID="")
class SeedDemoDatasetTests(TestCase):
    def test_creates_the_synthetic_catalogue(self):
        seed()
        self.assertEqual(Course.objects.filter(is_published=True).count(), len(content.COURSES))
        self.assertTrue(all("(Demo)" in c.title for c in Course.objects.all()))
        self.assertEqual(PricingPlan.objects.count(), 6)
        self.assertEqual(Chapter.objects.count(), 7)
        self.assertEqual(Question.objects.filter(chapter__isnull=False).count(), 21)
        self.assertEqual(Question.objects.filter(mock_test__isnull=False).count(), 15)
        self.assertEqual(MockTest.objects.filter(is_published=True).count(), 2)
        self.assertEqual(MockTestPricingPlan.objects.count(), 1)
        self.assertEqual(CourseMockTest.objects.count(), 2)
        self.assertEqual(BlogPost.objects.exclude(published_at=None).count(), 2)
        for course in Course.objects.all():
            self.assertIn("Synthetic demonstration content", course.full_description)

    def test_rerun_is_idempotent(self):
        seed()
        first = row_counts()
        seed()
        self.assertEqual(row_counts(), first)

    def test_never_fabricates_purchases_or_attempts(self):
        seed()
        self.assertEqual(Order.objects.count(), 0)
        self.assertEqual(Enrollment.objects.count(), 0)
        self.assertEqual(MockTestEnrollment.objects.count(), 0)
        self.assertEqual(Attempt.objects.count(), 0)

    def test_demo_student_is_verified_and_has_no_usable_password_by_default(self):
        seed()
        student = get_user_model().objects.get(username=content.DEMO_STUDENT_USERNAME)
        self.assertFalse(student.has_usable_password())
        self.assertFalse(student.is_staff)
        self.assertTrue(EmailAddress.objects.get(user=student).verified)

    def test_demo_student_password_comes_from_env_and_is_never_printed(self):
        secret = "Synthetic-Demo-Pass-9f2c"
        output = seed(env={"DEMO_STUDENT_PASSWORD": secret})
        student = get_user_model().objects.get(username=content.DEMO_STUDENT_USERNAME)
        self.assertTrue(student.check_password(secret))
        self.assertNotIn(secret, output)

    def test_blog_author_cannot_log_in(self):
        seed()
        editor = get_user_model().objects.get(username=content.DEMO_EDITOR_USERNAME)
        self.assertFalse(editor.is_active)
        self.assertFalse(editor.has_usable_password())

    @override_settings(**LOCAL_R2)
    def test_with_pdfs_uploads_to_local_storage_and_records_keys(self):
        with mock.patch("core.r2.upload_chapter_pdf", side_effect=lambda pk, f: f"chapters/{pk}.pdf") as upload:
            seed("--with-pdfs")
        self.assertEqual(upload.call_count, 7)
        for chapter in Chapter.objects.all():
            self.assertEqual(chapter.pdf_object_key, f"chapters/{chapter.pk}.pdf")


def via_test_client(test_client):
    """Route the command's webhook POSTs through the real view, in-process."""

    def post(server, body, signature):
        response = test_client.post(
            "/checkout/webhook/", data=body, content_type="application/json",
            HTTP_X_RAZORPAY_SIGNATURE=signature,
        )
        return response.status_code, response.json()

    return post


@override_settings(DEBUG=True, RAZORPAY_KEY_ID="", RAZORPAY_WEBHOOK_SECRET="dev-webhook-secret")
class DemoSimulatePaymentTests(TestCase):
    def setUp(self):
        seed()
        self.student = get_user_model().objects.get(username=content.DEMO_STUDENT_USERNAME)

    def simulate(self, *args):
        out = io.StringIO()
        with mock.patch.dict(os.environ, OPT_IN), mock.patch(
            "core.management.commands.demo_simulate_payment.post_webhook", via_test_client(self.client)
        ):
            call_command("demo_simulate_payment", "--student", self.student.username, *args, stdout=out)
        return out.getvalue()

    def test_only_the_verified_capture_grants_the_course(self):
        output = self.simulate("--course", "Financial Accounting Foundations (Demo)", "--months", "3")
        self.assertIn("SIMULATION", output)
        self.assertIn("HTTP 400 {'error': 'invalid_signature'}", output)
        self.assertIn("HTTP 200 {'status': 'ignored'}", output)
        self.assertIn("HTTP 400 {'error': 'amount_mismatch'}", output)
        self.assertIn("HTTP 200 {'status': 'verified'}", output)
        self.assertIn("HTTP 200 {'status': 'duplicate'}", output)
        order = Order.objects.get()
        self.assertTrue(order.razorpay_order_id.startswith("order_DEMOSIM_"))
        self.assertEqual(order.status, "verified")
        self.assertEqual(Enrollment.objects.filter(student=self.student).count(), 1)

    def test_standalone_mock_test_purchase(self):
        self.simulate("--mock-test", "GST Quick Mock (Demo)")
        self.assertEqual(MockTestEnrollment.objects.filter(student=self.student).count(), 1)
        self.assertEqual(Enrollment.objects.count(), 0)

    @override_settings(RAZORPAY_WEBHOOK_SECRET="")
    def test_refuses_without_a_webhook_secret(self):
        with self.assertRaisesMessage(CommandError, "RAZORPAY_WEBHOOK_SECRET"):
            self.simulate("--mock-test", "GST Quick Mock (Demo)")
        self.assertEqual(Order.objects.count(), 0)

    def test_refuses_a_non_local_server(self):
        with self.assertRaisesMessage(CommandError, "local dev server"):
            self.simulate("--mock-test", "GST Quick Mock (Demo)", "--server", "https://example.com")
        self.assertEqual(Order.objects.count(), 0)

    @override_settings(DEBUG=False)
    def test_refuses_outside_development(self):
        with self.assertRaisesMessage(CommandError, "DEBUG is off"):
            self.simulate("--mock-test", "GST Quick Mock (Demo)")
        self.assertEqual(Order.objects.count(), 0)


class DemoPdfTests(SimpleTestCase):
    def test_pdf_is_valid_and_labelled_synthetic(self):
        pdf = build_demo_pdf("Chapter (1)", [["line one"], ["line two"]])
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertTrue(pdf.rstrip().endswith(b"%%EOF"))
        self.assertIn(b"SYNTHETIC DEMO CONTENT", pdf)
        self.assertIn(b"/Count 2", pdf)
        xref_at = int(pdf.rsplit(b"startxref\n", 1)[1].split(b"\n", 1)[0])
        self.assertTrue(pdf[xref_at:].startswith(b"xref"))


class FakeR2Tests(SimpleTestCase):
    """The dev storage must behave like R2 for the reader: signed, expiring, local-only."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        import tempfile
        from pathlib import Path

        cls.tmp = tempfile.TemporaryDirectory()
        data_dir = Path(cls.tmp.name) / "dev-bucket"
        data_dir.mkdir()
        handler = fake_r2.make_handler(
            "dev-bucket", "dev-access", "dev-secret", data_dir, "http://127.0.0.1:8000"
        )
        handler.log_message = lambda *a, **k: None
        cls.server = fake_r2.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        cls.endpoint = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.s3 = boto3.client(
            "s3",
            endpoint_url=cls.endpoint,
            aws_access_key_id="dev-access",
            aws_secret_access_key="dev-secret",
            region_name="auto",
            config=Config(signature_version="s3v4", request_checksum_calculation="when_required"),
        )
        cls.s3.upload_fileobj(io.BytesIO(b"%PDF-1.4 demo"), "dev-bucket", "chapters/1.pdf")

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.tmp.cleanup()
        super().tearDownClass()

    def presign(self, key="chapters/1.pdf", expires=60):
        return self.s3.generate_presigned_url(
            "get_object", Params={"Bucket": "dev-bucket", "Key": key}, ExpiresIn=expires
        )

    def test_valid_presigned_url_returns_the_object_with_cors(self):
        with urlopen(self.presign()) as response:
            self.assertEqual(response.read(), b"%PDF-1.4 demo")
            self.assertEqual(response.headers["Access-Control-Allow-Origin"], "http://127.0.0.1:8000")

    def test_unsigned_request_is_refused(self):
        with self.assertRaises(HTTPError) as ctx:
            urlopen(f"{self.endpoint}/dev-bucket/chapters/1.pdf")
        self.assertEqual(ctx.exception.code, 403)

    def test_tampered_signature_is_refused(self):
        url = self.presign()
        tampered = url[:-4] + ("0000" if not url.endswith("0000") else "1111")
        with self.assertRaises(HTTPError) as ctx:
            urlopen(tampered)
        self.assertEqual(ctx.exception.code, 403)

    def test_url_for_another_key_cannot_be_reused(self):
        url = self.presign("chapters/1.pdf")
        other = url.replace("chapters/1.pdf", "chapters/2.pdf")
        with self.assertRaises(HTTPError) as ctx:
            urlopen(other)
        self.assertEqual(ctx.exception.code, 403)

    def test_expired_url_is_refused(self):
        parts = urlsplit(self.presign(expires=60))
        later = dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=61)
        reason = fake_r2.verify_presigned_get(
            parts.path, parts.query, parts.netloc, "dev-access", "dev-secret", now=later
        )
        self.assertEqual(reason, "expired")

    def test_upload_with_wrong_credential_is_refused(self):
        other = boto3.client(
            "s3",
            endpoint_url=self.endpoint,
            aws_access_key_id="someone-else",
            aws_secret_access_key="x",
            region_name="auto",
            config=Config(signature_version="s3v4", request_checksum_calculation="when_required"),
        )
        with self.assertRaises(Exception):
            other.upload_fileobj(io.BytesIO(b"x"), "dev-bucket", "chapters/9.pdf")
