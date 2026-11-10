import tempfile
import unittest
from pathlib import Path
from preflight import EVIDENCE, evidence_ok, scope_ok


class ReleaseControls(unittest.TestCase):
    def test_scope_fails_closed(self):
        self.assertTrue(scope_ok(['serverless/lib/razorpay-reconcile.js', '.github/scripts/reconcile-alert.sh']))
        for path in ['serverless/public/index.html', 'serverless/wrangler.toml', 'serverless/lib/auth-proxy.js',
                     'serverless/db/migrations/0026_auth0.sql', 'serverless/public/admin/model.js']:
            self.assertFalse(scope_ok(['serverless/lib/razorpay-reconcile.js', path]))
        self.assertFalse(scope_ok([]))

    def test_absent_incomplete_or_failed_evidence_refuses(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            self.assertFalse(evidence_ok(p))
            for name, needles in EVIDENCE.items():
                (p / name).write_text('\n'.join(needles))
            self.assertTrue(evidence_ok(p))
            (p / 'verify-nb.txt').unlink()
            self.assertFalse(evidence_ok(p))
            (p / 'verify-nb.txt').write_text('\n'.join(EVIDENCE['verify-nb.txt']))
            (p / 'verify-wallet.txt').write_text('summary: 0 FAIL\nPASS the order is verified\nFAIL another student is still refused')
            self.assertFalse(evidence_ok(p))
            (p / 'verify-wallet.txt').write_text('summary: 0 FAIL')
            self.assertFalse(evidence_ok(p))


if __name__ == '__main__':
    unittest.main()
