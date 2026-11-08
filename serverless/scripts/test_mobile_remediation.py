"""Run the release-integrity controls in existing CI discovery; original art needs no imaging dependency."""
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]


class MobileRemediationAcceptance(unittest.TestCase):
    def test_original_client_art_hashes_dimensions_and_deliveries(self):
        manifest = json.loads((ROOT / 'serverless/public/static/img/site/manifest.json').read_text())
        self.assertEqual(len(manifest), 6)
        self.assertTrue(all(name.startswith('hero-art-full-') for group in ('webp', 'jpeg') for name in manifest['hero-art'][group].values()))
        home = (ROOT / 'serverless/public/index.html').read_text()
        self.assertNotRegex(home, r'/static/img/site/hero-art-[0-9]')
        for slug, item in manifest.items():
            with self.subTest(slug=slug):
                original = ROOT / 'serverless/design/client-assets/images' / item['source']
                data = original.read_bytes()
                self.assertEqual(hashlib.sha256(data).hexdigest(), item['sha256'])
                self.assertEqual(data[:8], b'\x89PNG\r\n\x1a\n')
                self.assertEqual(struct.unpack('>II', data[16:24]), (item['width'], item['height']))
                for variants in (item['webp'], item['jpeg']):
                    for file in variants.values():
                        self.assertTrue((ROOT / 'serverless/public/static/img/site' / file).is_file())

    def test_reviewed_release_and_incident_integrity_negative_controls(self):
        result = subprocess.run([sys.executable, '-B', '-m', 'unittest', 'discover', '-s',
                                 'tasks/mobile-remediation-20261108', '-p', 'test_*.py'],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertRegex(result.stderr, r'Ran [1-9][0-9]* tests')


if __name__ == '__main__':
    unittest.main()
