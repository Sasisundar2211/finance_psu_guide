"""Image-led remediation release guard; the failed mobile SHA is never deployable. Default is check/build only; never migrates a database."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.request

from integrity_normalize import normalize_email_only

ROOT = Path(__file__).resolve().parents[2]
TOOLS = Path.home() / 'Desktop/finance-psu-handover/tools'
BASE = '93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830'
ROLLBACK = '59b06198-ec10-4f55-9614-2d7cce1516a1'
FAILED = '54542d46dc6425f47a68e80e5110544450d0c768'
PIN = TOOLS / 'mobile-remediation-20261108/CANDIDATE_SHA'
PYTHON = str(TOOLS / 'venv/bin/python')
DATA = 'https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1'
IMAGE_ROOT = 'serverless/public/static/img/site/'
ASSETS = {IMAGE_ROOT + name for name in ('hero-art-full-480.webp', 'hero-art-full-800.webp', 'hero-art-full-800.jpg',
          'hero-art-full-962.webp', 'hero-art-full-1440.webp', 'hero-art-full-2048.webp', 'manifest.json')}
RUNTIME = {'serverless/public/index.html', 'serverless/public/static/css/home-mobile.css',
           'serverless/scripts/build-pages.mjs', 'serverless/scripts/optimize_client_images.py', 'serverless/public/admin/model.js'} | ASSETS
ALLOWED = RUNTIME | {'serverless/test/site-content.test.js', 'serverless/test/home-content.test.js',
                     'serverless/test/design-system.test.js', 'serverless/scripts/test_mobile_remediation.py', 'tasks/todo.md', 'tasks/lessons.md'}
HISTORY = ('tasks/mobile-first-20261108/', 'tasks/mobile-first-release-20261108/')
EVIDENCE_DIRS = HISTORY + ('tasks/mobile-remediation-20261108/',)
WIDTHS = {320, 375, 768, 1440, 1920}
ORIGINALS = {
    'hero-art': ('Finance PSU Guide_ Homepage Banner.png', '060adb8531b53c079fe2f6d4a997211a34ff463f708426bd6d20d57c825e4004', 2048, 768),
    'model-question-sets': ('3_PSU Finance Model Question Sets.png', '2b92d79af611ff2b47df6a12e349c5d6ca1b6f8936b623ba267a05b980d2f6d8', 1672, 941),
    'previous-papers': ('1_130+ PSU Finance Previous Papers.png', '6b5b750e0b648c428de1f231ad688346b9149130b00050808749d131914a158c', 1672, 941),
    'study-bundle': ('2_Finance PSU Guide_ Complete Study Bundle.png', '062e92f2111d42db1d690a07125228fbe03e29d096de37255becad71d49af6ec', 1672, 941),
    'mock-tests': ('4_PSU Exam Mock Test Mastery.png', 'c18cb9934a6cecc391b4597f9c440aec51e4cb1ddb520e0dba36b1bcf9461801', 1672, 941),
    'prepare-for-success': ('Finance PSU Guide_ Prepare for Success.png', '4d8866732137940a2690c2997236b1f205601a86c54ea945c016a9220ee5aa01', 1774, 887),
}



def require(ok, message):
    if not ok:
        raise RuntimeError('REFUSED: ' + message)
    print('PASS ' + message, flush=True)


def run(args, cwd=ROOT, env=None):
    return subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, check=True).stdout.strip()


def git(*args):
    return run(['git', *args])


def cms_banner_only_ok(before, after):
    old_image = "image: '/static/img/site/hero-art-800.jpg'"
    old_size = "size: '962 × 768 pixels (the picture beside the banner text)'"
    return (before.count(old_image) == 1 and before.count(old_size) == 1
            and after == before.replace(old_image, "image: '/static/img/site/hero-art-full-800.jpg'")
                               .replace(old_size, "size: '2048 × 768 pixels (the full original banner)'"))


def scope_ok(paths):
    return RUNTIME <= set(paths) and all(p in ALLOWED or p.startswith(EVIDENCE_DIRS) for p in paths)


def statuses_ok(lines):
    return bool(lines) and all(line.split('\t')[0] in {'A', 'M'} for line in lines)


def tests_ok(report, exit_code):
    return (exit_code == 0 and report.get('success') is True and report.get('numPassedTests', 0) > 0
            and report.get('numFailedTests') == 0 and report.get('numFailedTestSuites') == 0
            and not report.get('numUnhandledErrors', 0) and not report.get('unhandledErrors', []))


def candidate_clean(sha):
    return git('rev-parse', 'HEAD') == sha and not git('status', '--porcelain')


def authorize(sha):
    phrase = f'DEPLOY IMAGE-LED REMEDIATION {sha} TO PRODUCTION'
    require(input(f'Type exactly {phrase!r}: ') == phrase, 'separate exact owner deployment authorization')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def source_hashes():
    return {p: digest(ROOT / p) for p in sorted(RUNTIME)}


def evidence_ok(evidence, sha, hashes):
    browser, audit, routes, images, integrity = (evidence.get(k, {}) for k in ('browser', 'audit', 'routes', 'images', 'integrity'))
    exceptions = audit.get('exceptions')
    return (sha not in {FAILED, BASE} and evidence.get('candidate') == sha and evidence.get('source_sha256') == hashes
            and set(hashes) == RUNTIME
            and browser.get('failed') == 0 and browser.get('passed', 0) > 0
            and WIDTHS <= set(browser.get('widths', []))
            and {'light', 'dark'} <= set(browser.get('themes', []))
            and all(browser.get(k) is True for k in ('enlarged_text', 'keyboard', 'touch_targets', 'wcag_aa'))
            and audit.get('unresolved') == 0 and isinstance(exceptions, list)
            and all(isinstance(e, dict) and bool(e.get('rule')) and bool(e.get('reason'))
                    and e.get('disposition') in {'resolved', 'documented-exception'} for e in exceptions)
            and routes.get('failed') == 0 and routes.get('passed', 0) > 0
            and routes.get('signup') == 'unchanged-handler-tests-and-public-route'
            and routes.get('course_access') == 'unchanged-authorization-tests-and-anonymous-denial'
            and images.get('failed') == 0 and images.get('passed', 0) > 0
            and all(images.get(k) is True for k in ('originals_verified', 'all_four_cards_visible', 'uncropped', 'loading', 'performance', 'provenance'))
            and integrity.get('failed') == 0 and integrity.get('passed', 0) > 0
            and integrity.get('strict_email_only') is True and integrity.get('negative_controls') is True)


def production_ok(project, record):
    flag = (project.get('deployment_configs', {}).get('production', {}).get('env_vars', {}) or {}).get('RAZORPAY_ALLOW_LIVE', {})
    return ((project.get('canonical_deployment') or {}).get('id') == ROLLBACK
            and record.get('id') == ROLLBACK and record.get('environment') == 'production'
            and (record.get('deployment_trigger') or {}).get('metadata', {}).get('commit_hash') == BASE
            and (record.get('latest_stage') or {}).get('status') == 'success'
            and flag.get('type') == 'plain_text' and flag.get('value') == 'false')


def html_integrity_ok(served, expected):
    return normalize_email_only(served) == expected


def originals_ok(manifest):
    return set(manifest) == set(ORIGINALS) and all(
        (manifest[slug].get('source'), manifest[slug].get('sha256'), manifest[slug].get('width'), manifest[slug].get('height')) == original
        for slug, original in ORIGINALS.items())


def current_production():
    # Canonical pointer, not the newest deployment record: a rollback promotes an existing deployment.
    who = run(['npx', 'wrangler', 'whoami'], TOOLS.parent / 'd57-d60/serverless')
    account = re.search(r'\b[0-9a-f]{32}\b', who)
    cfg = Path.home() / 'Library/Preferences/.wrangler/config/default.toml'
    token = re.search(r'oauth_token\s*=\s*"([^"]+)"', cfg.read_text())
    require(account is not None and token is not None, 'existing operator identity available without exposing credentials')
    prefix = f'https://api.cloudflare.com/client/v4/accounts/{account.group()}/pages/projects/finance-psu-guide'
    def get_json(url):
        req = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + token.group(1)}, method='GET')
        with urllib.request.urlopen(req, timeout=30) as response:
            result = json.load(response)
        require(result.get('success') is True, 'Cloudflare metadata GET succeeded')
        return result['result']
    project = get_json(prefix)
    record = get_json(prefix + '/deployments/' + ROLLBACK)
    require(production_ok(project, record), 'canonical production is exact accepted rollback UUID/source and LIVE=false')
    expected = subprocess.check_output(['git', 'show', BASE + ':serverless/public/index.html'], cwd=ROOT)
    for label, url in [('immutable accepted deployment', 'https://59b06198.finance-psu-guide.pages.dev/'),
                       ('custom production domain', 'https://financepsuguide.com/')]:
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (remediation-source-integrity)'}, method='GET')
        with urllib.request.urlopen(req, timeout=30) as response:
            body = response.read()
            require(response.status == 200, label + ' GET answers 200')
        require(html_integrity_ok(body, expected), label + ' exact HTML after email-only normalization; injected beacon is not waived')


def operational_gates(wrangler):
    current_production()
    ledger = run([PYTHON, '-B', 'neon_prod.py', '--production', 'plan'],
                 TOOLS.parent / 'd57-d60/serverless/scripts')
    require(ledger.splitlines()[-1] == 'applied: 23; pending: 0', 'read-only production ledger: 23 applied, 0 pending')
    names_output = run(wrangler + ['pages', 'secret', 'list', '--project-name', 'finance-psu-guide', '--env', 'production'],
                       ROOT / 'serverless')
    names = re.findall(r'^\s*- ([A-Z0-9_]+):', names_output, re.M)
    plans = run([PYTHON, '-B', str(TOOLS / 'd48-release/prod_plans_count.py')]).splitlines()[-1]
    bindings = (ROOT / 'serverless/wrangler.toml').read_text().split('[vars]', 1)[1]
    print(run(['bash', '-c', 'source "$1"; secret_names_gate "$2" && live_off_toml_gate "$3" && no_plans_gate "$4"',
               'mobile-gates', str(TOOLS / 'd55-release/lib_gates.sh'), ' '.join(names), bindings, plans]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate', required=True)
    parser.add_argument('--evidence', required=True, type=Path, help='external exact-source browser/route/audit manifest')
    parser.add_argument('--deploy', action='store_true')
    args = parser.parse_args()
    sha, evidence_path = args.candidate, args.evidence.resolve()
    require(bool(re.fullmatch('[0-9a-f]{40}', sha)) and sha not in {FAILED, BASE} and candidate_clean(sha), 'new candidate HEAD, never failed SHA, and clean worktree')
    require(PIN.is_file() and PIN.read_text().strip() == sha, 'separate reviewed mobile candidate pin (not deployment authorization)')
    require(ROOT not in evidence_path.parents and evidence_path.is_file(), 'release evidence is external to immutable candidate tree')
    evidence_digest = digest(evidence_path)
    evidence = json.loads(evidence_path.read_text())
    require(evidence_ok(evidence, sha, source_hashes()), 'exact-source browser, original-image, integrity, route and explicitly dispositioned audit evidence')
    print('LIMIT: signup is unchanged-handler/public-route verification; no hosted account was created. '
          'Course evidence combines unchanged authorization tests and anonymous denial.')
    print('GENERIC AUDIT (not relabeled PASS): ' + json.dumps(evidence['audit'].get('generic_counts', 'see reviewed raw audit report')))
    for item in evidence['audit']['exceptions']:
        print(f"AUDIT {item['disposition']}: {item['rule']}: {item['reason']}")
    run(['git', 'merge-base', '--is-ancestor', BASE, sha])
    changes = git('diff', '--no-renames', '--name-only', BASE, sha).splitlines()
    require(scope_ok(changes), 'only reviewed image-led UI, exact asset/compiler, client-contract test and preparation paths changed')
    require(statuses_ok(git('diff', '--no-renames', '--name-status', BASE, sha).splitlines()), 'no deletion, rename or copy')
    # A complete allowlist makes every other tracked file byte-identical, including the old release guards.
    require(cms_banner_only_ok(subprocess.check_output(['git', 'show', BASE + ':serverless/public/admin/model.js'], cwd=ROOT, text=True), (ROOT / 'serverless/public/admin/model.js').read_text()), 'CMS model changes only full-banner image URL and dimensions; all directory/auth code unchanged')
    protected = [p for p in git('ls-tree', '-r', '--name-only', BASE).splitlines() if p not in ALLOWED and not p.startswith(EVIDENCE_DIRS)]
    require(not git('diff', BASE, sha, '--', *protected),
            'all other tracked files unchanged: D61 directory, auth/D62, payments/D59, SQL, bindings, dependencies and legacy pins')
    require(not git('ls-tree', '-r', '--name-only', sha, 'serverless/db/migrations/0025_payment_reconcile.sql'), 'D59 migration 0025 absent')
    require(not git('diff', FAILED, sha, '--', *HISTORY), 'failed-candidate audit/test evidence retained byte-for-byte')
    run(['git', 'diff', '--check', BASE, sha])
    ci = json.loads(run(['gh', 'run', 'list', '--repo', 'Sasisundar2211/finance_psu_guide', '--commit', sha,
                         '--workflow', 'serverless-ci', '--json', 'conclusion,url,headSha']))
    passed = [r for r in ci if r['conclusion'] == 'success' and r['headSha'] == sha]
    require(bool(passed), 'successful serverless-ci on exact candidate SHA (JS, throwaway SQL and tooling)')
    print('CI: ' + passed[0]['url'])
    install = Path(tempfile.mkdtemp(prefix='psu-image-remediation-dependencies-'))
    for file in ('package.json', 'package-lock.json'):
        shutil.copyfile(ROOT / 'serverless' / file, install / file)
    run(['npm', 'ci', '--no-audit', '--no-fund'], install)
    node_modules = install / 'node_modules'
    wrangler = ['node', str(node_modules / 'wrangler/bin/wrangler.js')]
    print('PASS fresh npm ci from unchanged accepted lockfile')
    operational_gates(wrangler)
    audit = json.loads(run(['npm', 'audit', '--omit=dev', '--json'], install))
    require(audit['metadata']['vulnerabilities']['total'] == 0, 'production dependency audit: zero vulnerabilities')
    logs = Path(tempfile.mkdtemp(prefix='psu-image-remediation-preflight-'))
    test_report = logs / 'vitest.json'
    tests = subprocess.run(['node', str(node_modules / 'vitest/vitest.mjs'), 'run', '--reporter=json',
                            '--outputFile=' + str(test_report)], cwd=ROOT / 'serverless', capture_output=True, text=True)
    (logs / 'vitest.log').write_text(tests.stdout + tests.stderr)
    require(test_report.is_file() and tests_ok(json.loads(test_report.read_text()), tests.returncode),
            'complete JS suite: zero failures/unhandled errors and successful exit')
    print(f"PASS {json.loads(test_report.read_text())['numPassedTests']} JS tests; no fixed-count assertion")
    run([PYTHON, '-B', '-m', 'unittest', 'discover', '-s', 'tasks/mobile-remediation-20261108', '-p', 'test_*.py'])
    print('PASS remediation release and strict normalization negative controls')
    run([PYTHON, '-B', 'scripts/optimize_client_images.py', '--check'], ROOT / 'serverless')
    print('PASS exact original-image optimizer check; all declared derivatives match originals')
    manifest = json.loads((ROOT / (IMAGE_ROOT + 'manifest.json')).read_text())
    require(originals_ok(manifest), 'six exact original client images, full original aspect ratios and associations are retained')
    env = dict(os.environ, PUBLIC_NEON_DATA_API_URL=DATA)
    env.pop('PUBLIC_ANALYTICS_COLLECTION', None)
    env.pop('PSU_ALLOW_EMPTY_CONFIG', None)
    run(['npm', 'run', 'build'], ROOT / 'serverless', env)
    run(['node', 'scripts/build-pages.mjs', '--check'], ROOT / 'serverless')
    public = ROOT / 'serverless/public'
    config, headers = ((public / p).read_text() for p in ('static/js/config.js', '_headers'))
    require(DATA in config and '"analyticsCollection":false' in config, 'production public API configuration; analytics off')
    require(f"connect-src 'self' {DATA.rsplit('/neondb', 1)[0]}" in headers
            and not re.search('unsafe-inline|unsafe-eval|cloudflareinsights', headers)
            and headers.count('Cache-Control: public') == 6, 'accepted production CSP and six public cache rules')
    html = (public / 'index.html').read_text()
    heading = re.search(r'<h1\b[^>]*>(.*?)</h1>', html, re.S)
    text = ' '.join(re.sub('<[^>]+>', ' ', heading.group(1)).split()) if heading else ''
    require(text == 'Pass Your PSU Finance Exam Faster.' and 'Try Free AAI Question Sets' in html
            and 'hero-art-full-800.jpg' in html and html.count('data-hero-text=') == 9
            and not re.search(r'<picture[^>]*\bhidden', html),
            'approved headline, free AAI CTA, visible required artwork and nine CMS slots')
    require('--psu-blue: #1a3f86' in (public / 'static/css/site.css').read_text(), 'unchanged D60 blue-and-white base palette')
    for path in public.rglob('*'):
        if path.is_file() and path.suffix in {'.html', '.js', '.css'}:
            require_no = re.search(r'ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide|rzp_(?:test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_|MSG91_AUTH_KEY=', path.read_text(errors='ignore'))
            if require_no:
                raise RuntimeError('REFUSED: dev endpoint or secret-looking value in ' + str(path.relative_to(ROOT)))
    require(candidate_clean(sha) and source_hashes() == evidence['source_sha256'], 'build preserves exact candidate and tested runtime bytes')
    fingerprint = {str(p.relative_to(public)): digest(p) for p in public.rglob('*') if p.is_file()}
    command = wrangler + ['pages', 'deploy', 'public', '--project-name', 'finance-psu-guide', '--branch', 'main',
                         '--commit-hash', sha, '--commit-message', 'release-image-led-remediation-20261108', '--commit-dirty=false']
    print('ROLLBACK: ' + ROLLBACK)
    print('CHECK LOGS: ' + str(logs))
    print('DEPLOY COMMAND (not executed by default): ' + ' '.join(command))
    if args.deploy:
        authorize(sha)
        operational_gates(wrangler)
        require(candidate_clean(sha) and PIN.read_text().strip() == sha, 'candidate and separate pin revalidated after authorization')
        require(digest(evidence_path) == evidence_digest, 'review evidence unchanged during authorization')
        require({str(p.relative_to(public)): digest(p) for p in public.rglob('*') if p.is_file()} == fingerprint,
                'built public files unchanged during authorization')
        subprocess.run(command, cwd=ROOT / 'serverless', check=True)
    else:
        print('READY FOR SEPARATE OWNER CONFIRMATION: image-led check-only; no deployment or database write')


if __name__ == '__main__':
    main()
