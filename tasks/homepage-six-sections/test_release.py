"""Offline guard tests; never access services, production or a database."""
import unittest
from unittest.mock import patch
from release import scope_ok, statuses_ok, candidate_clean, tests_ok

class GuardTests(unittest.TestCase):
    def test_homepage_paths(self):
        self.assertTrue(scope_ok(['serverless/public/index.html', 'serverless/test/admin-model.test.js',
                                  'tasks/homepage-six-sections/README.md']))

    def test_sensitive_paths_refused(self):
        for path in ['serverless/public/admin/ui/students.js', 'serverless/public/static/js/psu-auth.js',
                     'serverless/lib/checkout.js', 'serverless/db/migrations/0025_payment_reconcile.sql',
                     'serverless/wrangler.toml', 'serverless/package.json', '.github/workflows/serverless-ci.yml',
                     'tasks/homepage-integration-d57/release.py']:
            with self.subTest(path=path):
                self.assertFalse(scope_ok(['serverless/public/index.html', path]))

    def test_empty_scope_refused(self):
        self.assertFalse(scope_ok([]))

    def test_rename_and_deletion_refused(self):
        self.assertTrue(statuses_ok(['A\ttasks/homepage-six-sections/README.md', 'M\tserverless/public/index.html']))
        for line in ['D\tserverless/public/static/js/psu-auth.js',
                     'R100\tserverless/public/static/js/psu-auth.js\ttasks/homepage-six-sections/copied.js']:
            self.assertFalse(statuses_ok([line]))

    def test_deploy_revalidation_refuses_edited_tree_or_new_head(self):
        with patch('release.git', side_effect=['expected', '']):
            self.assertTrue(candidate_clean('expected'))
        with patch('release.git', side_effect=['expected', ' M serverless/public/index.html']):
            self.assertFalse(candidate_clean('expected'))
        with patch('release.git', return_value='changed'):
            self.assertFalse(candidate_clean('expected'))

    def report(self, **changes):
        return dict(success=True, numFailedTests=0, numFailedTestSuites=0, numPassedTests=1101, **changes)

    def test_success_is_independent_of_test_count(self):
        for count in [1, 1101, 1102, 1200]:
            report = self.report()
            report['numPassedTests'] = count
            self.assertTrue(tests_ok(report, 0))

    def test_failed_tests_suites_or_missing_verification_refused(self):
        for changes in [{'success': False}, {'numFailedTests': 1}, {'numFailedTestSuites': 1}, {'numPassedTests': 0}]:
            report = self.report()
            report.update(changes)
            self.assertFalse(tests_ok(report, 0))
        self.assertFalse(tests_ok({}, 0))

    def test_unhandled_errors_and_nonzero_exit_refused(self):
        self.assertFalse(tests_ok(self.report(), 1))  # Vitest JSON can say success while a global error makes exit 1.
        self.assertFalse(tests_ok(self.report(numUnhandledErrors=1), 0))
        self.assertFalse(tests_ok(self.report(unhandledErrors=[{'message': 'rejection'}]), 0))

if __name__ == '__main__':
    unittest.main()
