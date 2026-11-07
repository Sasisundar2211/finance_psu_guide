"""Homepage-only guarded release. Default: checks/build only. --deploy also requires exact typed owner authorization."""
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
BASE = 'a1226ce0f67a3296d16d9c6737742e0bf4051e9b'  # D61, production since 2026-11-07
ROLLBACK = 'b55a584f-856c-4353-89bc-dec59160815f'  # D61 production deployment
D60 = '1b669c1c9addb08e18cf2efb8acd4f0a8c0ed40b'
D59 = '34be48df4ced2db010da46989c284298230766ac'
DATA = 'https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1'
PYTHON = str(TOOLS / 'venv/bin/python')
# The owner-approved candidate is pinned OUTSIDE the tree (a commit cannot name itself); any other SHA is refused.
APPROVED_FILE = TOOLS / 'homepage-six-sections-release/APPROVED_SHA'
RUNTIME = ['serverless/public/index.html', 'serverless/public/static/css/site.css',
           'serverless/public/static/js/home-content.js', 'serverless/public/admin/model.js',
           'serverless/public/admin/ui/homepage.js', 'serverless/scripts/build-pages.mjs']
ALLOWED = set(RUNTIME + ['serverless/test/home-content.test.js', 'serverless/test/site-content.test.js',
                        'serverless/test/shell.test.js', 'serverless/test/admin-model.test.js', 'tasks/lessons.md'])


def require(ok, message):
    if not ok:
        raise RuntimeError('REFUSED: ' + message)
    print('PASS ' + message, flush=True)


def scope_ok(paths):
    return bool(paths) and all(p in ALLOWED or p.startswith('tasks/homepage-six-sections/') for p in paths)


def statuses_ok(lines):
    return all(line.split('\t')[0] in {'A', 'M'} for line in lines)


def tests_ok(report, exit_code):
    # Vitest's JSON reporter omits global errors; its nonzero exit still rejects unhandled errors.
    return (exit_code == 0 and report.get('success') is True
            and report.get('numFailedTests') == 0 and report.get('numFailedTestSuites') == 0
            and report.get('numPassedTests', 0) > 0
            and not report.get('numUnhandledErrors', 0) and not report.get('unhandledErrors', []))


def candidate_clean(sha):
    return git('rev-parse', 'HEAD') == sha and not git('status', '--porcelain')


def public_fingerprint():
    return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in (ROOT / 'serverless/public').rglob('*') if p.is_file()}


def run(args, cwd=ROOT, env=None):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, check=True)
    return result.stdout.strip()


def git(*args):
    return run(['git', *args])


def current_production():
    # Existing helper reads Cloudflare's full SHA/flag, never secret values.
    report = run([PYTHON, str(TOOLS / 'post-d53/check_live_flag.py'), BASE], TOOLS.parent / 'd57-d60/serverless')
    require(f'current production deployment: {ROLLBACK} commit {BASE}' in report,
            'exact D61 production deployment, full source SHA and LIVE=false')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate', required=True, help='reviewed full 40-character integration commit')
    parser.add_argument('--deploy', action='store_true')
    args = parser.parse_args()
    sha = args.candidate
    require(bool(re.fullmatch('[0-9a-f]{40}', sha)) and git('rev-parse', 'HEAD') == sha, 'HEAD is the exact reviewed candidate')
    require(APPROVED_FILE.is_file() and APPROVED_FILE.read_text().strip() == sha, 'candidate is the pinned approved homepage commit')
    require(not git('status', '--porcelain'), 'worktree clean before build')
    run(['git', 'merge-base', '--is-ancestor', BASE, sha])
    require(scope_ok(git('diff', '--no-renames', '--name-only', BASE, sha).splitlines()), 'only reviewed homepage/test/evidence paths')
    require(statuses_ok(git('diff', '--no-renames', '--name-status', BASE, sha).splitlines()), 'no deleted, renamed or copied files')
    accepted_paths = git('diff', '--name-only', D60, BASE).splitlines()  # D57 directory + D61 limiter/reveal
    require(bool(accepted_paths) and not git('diff', BASE, sha, '--', *accepted_paths), 'all D57 and D61 additions retained byte-for-byte')
    require(not git('ls-tree', '-r', '--name-only', sha, 'serverless/db/migrations/0025_payment_reconcile.sql') and
            subprocess.run(['git', 'merge-base', '--is-ancestor', D59, sha], cwd=ROOT).returncode == 1,
            'unaccepted D59 reconciliation excluded')
    run(['git', 'diff', '--check', BASE, sha])
    ci = json.loads(run(['gh', 'run', 'list', '--repo', 'Sasisundar2211/finance_psu_guide', '--commit', sha,
                         '--workflow', 'serverless-ci', '--json', 'conclusion,url,headSha']))
    require(any(r['conclusion'] == 'success' and r['headSha'] == sha for r in ci), 'successful serverless-ci on exact candidate SHA')
    current_production()
    # The accepted checkout owns the existing git-ignored production env; plan is READ ONLY.
    ledger = run([PYTHON, '-B', 'neon_prod.py', '--production', 'plan'], TOOLS.parent / 'd57-d60/serverless/scripts')
    require(ledger.splitlines()[-1] == 'applied: 23; pending: 0', 'read-only ledger: 23 applied, 0 pending')
    # A fresh directory keeps the accepted lockfile install gate without removing any existing node_modules.
    install = Path(tempfile.mkdtemp(prefix='psu-homepage-dependencies-'))
    for file in ['package.json', 'package-lock.json']:
        shutil.copyfile(ROOT / 'serverless' / file, install / file)
    run(['npm', 'ci', '--no-audit', '--no-fund'], install)
    node_modules = install / 'node_modules'
    wrangler = ['node', str(node_modules / 'wrangler/bin/wrangler.js')]
    print('PASS fresh npm ci from unchanged accepted package-lock.json')
    names_output = run(wrangler + ['pages', 'secret', 'list', '--project-name', 'finance-psu-guide', '--env', 'production'], ROOT / 'serverless')
    names = re.findall(r'^\s*- ([A-Z0-9_]+):', names_output, re.M)
    plans = run([PYTHON, '-B', str(TOOLS / 'd48-release/prod_plans_count.py')]).splitlines()[-1]
    bindings = (ROOT / 'serverless/wrangler.toml').read_text().split('[vars]', 1)[1]
    gates = run(['bash', '-c', 'source "$1"; secret_names_gate "$2" && live_off_toml_gate "$3" && no_plans_gate "$4"',
                 'homepage-gates', str(TOOLS / 'd55-release/lib_gates.sh'), ' '.join(names), bindings, plans])
    print(gates)
    audit = json.loads(run(['npm', 'audit', '--omit=dev', '--json'], ROOT / 'serverless'))
    require(audit['metadata']['vulnerabilities']['total'] == 0, 'production dependency audit: zero vulnerabilities')
    log_dir = Path(tempfile.mkdtemp(prefix='psu-homepage-release-'))
    report_path = log_dir / 'vitest.json'
    tests = subprocess.run(['node', str(node_modules / 'vitest/vitest.mjs'), 'run', '--reporter=json',
                            '--outputFile=' + str(report_path)], cwd=ROOT / 'serverless',
                           capture_output=True, text=True)
    (log_dir / 'vitest.txt').write_text(tests.stdout + tests.stderr)
    require(report_path.is_file(), 'Vitest produced structured verification evidence')
    report = json.loads(report_path.read_text())
    require(tests_ok(report, tests.returncode), 'complete automated suite: zero failures or unhandled errors')
    print(f"PASS {report['numPassedTests']} tests passed; no fixed-count assertion")
    env = dict(os.environ, PUBLIC_NEON_DATA_API_URL=DATA)
    env.pop('PUBLIC_ANALYTICS_COLLECTION', None)
    env.pop('PSU_ALLOW_EMPTY_CONFIG', None)
    run(['node', 'scripts/build-pages.mjs'], ROOT / 'serverless', env)
    run(['node', 'scripts/build-config.mjs'], ROOT / 'serverless', env)
    run(['node', 'scripts/build-pages.mjs', '--check'], ROOT / 'serverless')
    public = ROOT / 'serverless/public'
    config = (public / 'static/js/config.js').read_text()
    headers = (public / '_headers').read_text()
    require(DATA in config and '"analyticsCollection":false' in config, 'production public configuration and analytics off')
    require(f"connect-src 'self' {DATA.rsplit('/neondb', 1)[0]}" in headers and
            not re.search('unsafe-inline|unsafe-eval|cloudflareinsights', headers) and headers.count('Cache-Control: public') == 6,
            'unchanged production CSP and six public cache rules')
    html = (public / 'index.html').read_text()
    heading = re.search(r'<h1\b[^>]*>(.*?)</h1>', html, re.S)
    heading_text = ' '.join(re.sub(r'<[^>]+>', ' ', heading.group(1)).split()) if heading else ''
    require(heading_text == 'Pass Your PSU Finance Exam Faster.' and
            'Try Free AAI Question Sets' in html and 'hero-art-800.jpg' in html and html.count('data-hero-text=') == 9,
            'six-section headline, free AAI CTA, approved image and nine CMS slots')
    require('--psu-blue: #1a3f86' in (public / 'static/css/site.css').read_text() and not re.search('ff6e42|psu-accent', (public / 'static/css/site.css').read_text()), 'D60 blue palette retained; rejected orange absent')
    require(not re.search(r'^\s*SMS_PROVIDER\s*=', bindings, re.M), 'SMS provider remains unset')
    require('<details class="phone-login mb-3" hidden>' in (public / 'accounts/login/index.html').read_text() and
            '<form id="phone-link-form" class="mb-3" novalidate hidden>' in (public / 'dashboard/index.html').read_text(), 'phone OTP controls remain hidden')
    for path in public.rglob('*'):
        if path.is_file() and path.suffix in {'.html', '.js', '.css'}:
            require_no = re.search(r'ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide|rzp_(?:test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_|MSG91_AUTH_KEY=', path.read_text(errors='ignore'))
            if require_no:
                raise RuntimeError('REFUSED: dev endpoint or secret-looking value in ' + str(path.relative_to(ROOT)))
    for file in ['browser-results.json', 'cms-browser-results.json']:
        evidence = json.loads((ROOT / 'tasks/homepage-six-sections/evidence' / file).read_text())
        require(evidence['failed'] == 0 and evidence['passed'] > 0, file + ': no failed browser/CMS checks')
    require(not git('status', '--porcelain'), 'production build changes only ignored generated files')
    fingerprint = public_fingerprint()
    command = wrangler + ['pages', 'deploy', 'public', '--project-name', 'finance-psu-guide', '--branch', 'main',
                         '--commit-hash', sha, '--commit-message', 'release-homepage-six-sections-d61', '--commit-dirty=true']
    print('ROLLBACK: ' + ROLLBACK)
    print('CHECK LOGS: ' + str(log_dir))
    print('DEPLOY COMMAND (not executed by default): ' + ' '.join(command))
    if args.deploy:
        phrase = f'DEPLOY HOMEPAGE {sha} TO PRODUCTION'
        require(input(f'Type exactly {phrase!r}: ') == phrase, 'exact owner deployment authorization')
        current_production()
        require(candidate_clean(sha), 'candidate HEAD and clean worktree revalidated immediately before deployment')
        require(public_fingerprint() == fingerprint, 'built public bytes unchanged during authorization wait')
        subprocess.run(command, cwd=ROOT / 'serverless', check=True)
    else:
        print('READY FOR OWNER AUTHORIZATION: dry run only; no deployment or database write')


if __name__ == '__main__':
    main()
