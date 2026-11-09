import tempfile
import unittest
from pathlib import Path
from preflight import evidence_ok, scope_ok


class ReleaseControls(unittest.TestCase):
    def test_scope_fails_closed(self):
        self.assertTrue(scope_ok(['serverless/lib/razorpay-reconcile.js']))
        for path in ['serverless/public/index.html', 'serverless/wrangler.toml', 'serverless/lib/auth-proxy.js',
                     'serverless/db/migrations/0026_auth0.sql', 'serverless/public/admin/model.js']:
            self.assertFalse(scope_ok(['serverless/lib/razorpay-reconcile.js', path]))
        self.assertFalse(scope_ok([]))

    def test_absent_incomplete_or_failed_evidence_refuses(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            self.assertFalse(evidence_ok(p))
            (p / 'test-purchase.txt').write_text('summary: 0 FAIL')
            self.assertFalse(evidence_ok(p))
            for name in ['callback-before-webhook', 'delayed-webhook', 'repeated-webhook', 'reconcile']:
                (p / (name + '.txt')).write_text('summary: 0 FAIL')
            self.assertFalse(evidence_ok(p))
            (p / 'test-purchase.txt').write_text('summary: 0 FAIL\nPASS the order is verified\nPASS Razorpay order and payment recorded')
            self.assertTrue(evidence_ok(p))
            (p / 'reconcile.txt').write_text('summary: 1 FAIL')
            self.assertFalse(evidence_ok(p))
