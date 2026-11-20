"""Integrity controls: legitimate email reversal only; unrelated modifications stay detectable."""
from pathlib import Path
import unittest
from integrity_normalize import normalize_email_only


def encode(value, key=89):
    return bytes([key, *(ord(c) ^ key for c in value)]).hex()


def obfuscate(value):
    encoded = encode(value)
    return f'<a href="/cdn-cgi/l/email-protection#{encoded}"><span class="__cf_email__" data-cfemail="{encoded}">[email&#160;protected]</span></a>'


class EmailOnlyIntegrityTests(unittest.TestCase):
    def test_established_email_and_decoder_reversal(self):
        value = 'financepsuguide@gmail.com'
        raw = (obfuscate(value) + '<script data-cfasync="false" src="/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js"></script>').encode()
        self.assertEqual(normalize_email_only(raw), f'<a href="mailto:{value}">{value}</a>'.encode())

    def test_disagreeing_encoded_values_fail_closed(self):
        raw = obfuscate('financepsuguide@gmail.com').replace('data-cfemail="'+encode('financepsuguide@gmail.com'), 'data-cfemail="'+encode('other@example.test'))
        with self.assertRaises(ValueError): normalize_email_only(raw.encode())

    def test_analytics_beacon_is_never_normalized_away(self):
        original = b'<body>Approved content</body>'
        beacon = b'<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/example" data-cf-beacon=\'{"token":"public-site-id"}\'></script>'
        changed = original.replace(b'</body>', beacon + b'</body>')
        self.assertEqual(normalize_email_only(changed), changed)
        self.assertNotEqual(normalize_email_only(changed), original)

    def test_unrelated_text_attribute_and_script_changes_stay_detectable(self):
        original = b'<main id="main">Approved copy</main>'
        for changed in [original.replace(b'Approved', b'Altered'), original.replace(b'id="main"', b'id="changed"'), original+b'<script src="/unexpected.js"></script>']:
            self.assertEqual(normalize_email_only(changed), changed)
            self.assertNotEqual(normalize_email_only(changed), original)

    def test_captured_production_incident_remains_failure(self):
        p = Path(__file__).parent/'evidence/integrity'
        approved = (p/'approved-git.html').read_bytes()
        self.assertEqual((p/'local-build.html').read_bytes(), approved)
        self.assertEqual(normalize_email_only((p/'immutable-raw.html').read_bytes()), approved)
        self.assertNotEqual(normalize_email_only((p/'custom-raw.html').read_bytes()), approved)
        self.assertIn(b'static.cloudflareinsights.com/beacon.min.js/', normalize_email_only((p/'custom-raw.html').read_bytes()))


if __name__=='__main__': unittest.main()
