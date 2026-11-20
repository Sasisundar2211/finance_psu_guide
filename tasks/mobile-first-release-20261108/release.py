"""Separate mobile-homepage release guard. Default is check/build only; never migrates a database."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
TOOLS = Path.home() / 'Desktop/finance-psu-handover/tools'
BASE = '93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830'
ROLLBACK = '59b06198-ec10-4f55-9614-2d7cce1516a1'
PIN = TOOLS / 'mobile-first-release/CANDIDATE_SHA'
PYTHON = str(TOOLS / 'venv/bin/python')
DATA = 'https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1'
RUNTIME = {'serverless/public/index.html', 'serverless/public/static/css/home-mobile.css',
           'serverless/scripts/build-pages.mjs'}
ALLOWED = RUNTIME | {'serverless/test/home-mobile.test.js', 'tasks/todo.md'}
EVIDENCE_DIRS = ('tasks/mobile-first-20261108/', 'tasks/mobile-first-release-20261108/')
WIDTHS = {320, 375, 768, 1440, 1920}


def require(ok, message):
    if not ok:
        raise RuntimeError('REFUSED: ' + message)
    print('PASS ' + message, flush=True)


def run(args, cwd=ROOT, env=None):
    return subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, check=True).stdout.strip()


def git(*args):
    return run(['git', *args])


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
    phrase = f'DEPLOY MOBILE HOMEPAGE {sha} TO PRODUCTION'
    require(input(f'Type exactly {phrase!r}: ') == phrase, 'separate exact owner deployment authorization')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def source_hashes():
    return {p: digest(ROOT / p) for p in sorted(RUNTIME)}


def evidence_ok(evidence, sha, hashes):
    browser, audit, routes = (evidence.get(k, {}) for k in ('browser', 'audit', 'routes'))
    exceptions = audit.get('exceptions')
    return (evidence.get('candidate') == sha and evidence.get('source_sha256') == hashes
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
            and routes.get('course_access') == 'unchanged-authorization-tests-and-anonymous-denial')


def current_production():
    # This helper accepts a full expected SHA; it has no hard-coded source/deployment pin.
    report = run([PYTHON, str(TOOLS / 'post-d53/check_live_flag.py'), BASE],
                 TOOLS.parent / 'd57-d60/serverless')
    require(f'current production deployment: {ROLLBACK} commit {BASE}' in report
            and 'RAZORPAY_ALLOW_LIVE = "false"' in report,
            'exact accepted production UUID/source and LIVE=false (read only)')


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
    require(bool(re.fullmatch('[0-9a-f]{40}', sha)) and candidate_clean(sha), 'exact candidate HEAD and clean worktree')
    require(PIN.is_file() and PIN.read_text().strip() == sha, 'separate reviewed mobile candidate pin (not deployment authorization)')
    require(ROOT not in evidence_path.parents and evidence_path.is_file(), 'release evidence is external to immutable candidate tree')
    evidence_digest = digest(evidence_path)
    evidence = json.loads(evidence_path.read_text())
    require(evidence_ok(evidence, sha, source_hashes()), 'exact-source browser, route and explicitly dispositioned audit evidence')
    print('LIMIT: signup is unchanged-handler/public-route verification; no hosted account was created. '
          'Course evidence combines unchanged authorization tests and anonymous denial.')
    for item in evidence['audit']['exceptions']:
        print(f"AUDIT {item['disposition']}: {item['rule']}: {item['reason']}")
    run(['git', 'merge-base', '--is-ancestor', BASE, sha])
    changes = git('diff', '--no-renames', '--name-only', BASE, sha).splitlines()
    require(scope_ok(changes), 'only three reviewed runtime files, mobile test and preparation evidence changed')
    require(statuses_ok(git('diff', '--no-renames', '--name-status', BASE, sha).splitlines()), 'no deletion, rename or copy')
    # A complete allowlist makes every other tracked file byte-identical, including the old release guards.
    protected = [p for p in git('ls-tree', '-r', '--name-only', BASE).splitlines() if p not in ALLOWED and not p.startswith(EVIDENCE_DIRS)]
    require(not git('diff', BASE, sha, '--', *protected),
            'all other tracked files unchanged: D61 directory, auth/D62, payments/D59, SQL, bindings, dependencies and legacy pins')
    require(not git('ls-tree', '-r', '--name-only', sha, 'serverless/db/migrations/0025_payment_reconcile.sql'), 'D59 migration 0025 absent')
    run(['git', 'diff', '--check', BASE, sha])
    ci = json.loads(run(['gh', 'run', 'list', '--repo', 'Sasisundar2211/finance_psu_guide', '--commit', sha,
                         '--workflow', 'serverless-ci', '--json', 'conclusion,url,headSha']))
    passed = [r for r in ci if r['conclusion'] == 'success' and r['headSha'] == sha]
    require(bool(passed), 'successful serverless-ci on exact candidate SHA (JS, throwaway SQL and tooling)')
    print('CI: ' + passed[0]['url'])
    install = Path(tempfile.mkdtemp(prefix='psu-mobile-dependencies-'))
    for file in ('package.json', 'package-lock.json'):
        shutil.copyfile(ROOT / 'serverless' / file, install / file)
    run(['npm', 'ci', '--no-audit', '--no-fund'], install)
    node_modules = install / 'node_modules'
    wrangler = ['node', str(node_modules / 'wrangler/bin/wrangler.js')]
    print('PASS fresh npm ci from unchanged accepted lockfile')
    operational_gates(wrangler)
    audit = json.loads(run(['npm', 'audit', '--omit=dev', '--json'], install))
    require(audit['metadata']['vulnerabilities']['total'] == 0, 'production dependency audit: zero vulnerabilities')
    logs = Path(tempfile.mkdtemp(prefix='psu-mobile-preflight-'))
    test_report = logs / 'vitest.json'
    tests = subprocess.run(['node', str(node_modules / 'vitest/vitest.mjs'), 'run', '--reporter=json',
                            '--outputFile=' + str(test_report)], cwd=ROOT / 'serverless', capture_output=True, text=True)
    (logs / 'vitest.log').write_text(tests.stdout + tests.stderr)
    require(test_report.is_file() and tests_ok(json.loads(test_report.read_text()), tests.returncode),
            'complete JS suite: zero failures/unhandled errors and successful exit')
    print(f"PASS {json.loads(test_report.read_text())['numPassedTests']} JS tests; no fixed-count assertion")
    run([PYTHON, '-B', '-m', 'unittest', 'discover', '-s', 'tasks/mobile-first-release-20261108', '-p', 'test_*.py'])
    print('PASS separate mobile release negative controls')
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
            and 'hero-art-800.jpg' in html and html.count('data-hero-text=') == 9,
            'approved headline, free AAI CTA, artwork and nine CMS slots')
    require('--psu-blue: #1a3f86' in (public / 'static/css/site.css').read_text(), 'unchanged D60 blue-and-white base palette')
    for path in public.rglob('*'):
        if path.is_file() and path.suffix in {'.html', '.js', '.css'}:
            require_no = re.search(r'ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide|rzp_(?:test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_|MSG91_AUTH_KEY=', path.read_text(errors='ignore'))
            if require_no:
                raise RuntimeError('REFUSED: dev endpoint or secret-looking value in ' + str(path.relative_to(ROOT)))
    require(candidate_clean(sha) and source_hashes() == evidence['source_sha256'], 'build preserves exact candidate and tested runtime bytes')
    fingerprint = {str(p.relative_to(public)): digest(p) for p in public.rglob('*') if p.is_file()}
    command = wrangler + ['pages', 'deploy', 'public', '--project-name', 'finance-psu-guide', '--branch', 'main',
                         '--commit-hash', sha, '--commit-message', 'release-mobile-first-20261108', '--commit-dirty=false']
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
        print('READY FOR SEPARATE OWNER CONFIRMATION: check-only; no deployment or database write')


if __name__ == '__main__':
    main()
