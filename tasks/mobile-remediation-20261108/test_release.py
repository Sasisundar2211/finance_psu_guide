"""Offline remediation gate controls: no network, credentials or database writes."""
from copy import deepcopy
import unittest
from unittest.mock import patch
from release import (cms_banner_only_ok, ASSETS, BASE, FAILED, ORIGINALS, ROLLBACK, RUNTIME, authorize,
                     candidate_clean, evidence_ok, html_integrity_ok, originals_ok,
                     production_ok, scope_ok, statuses_ok, tests_ok)


class RemediationGuardTests(unittest.TestCase):
    def test_cms_model_only_banner_metadata_can_change(self):
        old = "prefix image: '/static/img/site/hero-art-800.jpg' size: '962 × 768 pixels (the picture beside the banner text)' suffix"
        new = old.replace('hero-art-800.jpg', 'hero-art-full-800.jpg').replace('962 × 768 pixels (the picture beside the banner text)', '2048 × 768 pixels (the full original banner)')
        self.assertTrue(cms_banner_only_ok(old, new))
        self.assertFalse(cms_banner_only_ok(old, new + ' changed authorization'))
        self.assertFalse(cms_banner_only_ok(old, old))

    def evidence(self):
        return {'candidate': 'new', 'source_sha256': {p: 'hash' for p in RUNTIME},
                'browser': {'failed': 0, 'passed': 1, 'widths': [320, 375, 768, 1440, 1920],
                            'themes': ['light', 'dark'], 'enlarged_text': True,
                            'keyboard': True, 'touch_targets': True, 'wcag_aa': True},
                'audit': {'unresolved': 0, 'generic_counts': {'FAIL': 1, 'WARN': 0},
                          'exceptions': [{'rule': 'natural-flow', 'disposition': 'documented-exception',
                                          'reason': 'Fixed screen height must not clip approved copy.'}]},
                'routes': {'failed': 0, 'passed': 1, 'signup': 'unchanged-handler-tests-and-public-route',
                           'course_access': 'unchanged-authorization-tests-and-anonymous-denial'},
                'images': {'failed': 0, 'passed': 1, 'originals_verified': True,
                           'all_four_cards_visible': True, 'uncropped': True, 'loading': True,
                           'performance': True, 'provenance': True},
                'integrity': {'failed': 0, 'passed': 1, 'strict_email_only': True, 'negative_controls': True}}

    def test_separate_baseline_rollback_and_failed_candidate(self):
        self.assertEqual(BASE, '93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830')
        self.assertEqual(ROLLBACK, '59b06198-ec10-4f55-9614-2d7cce1516a1')
        self.assertEqual(FAILED, '54542d46dc6425f47a68e80e5110544450d0c768')
        e = self.evidence()
        self.assertTrue(evidence_ok(e, 'new', e['source_sha256']))
        for sha in [FAILED, BASE]:
            e['candidate'] = sha
            self.assertFalse(evidence_ok(e, sha, e['source_sha256']))

    def test_only_exact_reviewed_assets_and_ui_scope(self):
        self.assertTrue(scope_ok(list(RUNTIME) + ['serverless/test/site-content.test.js', 'serverless/test/home-content.test.js',
                                                'serverless/test/design-system.test.js', 'tasks/lessons.md',
                                                'tasks/mobile-remediation-20261108/README.md']))
        for p in RUNTIME:
            self.assertFalse(scope_ok(list(RUNTIME - {p})))
        for p in ['serverless/public/static/img/site/arbitrary.webp', 'serverless/public/static/img/site/mock-tests-480.webp',
                  'serverless/design/client-assets/images/3_PSU Finance Model Question Sets.png',
                  'serverless/functions/api/auth/new.js', 'serverless/lib/auth-proxy.js', 'serverless/lib/checkout.js',
                  'serverless/public/admin/ui/students.js', 'serverless/db/migrations/0025_payment_reconcile.sql',
                  'serverless/wrangler.toml', 'serverless/package-lock.json', '.github/workflows/serverless-ci.yml',
                  'tasks/homepage-six-sections/release.py', 'tasks/mobile-remediation-20261108-escape/release.py']:
            with self.subTest(p=p):
                self.assertFalse(scope_ok(list(RUNTIME) + [p]))
        self.assertEqual(len(ASSETS), 7)

    def test_no_rename_delete_or_dirty_candidate(self):
        self.assertTrue(statuses_ok(['M\tfile', 'A\tfile']))
        self.assertFalse(statuses_ok([]))
        for code in ['D', 'R100', 'C100', 'T', 'U']:
            self.assertFalse(statuses_ok([code + '\tfile']))
        for values, expected in [(['new', ''], True), (['new', ' M file'], False), (['other'], False)]:
            with patch('release.git', side_effect=values):
                self.assertEqual(candidate_clean('new'), expected)

    def test_failed_missing_or_unhandled_test_evidence_is_refused(self):
        report = dict(success=True, numPassedTests=1, numFailedTests=0, numFailedTestSuites=0)
        self.assertTrue(tests_ok(report, 0))
        self.assertFalse(tests_ok(report, 1))
        self.assertFalse(tests_ok({}, 0))
        for key, value in [('success', False), ('numPassedTests', 0), ('numFailedTests', 1),
                           ('numFailedTestSuites', 1), ('numUnhandledErrors', 1), ('unhandledErrors', [{}])]:
            changed = dict(report, **{key: value})
            self.assertFalse(tests_ok(changed, 0))

    def test_image_integrity_browser_and_audit_evidence_required(self):
        e = self.evidence()
        mutations = [(['candidate'], 'other'), (['source_sha256'], {}), (['browser', 'failed'], 1),
                     (['browser', 'widths'], [375]), (['browser', 'themes'], ['light']),
                     (['browser', 'keyboard'], False), (['browser', 'enlarged_text'], False),
                     (['browser', 'touch_targets'], False), (['browser', 'wcag_aa'], False),
                     (['audit', 'unresolved'], 1), (['audit', 'exceptions'], [{'rule': 'silently-waived'}]),
                     (['routes', 'failed'], 1), (['routes', 'course_access'], 'mock-success'),
                     (['images'], {}), (['images', 'failed'], 1), (['images', 'all_four_cards_visible'], False),
                     (['images', 'originals_verified'], False), (['images', 'uncropped'], False),
                     (['images', 'provenance'], False), (['images', 'loading'], False),
                     (['images', 'performance'], False), (['integrity'], {}),
                     (['integrity', 'strict_email_only'], False), (['integrity', 'negative_controls'], False)]
        for keys, value in mutations:
            changed = deepcopy(e)
            target = changed
            for key in keys[:-1]:
                target = target[key]
            target[keys[-1]] = value
            with self.subTest(keys=keys):
                self.assertFalse(evidence_ok(changed, 'new', e['source_sha256']))

    def test_exact_original_sources_and_full_aspect_ratios(self):
        manifest = {slug: dict(zip(['source', 'sha256', 'width', 'height'], value))
                    for slug, value in ORIGINALS.items()}
        self.assertTrue(originals_ok(manifest))
        for slug in manifest:
            for key in ['source', 'sha256', 'width', 'height']:
                changed = deepcopy(manifest)
                changed[slug][key] = 'substitute' if key in ['source', 'sha256'] else 1
                self.assertFalse(originals_ok(changed))
        changed = deepcopy(manifest)
        changed['hero-art']['width'] = 962
        self.assertFalse(originals_ok(changed))

    def test_canonical_accepted_rollback_is_required_not_latest_unaccepted(self):
        project = {'canonical_deployment': {'id': ROLLBACK}, 'deployment_configs': {'production': {
            'env_vars': {'RAZORPAY_ALLOW_LIVE': {'type': 'plain_text', 'value': 'false'}}}}}
        record = {'id': ROLLBACK, 'environment': 'production', 'deployment_trigger': {'metadata': {'commit_hash': BASE}},
                  'latest_stage': {'status': 'success'}}
        self.assertTrue(production_ok(project, record))
        for key, value in [('id', 'unaccepted'), ('environment', 'preview'), ('latest_stage', {'status': 'failure'}),
                           ('deployment_trigger', {'metadata': {'commit_hash': FAILED}})]:
            self.assertFalse(production_ok(project, dict(record, **{key: value})))
        changed = deepcopy(project)
        changed['canonical_deployment']['id'] = '3b933555-2425-45ac-9b98-10d0dfcc016e'
        self.assertFalse(production_ok(changed, record))
        changed = deepcopy(project)
        changed['deployment_configs']['production']['env_vars']['RAZORPAY_ALLOW_LIVE']['value'] = 'true'
        self.assertFalse(production_ok(changed, record))

    def test_unexpected_beacon_and_other_html_modification_are_never_normalized_away(self):
        expected = b'<html><body>approved</body></html>'
        self.assertTrue(html_integrity_ok(expected, expected))
        for injected in [b'<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>',
                         b'<script>alert(1)</script>', b'<p>changed content</p>']:
            self.assertFalse(html_integrity_ok(expected.replace(b'</body>', injected + b'</body>'), expected))

    def test_old_or_wrong_owner_phrase_cannot_authorize_new_deployment(self):
        for phrase in ['yes', 'DEPLOY MOBILE HOMEPAGE new TO PRODUCTION', 'DEPLOY IMAGE-LED REMEDIATION other TO PRODUCTION']:
            with patch('builtins.input', return_value=phrase):
                with self.assertRaisesRegex(RuntimeError, 'REFUSED'):
                    authorize('new')
        with patch('builtins.input', return_value='DEPLOY IMAGE-LED REMEDIATION new TO PRODUCTION'):
            authorize('new')


if __name__ == '__main__':
    unittest.main()
