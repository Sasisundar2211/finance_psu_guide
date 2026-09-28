"""Tests for pdf_preflight.py (content acceptance pre-upload check). Standard library only."""
import tempfile
import unittest
import zlib
from pathlib import Path

import pdf_preflight as pf

FIXTURES = Path(__file__).resolve().parent.parent / "test" / "fixtures" / "pdf-compat"


def pdf(body: bytes) -> bytes:
    return b"%PDF-1.7\n" + body + b"\ntrailer\n<<>>\n%%EOF\n"


class PreflightTests(unittest.TestCase):
    def run_on(self, data: bytes) -> dict:
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "x.pdf"
            p.write_bytes(data)
            return pf.check(p)

    def test_synthetic_fixtures_are_ok_and_codecs_are_reported(self):
        expect = {"synthetic-jpeg2000.pdf": "JPXDecode", "synthetic-jbig2.pdf": "JBIG2Decode",
                  "synthetic-jpeg.pdf": "DCTDecode"}
        for name, codec in expect.items():
            r = pf.check(FIXTURES / name)
            self.assertEqual(r["verdict"], "OK", r)
            self.assertIn(codec, r["codecs"])
            self.assertEqual(r["pages"], 1)

    def test_not_a_pdf_is_rejected(self):
        self.assertEqual(self.run_on(b"hello, this is text named .pdf")["verdict"], "REJECT")

    def test_encrypted_is_rejected(self):
        r = self.run_on(pdf(b"1 0 obj <</Type /Page>> endobj\ntrailer <</Encrypt 5 0 R>>"))
        self.assertEqual(r["verdict"], "REJECT")
        self.assertTrue(any("encrypted" in p for p in r["problems"]))

    def test_oversize_is_rejected(self):
        r = self.run_on(pdf(b"1 0 obj <</Type /Page>> endobj\n" + b"0" * (pf.MAX_BYTES + 1)))
        self.assertTrue(any("larger than" in p for p in r["problems"]))

    def test_javascript_hidden_in_a_compressed_object_stream_needs_review(self):
        hidden = zlib.compress(b"<</Type /Catalog /OpenAction <</S /JavaScript /JS (app.alert(1))>>>>")
        r = self.run_on(pdf(b"2 0 obj <</Type /ObjStm /Filter /FlateDecode>>\nstream\n" + hidden + b"\nendstream\nendobj"))
        self.assertEqual(r["verdict"], "REVIEW")
        self.assertTrue(any("JavaScript" in x for x in r["review"]))
        self.assertTrue(any("action on open" in x for x in r["review"]))

    def test_embedded_file_and_forms_need_review(self):
        r = self.run_on(pdf(b"1 0 obj <</Type /Page>> endobj\n3 0 obj <</Type /EmbeddedFile>> endobj\n4 0 obj <</AcroForm 5 0 R>> endobj"))
        self.assertEqual(r["verdict"], "REVIEW")
        self.assertEqual(len([x for x in r["review"] if "embedded file" in x or "form" in x]), 2)

    def test_non_embedded_font_needs_review(self):
        r = self.run_on(pdf(b"1 0 obj <</Type /Page>> endobj\n2 0 obj <</Type /Font /BaseFont /Helvetica>> endobj"))
        self.assertEqual(r["verdict"], "REVIEW")
        self.assertEqual(r["fonts"], {"font_objects": 1, "embedded_programs": 0})

    def test_exit_code_is_nonzero_only_on_reject(self):
        self.assertEqual(pf.main([str(FIXTURES / "synthetic-jpeg.pdf")]), 0)
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "bad.pdf"
            bad.write_bytes(b"not a pdf")
            self.assertEqual(pf.main([str(bad)]), 1)


if __name__ == "__main__":
    unittest.main()
