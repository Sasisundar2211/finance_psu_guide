"""`manage.py seed_demo`: a repeatable, DEVELOPMENT-ONLY demo dataset.

Fails closed unless all of these hold:
* `DEBUG` is on;
* the operator opted in with `FINANCE_PSU_ALLOW_DEMO_SEED=1`;
* no live Razorpay key is configured (`rzp_live_...`).
`--with-pdfs` additionally refuses any storage endpoint that is not on this machine,
so synthetic PDFs can never be written into a real R2 bucket.

It is idempotent: every row is found by a natural key and updated in place, so a
rerun changes nothing new. It never creates an Order, Enrollment, MockTestEnrollment
or Attempt; entitlement comes only from the real payment path (REQ-PAY-02).
"""

import io
import os
from urllib.parse import urlsplit

from allauth.account.models import EmailAddress
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from core import r2
from core.models import (
    BlogPost,
    Book,
    Chapter,
    Course,
    CourseMockTest,
    MockTest,
    MockTestPricingPlan,
    PricingPlan,
    Question,
)

from . import _demo_content as content

OPT_IN_ENV = "FINANCE_PSU_ALLOW_DEMO_SEED"
STUDENT_PASSWORD_ENV = "DEMO_STUDENT_PASSWORD"
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}


def check_environment(with_pdfs):
    """Raise CommandError unless this is clearly a local development environment."""
    if not settings.DEBUG:
        raise CommandError("Refusing to seed: DEBUG is off. The demo dataset is development-only.")
    if os.environ.get(OPT_IN_ENV) != "1":
        raise CommandError(f"Refusing to seed: set {OPT_IN_ENV}=1 to confirm this is a development database.")
    if settings.RAZORPAY_KEY_ID.startswith("rzp_live_"):
        raise CommandError("Refusing to seed: a live Razorpay key is configured.")
    if with_pdfs:
        host = urlsplit(settings.R2_ENDPOINT_URL).hostname
        if host not in LOCAL_HOSTS:
            raise CommandError(
                "Refusing to upload demo PDFs: R2_ENDPOINT_URL must point at local development "
                "storage (127.0.0.1 or localhost), never a real bucket."
            )


def _pdf_text(value):
    return value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_demo_pdf(title, pages):
    """A small, valid, text-only PDF. `pages` is a list of line lists."""
    objects = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    page_ids = []
    for number, lines in enumerate(pages, start=1):
        stream_lines = ["BT", "/F1 20 Tf", "60 780 Td", f"({_pdf_text(title)}) Tj", "/F1 11 Tf"]
        for line in ["SYNTHETIC DEMO CONTENT - NOT REAL COURSE MATERIAL", "", *lines, "", f"Page {number} of {len(pages)}"]:
            stream_lines += ["0 -22 Td", f"({_pdf_text(line)}) Tj"]
        stream_lines.append("ET")
        stream = "\n".join(stream_lines).encode("latin-1")
        objects.append(f"<< /Length {len(stream)} >>\nstream\n{stream.decode('latin-1')}\nendstream")
        content_id = len(objects)
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>"
        )
        page_ids.append(len(objects))
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>"

    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for index, body in enumerate(objects, start=1):
        offsets.append(out.tell())
        out.write(f"{index} 0 obj\n{body}\nendobj\n".encode("latin-1"))
    xref_at = out.tell()
    out.write(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("latin-1"))
    for offset in offsets:
        out.write(f"{offset:010d} 00000 n \n".encode("latin-1"))
    out.write(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n".encode("latin-1"))
    return out.getvalue()


def _upsert_question(target, text, a, b, c, d, correct, explanation):
    Question.objects.update_or_create(
        text=text,
        **target,
        defaults={
            "option_a": a,
            "option_b": b,
            "option_c": c,
            "option_d": d,
            "correct_option": correct,
            "explanation": explanation,
        },
    )


class Command(BaseCommand):
    help = "Create or refresh the synthetic development demo dataset (never for production)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--with-pdfs",
            action="store_true",
            help="Also upload synthetic chapter PDFs to LOCAL development storage.",
        )

    def handle(self, *args, **options):
        with_pdfs = options["with_pdfs"]
        check_environment(with_pdfs)

        with transaction.atomic():
            courses, chapters = self._seed_courses()
            self._seed_mock_tests(courses)
            editor = self._seed_editor()
            self._seed_blog(editor)
            student_note = self._seed_student()

        uploaded = self._upload_pdfs(chapters) if with_pdfs else 0

        self.stdout.write(
            self.style.SUCCESS(
                f"Demo dataset ready: {len(courses)} courses, {len(chapters)} chapters, "
                f"{MockTest.objects.filter(title__in=[m['title'] for m in content.MOCK_TESTS]).count()} mock tests, "
                f"{len(content.BLOG_POSTS)} blog posts."
            )
        )
        if with_pdfs:
            self.stdout.write(f"Uploaded {uploaded} synthetic chapter PDFs to local development storage.")
        self.stdout.write(student_note)

    def _seed_courses(self):
        courses, chapters = {}, []
        for spec in content.COURSES:
            course, _ = Course.objects.update_or_create(
                title=spec["title"],
                defaults={
                    "short_description": spec["short_description"],
                    "full_description": f"{spec['short_description']}\n\n{content.SYNTHETIC_NOTE}",
                    "subjects_covered": spec["subjects_covered"],
                    "is_published": True,
                },
            )
            courses[course.title] = course
            for months, price in spec["plans"]:
                PricingPlan.objects.update_or_create(
                    course=course, duration_months=months, defaults={"price_paise": price}
                )
            for book_order, book_spec in enumerate(spec["books"], start=1):
                book, _ = Book.objects.update_or_create(
                    course=course, title=book_spec["title"], defaults={"order": book_order}
                )
                for chapter_order, chapter_spec in enumerate(book_spec["chapters"], start=1):
                    chapter, _ = Chapter.objects.update_or_create(
                        book=book, title=chapter_spec["title"], defaults={"order": chapter_order}
                    )
                    chapters.append((chapter, chapter_spec))
                    for question in chapter_spec["practice"]:
                        _upsert_question({"chapter": chapter, "mock_test": None}, *question)
        return courses, chapters

    def _seed_mock_tests(self, courses):
        for spec in content.MOCK_TESTS:
            mock_test, _ = MockTest.objects.update_or_create(
                title=spec["title"],
                defaults={
                    "description": spec["description"],
                    "duration_minutes": spec["duration_minutes"],
                    "is_published": True,
                },
            )
            for question in spec["questions"]:
                _upsert_question({"mock_test": mock_test, "chapter": None}, *question)
            for order, course_title in enumerate(spec["courses"], start=1):
                CourseMockTest.objects.update_or_create(
                    course=courses[course_title], mock_test=mock_test, defaults={"order": order}
                )
            if spec["standalone_price_paise"] is not None:
                plan = MockTestPricingPlan.objects.filter(mock_test=mock_test).first()
                if plan is None:
                    MockTestPricingPlan.objects.create(
                        mock_test=mock_test, price_paise=spec["standalone_price_paise"]
                    )
                elif plan.price_paise != spec["standalone_price_paise"]:
                    plan.price_paise = spec["standalone_price_paise"]
                    plan.save(update_fields=["price_paise"])

    def _seed_editor(self):
        User = get_user_model()
        editor, created = User.objects.get_or_create(
            username=content.DEMO_EDITOR_USERNAME,
            defaults={"first_name": "Demo", "last_name": "Editor", "is_active": False},
        )
        if created:
            editor.set_unusable_password()
            editor.save(update_fields=["password"])
        return editor

    def _seed_blog(self, editor):
        for post in content.BLOG_POSTS:
            existing = BlogPost.objects.filter(slug=post["slug"]).first()
            published_at = existing.published_at if existing and existing.published_at else timezone.now()
            BlogPost.objects.update_or_create(
                slug=post["slug"],
                defaults={
                    "title": post["title"],
                    "body": post["body"],
                    "author": editor,
                    "published_at": published_at,
                },
            )

    def _seed_student(self):
        """A verified demo student with NO purchases. The password is never printed or logged."""
        User = get_user_model()
        student, created = User.objects.get_or_create(
            username=content.DEMO_STUDENT_USERNAME,
            defaults={"email": content.DEMO_STUDENT_EMAIL, "first_name": "Demo", "last_name": "Student"},
        )
        EmailAddress.objects.update_or_create(
            user=student,
            email=content.DEMO_STUDENT_EMAIL,
            defaults={"verified": True, "primary": True},
        )
        password = os.environ.get(STUDENT_PASSWORD_ENV, "")
        if password:
            student.set_password(password)
            student.save(update_fields=["password"])
            return f"Demo student '{student.username}' password set from {STUDENT_PASSWORD_ENV}."
        if created:
            student.set_unusable_password()
            student.save(update_fields=["password"])
        if student.has_usable_password():
            return f"Demo student '{student.username}' kept its existing password."
        return (
            f"Demo student '{student.username}' has no usable password. Set one with "
            f"`manage.py changepassword {student.username}` or rerun with {STUDENT_PASSWORD_ENV} set."
        )

    def _upload_pdfs(self, chapters):
        count = 0
        for chapter, spec in chapters:
            pages = [
                [f"Chapter: {chapter.title}", f"Book: {chapter.book.title}", f"Course: {chapter.book.course.title}"],
                ["Practice questions for this chapter:"] + [f"- {q[0][:90]}" for q in spec["practice"]],
            ]
            pdf = build_demo_pdf(chapter.title, pages)
            try:
                key = r2.upload_chapter_pdf(chapter.pk, io.BytesIO(pdf))
            except r2.R2Error as exc:
                raise CommandError(f"Demo PDF upload failed for chapter {chapter.pk}: {exc}") from None
            if chapter.pdf_object_key != key:
                chapter.pdf_object_key = key
                chapter.save(update_fields=["pdf_object_key"])
            count += 1
        return count
