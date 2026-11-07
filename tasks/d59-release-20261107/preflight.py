"""D59 check-only release preflight. This tool cannot deploy or apply migrations."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
BASE = '93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830'
ROLLBACK = '59b06198-ec10-4f55-9614-2d7cce1516a1'
TOOLS = Path.home() / 'Desktop/finance-psu-handover/tools'
PYTHON = str(TOOLS / 'venv/bin/python')
UP_DIGEST = '1e4a03dbd92d'
PAYMENT_PATHS = {
    'CLAUDE.md', 'docs/API.md', 'docs/DECISIONS.md', '.github/workflows/payment-reconcile.yml',
    'serverless/lib/checkout.js', 'serverless/lib/razorpay-reconcile.js',
    'serverless/lib/cms/neon-adapters.js', 'serverless/public/static/js/learn.js',
    'serverless/functions/api/checkout/reconcile.js', 'serverless/functions/api/razorpay/reconcile.js',
    'serverless/db/migrations/0025_payment_reconcile.sql',
    'serverless/db/rollback/0025_payment_reconcile.down.sql',
    'serverless/db/tests/test_0025_payment_reconcile.py',
    'serverless/test/checkout.test.js', 'serverless/test/razorpay-reconcile.test.js',
    'serverless/test/ui-mock/server.mjs',
}


def scope_ok(paths):
    return bool(paths) and all(p in PAYMENT_PATHS or p.startswith('tasks/d59-release-20261107/') for p in paths)


def evidence_ok(directory):
    for name in ['test-purchase', 'callback-before-webhook', 'delayed-webhook', 'repeated-webhook', 'reconcile']:
        p = directory / (name + '.txt')
        if not p.is_file() or 'summary: 0 FAIL' not in p.read_text():
            return False
    purchase = (directory / 'test-purchase.txt').read_text()
    return 'PASS the order is verified' in purchase and 'PASS Razorpay order and payment recorded' in purchase


def run(args, cwd=ROOT):
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True, check=True).stdout.strip()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--candidate', required=True)
    ap.add_argument('--evidence', required=True, type=Path)
    ap.add_argument('--backup-manifest', required=True, type=Path)
    a = ap.parse_args()
    failures = []

    def check(ok, message):
        print(('PASS ' if ok else 'BLOCKED ') + message, flush=True)
        if not ok:
            failures.append(message)

    sha = a.candidate
    check(bool(re.fullmatch('[0-9a-f]{40}', sha)) and run(['git', 'rev-parse', 'HEAD']) == sha, 'exact candidate HEAD')
    check(not run(['git', 'status', '--porcelain']), 'clean candidate worktree')
    run(['git', 'merge-base', '--is-ancestor', BASE, sha])
    check(scope_ok(run(['git', 'diff', '--name-only', BASE, sha]).splitlines()), 'only reviewed D59 paths; D60/D61/homepage/auth/config preserved')
    check(not run(['git', 'ls-tree', '-r', '--name-only', sha, 'serverless/db/migrations/0026*']), 'D62 migration excluded')
    check(hashlib.sha256((ROOT / 'serverless/db/migrations/0025_payment_reconcile.sql').read_bytes()).hexdigest().startswith(UP_DIGEST), 'reviewed migration digest')
    check('RAZORPAY_ALLOW_LIVE = "false"' in (ROOT / 'serverless/wrangler.toml').read_text(), 'LIVE remains disabled')
    run(['git', 'diff', '--check', BASE, sha])
    for label, command, cwd in [
        ('exact production source/deployment and LIVE flag', [PYTHON, str(TOOLS / 'post-d53/check_live_flag.py'), BASE], ROOT / 'serverless'),
        ('read-only production ledger', [PYTHON, '-B', 'neon_prod.py', '--production', 'plan'], ROOT / 'serverless/scripts'),
    ]:
        try:
            out = run(command, cwd)
            expected = f'current production deployment: {ROLLBACK} commit {BASE}' if 'deployment' in label else 'applied: 23; pending: 1'
            check(expected in out, label)
        except subprocess.CalledProcessError:
            check(False, label + ' (command refused/failed; no bypass)')
    try:
        ci = json.loads(run(['gh', 'run', 'list', '--repo', 'Sasisundar2211/finance_psu_guide', '--commit', sha,
                             '--workflow', 'serverless-ci', '--json', 'headSha,conclusion,url']))
        check(any(r['headSha'] == sha and r['conclusion'] == 'success' for r in ci), 'remote CI success on exact SHA')
    except subprocess.CalledProcessError:
        check(False, 'remote CI unavailable')
    check(evidence_ok(a.evidence), 'real-provider TEST purchase plus callback/webhook/reconcile evidence (operator must verify provenance and freshness)')
    try:
        run([PYTHON, '-B', '-c', 'import sys,neon_prod as n; e=n.load_env(); n.check_backup(sys.argv[1],e,e["PRODUCTION_ENDPOINT_ID"])', str(a.backup_manifest.resolve())], ROOT / 'serverless/scripts')
        check(True, 'fresh target-bound encrypted backup with verified restore')
    except subprocess.CalledProcessError:
        check(False, 'fresh target-bound encrypted backup with verified restore')
    print('ROLLBACK deployment:', ROLLBACK, 'source:', BASE)
    print('NO-GO' if failures else 'CHECKS PASS; separate owner authorization still required. No deployment capability in this tool.')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
