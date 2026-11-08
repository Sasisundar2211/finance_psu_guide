"""Offline negative controls only: no network, credentials or database access."""
from copy import deepcopy
import unittest
from unittest.mock import patch
from release import RUNTIME, BASE, ROLLBACK, authorize, candidate_clean, evidence_ok, scope_ok, statuses_ok, tests_ok


class MobileGuardTests(unittest.TestCase):
    def test_release_has_separate_exact_baseline_and_rollback(self):
        self.assertEqual(BASE, '93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830')
        self.assertEqual(ROLLBACK, '59b06198-ec10-4f55-9614-2d7cce1516a1')

    def test_all_three_runtime_files_required(self):
        self.assertTrue(scope_ok(list(RUNTIME) + ['serverless/test/home-mobile.test.js', 'tasks/todo.md',
                                                'tasks/mobile-first-release-20261108/README.md']))
        self.assertFalse(scope_ok([]))
        for path in RUNTIME:
            self.assertFalse(scope_ok(list(RUNTIME - {path})))

    def test_sensitive_or_legacy_files_refused(self):
        for path in ['serverless/public/static/js/psu-auth.js', 'serverless/public/admin/ui/students.js',
                     'serverless/lib/checkout.js', 'serverless/lib/auth-proxy.js', 'serverless/db/migrations/0025_payment_reconcile.sql',
                     'serverless/wrangler.toml', 'serverless/package-lock.json', '.github/workflows/serverless-ci.yml',
                     'tasks/homepage-six-sections/release.py', 'tasks/mobile-first-release-20261108-escape/test.py']:
            with self.subTest(path=path):
                self.assertFalse(scope_ok(list(RUNTIME) + [path]))

    def test_removed_renamed_copied_and_empty_changes_refused(self):
        self.assertTrue(statuses_ok(['M\tserverless/public/index.html', 'A\tserverless/public/static/css/home-mobile.css']))
        self.assertFalse(statuses_ok([]))
        for status in ['D', 'R100', 'C100', 'T', 'U']:
            self.assertFalse(statuses_ok([status + '\tserverless/public/index.html']))

    def test_candidate_changes_and_dirty_tree_refused(self):
        for outputs, expected in [(['sha', ''], True), (['sha', ' M file'], False), (['other'], False)]:
            with patch('release.git', side_effect=outputs):
                self.assertEqual(candidate_clean('sha'), expected)

    def report(self, **changes):
        return dict(success=True, numFailedTests=0, numFailedTestSuites=0, numPassedTests=1, **changes)

    def test_no_fixed_test_count_but_missing_and_failed_results_refused(self):
        for count in [1, 231, 1200]:
            report = self.report()
            report['numPassedTests'] = count
            self.assertTrue(tests_ok(report, 0))
        for key, value in [('success', False), ('numFailedTests', 1), ('numFailedTestSuites', 1),
                           ('numPassedTests', 0), ('numUnhandledErrors', 1), ('unhandledErrors', [{}])]:
            report = self.report()
            report[key] = value
            self.assertFalse(tests_ok(report, 0))
        self.assertFalse(tests_ok(self.report(), 1))
        self.assertFalse(tests_ok({}, 0))

    def evidence(self):
        return {'candidate': 'sha', 'source_sha256': {p: 'digest' for p in RUNTIME},
                'browser': {'failed': 0, 'passed': 30, 'widths': [320, 375, 768, 1440, 1920],
                            'themes': ['light', 'dark'], 'enlarged_text': True, 'keyboard': True,
                            'touch_targets': True, 'wcag_aa': True},
                'audit': {'unresolved': 0, 'exceptions': [{'rule': 'natural-height', 'disposition': 'documented-exception',
                                                         'reason': 'Approved CMS content and enlarged text must not be clipped.'}]},
                'routes': {'failed': 0, 'passed': 1, 'signup': 'unchanged-handler-tests-and-public-route',
                           'course_access': 'unchanged-authorization-tests-and-anonymous-denial'}}

    def test_exact_evidence_and_explicit_audit_disposition(self):
        evidence = self.evidence()
        hashes = evidence['source_sha256']
        self.assertTrue(evidence_ok(evidence, 'sha', hashes))
        mutations = [(['candidate'], 'other'), (['source_sha256'], {}), (['browser', 'failed'], 1),
                     (['browser', 'widths'], [375]), (['browser', 'themes'], ['light']),
                     (['browser', 'enlarged_text'], False), (['browser', 'keyboard'], False),
                     (['browser', 'touch_targets'], False), (['browser', 'wcag_aa'], False),
                     (['audit', 'unresolved'], 1), (['audit', 'exceptions'], [{'rule': 'ignored'}]),
                     (['routes', 'failed'], 1), (['routes', 'signup'], 'actual-hosted-signup'),
                     (['routes', 'course_access'], 'mock-success')]
        for keys, value in mutations:
            changed = deepcopy(evidence)
            target = changed
            for key in keys[:-1]:
                target = target[key]
            target[keys[-1]] = value
            with self.subTest(keys=keys):
                self.assertFalse(evidence_ok(changed, 'sha', hashes))

    def test_wrong_candidate_phrase_cannot_authorize_deployment(self):
        for phrase in ['yes', 'DEPLOY MOBILE HOMEPAGE other TO PRODUCTION', 'DEPLOY HOMEPAGE sha TO PRODUCTION']:
            with patch('builtins.input', return_value=phrase):
                with self.assertRaisesRegex(RuntimeError, 'REFUSED'):
                    authorize('sha')
        with patch('builtins.input', return_value='DEPLOY MOBILE HOMEPAGE sha TO PRODUCTION'):
            authorize('sha')


if __name__ == '__main__':
    unittest.main()
