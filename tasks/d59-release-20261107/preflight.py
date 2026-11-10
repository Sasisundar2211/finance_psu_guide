"""D59 check-only release preflight. This tool cannot deploy or apply migrations."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
# Re-pinned 2026-11-10 to the accepted production (verified via the Cloudflare API). If the premium homepage is released first,
# re-pin both to that release's source and deployment and use release/d59-on-1830d2e-20261110 as the candidate.
BASE = '4690e34aeccc0808ca0f75854011fc49cc165619'
ROLLBACK = 'fef98a5d-2cd2-460a-8ee5-64273de2cc64'
TOOLS = Path.home() / 'Desktop/finance-psu-handover/tools'
PYTHON = str(TOOLS / 'venv/bin/python')
UP_DIGEST = '1e4a03dbd92d'
PAYMENT_PATHS = {
    'CLAUDE.md', 'docs/API.md', 'docs/DECISIONS.md', '.github/workflows/payment-reconcile.yml',
    'serverless/lib/checkout.js', 'serverless/lib/razorpay-reconcile.js',
    'serverless/lib/cms/neon-adapters.js', 'serverless/public/static/js/learn.js',
    'serverless/functions/api/checkout/reconcile.js', 'serverless/functions/api/razorpay/reconcile.js',
    '.github/scripts/reconcile-alert.sh', 'tasks/final-production-20261109/d59-integration.md',
    'serverless/db/migrations/0025_payment_reconcile.sql',
    'serverless/db/rollback/0025_payment_reconcile.down.sql',
    'serverless/db/tests/test_0025_payment_reconcile.py',
    'serverless/test/checkout.test.js', 'serverless/test/razorpay-reconcile.test.js',
    'serverless/test/ui-mock/server.mjs',
}


def scope_ok(paths):
    return bool(paths) and all(p in PAYMENT_PATHS or p.startswith('tasks/d59-release-20261107/') for p in paths)


# Genuine Razorpay TEST evidence actually produced (handover-20261110/d59-test-genuine-20261110), file -> required text.
# Callback-before-webhook and webhook-after-reconcile ordering were not reproduced against the provider; they rest on
# serverless/test/checkout.test.js, razorpay-reconcile.test.js and db/tests/test_0010/test_0025 (CI), not on this gate.
EVIDENCE = {
    'verify-p1.txt': ['summary: 0 FAIL', 'PASS the order is verified', 'PASS Razorpay order and payment recorded',
                      'PASS another student is still refused'],
    'verify-nb.txt': ['summary: 0 FAIL', 'PASS the order is verified'],
    'verify-wallet.txt': ['summary: 0 FAIL', 'PASS the order is verified'],
    'duplicate-replay.txt': ['PASS duplicate protection'],
    'failure-db.txt': ['PASS failed payment grants nothing'],
    'reconcile.txt': ['no token: 401', 'wrong token: 401', 'valid token: 200'],
    'webhook-negative.txt': ['4 PASS / 0 FAIL'],
}


def evidence_ok(directory):
    for name, needles in EVIDENCE.items():
        p = directory / name
        if not p.is_file():
            return False
        text = p.read_text()
        if 'FAIL ' in text.replace('0 FAIL', '') or not all(n in text for n in needles):
            return False
    return True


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
