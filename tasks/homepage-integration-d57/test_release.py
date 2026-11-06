"""Offline self-check for the homepage guard's path boundary; no services or deployment."""
import unittest
from unittest.mock import patch
from release import scope_ok, statuses_ok, candidate_clean

class ScopeTests(unittest.TestCase):
    def test_homepage_paths(self):
        self.assertTrue(scope_ok(['serverless/public/index.html', 'tasks/homepage-integration-d57/README.md']))
    def test_sensitive_paths_refused(self):
        for path in ['serverless/public/admin/ui/students.js', 'serverless/public/static/js/psu-auth.js',
                     'serverless/lib/checkout.js', 'serverless/db/migrations/0025_payment_reconcile.sql',
                     'serverless/wrangler.toml', 'serverless/package.json', '.github/workflows/serverless-ci.yml']:
            with self.subTest(path=path):
                self.assertFalse(scope_ok(['serverless/public/index.html', path]))
    def test_empty_refused(self):
        self.assertFalse(scope_ok([]))

    def test_rename_and_deletion_refused(self):
        self.assertTrue(statuses_ok(['A\ttasks/homepage-integration-d57/README.md', 'M\tserverless/public/index.html']))
        for line in ['D\tserverless/public/static/js/psu-auth.js', 'R100\tserverless/public/static/js/psu-auth.js\ttasks/homepage-option-b/copied.js']:
            self.assertFalse(statuses_ok([line]))
    def test_deploy_revalidation_refuses_edited_tree_or_new_head(self):
        with patch('release.git', side_effect=['expected', '']):
            self.assertTrue(candidate_clean('expected'))
        with patch('release.git', side_effect=['expected', ' M serverless/public/index.html']):
            self.assertFalse(candidate_clean('expected'))
        with patch('release.git', return_value='changed'):
            self.assertFalse(candidate_clean('expected'))

if __name__ == '__main__':
    unittest.main()
