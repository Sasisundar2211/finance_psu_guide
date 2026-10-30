# NEW_DEVICE_SETUP.md — rebuilding the Finance PSU Guide development environment

Recorded 2026-10-27 when moving from the original Windows 11 development computer. The Windows commands were
reported as rehearsed from a fresh GitHub clone at that time, but no record of that rehearsal was committed, so treat
them as unevidenced until they pass on the new computer. **macOS:** follow §19 alongside the sections it references;
it records what was actually run on 2026-10-30. Secrets are shown only as `<PLACEHOLDER>`. Private material that is deliberately not in GitHub, and how to move it, is in
[`ENCRYPTED_TRANSFER_CHECKLIST.md`](ENCRYPTED_TRANSFER_CHECKLIST.md).

Nothing in this guide deploys, migrates or changes production. Production work stays the guarded, manual,
owner-approved procedure in `DEPLOYMENT.md` §10.2 (summary in §15 below).

## 1. Prerequisites and tested versions

| Tool | Tested on the old computer | CI | Notes |
|---|---|---|---|
| Windows 11 + Git for Windows (Git Bash) | Git 2.56.0 | — | Git Bash runs every `*.sh` script |
| Python | 3.12.10 | 3.12 | Install 3.12 (the `py` launcher); 3.14 is not used by the project |
| Node.js / npm | 24.18.0 / 11.16.0 | Node 22 | `serverless/package.json` requires Node ≥ 20; Node 22 LTS matches CI |
| Docker Desktop | 29.7.2 | — | Throwaway `postgres:18-alpine` for SQL and Django tests; gitleaks image |
| GitHub CLI | 2.96.0 | — | Authentication (§2) |
| Wrangler | 4.152.0 (pinned devDependency; `npx wrangler`) | 4.152.0 | No global install needed |
| Gitleaks | `zricethezav/gitleaks:v8.28.0` (Docker) | — | No local binary needed |

## 2. GitHub authentication

```bash
gh auth login --hostname github.com --git-protocol https --web   # private repo; browser sign-in
gh auth setup-git                                                  # git uses the gh credential
git config --global user.name  "<YOUR NAME>"
git config --global user.email "<YOUR GITHUB EMAIL>"
```

Never force-push and never bypass branch protection: `main` requires the `test` status check (`serverless-ci.yml`).

## 3. Clone

The release and evidence tooling hardcodes `D:/financepsuguide*` paths and `D:/financepsuguide/.venv` (§5),
so the primary clone lives at **`D:/financepsuguide`**. If the new computer has no `D:` drive, map one first
(PowerShell; `subst` lasts until sign-out, so put the same line in a logon task to make it permanent):

```powershell
New-Item -ItemType Directory -Force C:\dev | Out-Null
subst D: C:\dev
```

```bash
git clone https://github.com/Sasisundar2211/finance_psu_guide.git D:/financepsuguide
cd D:/financepsuguide
git fetch --all --tags
git status --short          # must print nothing
```

Line endings are fixed by `.gitattributes` (LF for source, `-text` for the hash-verified vendored pdf.js), so the
Git for Windows default `core.autocrlf=true` is fine.

## 4. Python environment

The Django reference (non-production, D25/D29) and the operator tooling use one venv at the repository root.

```bash
cd D:/financepsuguide
py -3.12 -m venv .venv
.venv/Scripts/python.exe -m pip install --upgrade pip
.venv/Scripts/python.exe -m pip install -r requirements.txt                          # Django reference + psycopg
.venv/Scripts/python.exe -m pip install -r serverless/scripts/requirements-operator.txt  # Pillow, pypdf
```

Always call `.venv/Scripts/python.exe` explicitly: Git Bash's bare `python` is a different interpreter.

## 5. Node.js dependencies

```bash
cd D:/financepsuguide/serverless
npm ci              # exact versions from package-lock.json (vitest, wrangler)
```

### Hardcoded paths in release/evidence tooling (documented, intentionally unchanged)

Release tooling under `tasks/evidence/*/tooling/` on the evidence branches is the record of what was run, and each
release worktree is pinned to its reviewed commit. Those scripts are not rewritten after the fact. They expect:

| Path | Expected by |
|---|---|
| `D:/financepsuguide/.venv/Scripts/python.exe` | every D47/D48/0020/0021 shell script (`PY=`; `05_post_deploy_d47.sh` and `deploy-cms-dev.sh` accept a `PY` override) |
| `D:/financepsuguide-0021-release` (detached `f84bf29`) | 0021 backup/rehearse/drift/verify tooling, D47 ledger plan, D48 `prod_plans_count.py` |
| `D:/financepsuguide-0020-release` (detached `23b661c`) | 0020 tooling |
| `D:/financepsuguide-d47-deploy`, `D:/financepsuguide-d47-live-off` | D47 deploy (`WT` overridable) and post-deploy checks |
| `D:/financepsuguide-d48-live-off`, `D:/financepsuguide-d48` | D48 deploy (`WT` overridable) and `entitlements_cmsdev.py` |

Recreating the worktrees of §16 at those folders makes all of them run unchanged. Production guards, typed `APPLY`
confirmations and the production-target pinning are untouched. Making these scripts repository-relative is a
follow-up for a future release (it changes release tooling, so it needs its own review).

## 6. Local databases (throwaway Docker PostgreSQL 18)

```bash
# SQL suite (serverless/db/tests) — CI uses the same image and port
docker run -d --rm --name psu9b-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55432:5432 postgres:18-alpine

# Django reference suite — the compose defaults (development-only credentials, not secrets)
docker compose -f docker-compose.dev.yml up -d      # finance_psu_dev / finance_psu_dev_user on 127.0.0.1:5432
```

Docker Desktop is often not running after a reboot: start it and wait for `docker info` before testing.

## 7. Development environment variable names

Values live only in git-ignored files on the operator machine, in Cloudflare/GitHub secrets, or in the Neon
Console. Never commit, paste or log them. `.gitignore` already covers `.env`, `.env.*` (except `.env.example`),
`.dev.vars*`, `.wrangler/`, `node_modules/`, `.venv/`.

| File (git-ignored) | Names |
|---|---|
| `serverless/.env.neon.development` | `NEON_API_KEY`, `NEON_PROJECT_ID`, `NEON_MIGRATION_DATABASE_URL`, `NEON_AUTH_BASE_URL`, `PUBLIC_NEON_DATA_API_URL` |
| `serverless/.dev.vars` | `NEON_AUTH_BASE_URL`, `NEON_WORKER_DATABASE_URL` (both written by `neon_dev.py worker-login`, §9); added by hand: `D32_KEY_SECRET`, `D32_DEVICE_SECRET` (fresh random values), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (TEST values only), optional `SMS_*` |
| `serverless/.env.neon.production` (release worktrees only) | `PRODUCTION_PROJECT_ID`, `PRODUCTION_ENDPOINT_ID`, `PRODUCTION_BRANCH_NAME`, `NEON_API_KEY`, `NEON_MIGRATION_DATABASE_URL` |
| `.env` (Django reference, optional) | the names in `.env.example` (`DJANGO_*`, `DB_*`, `R2_*`, `RAZORPAY_*`, `EMAIL_*`, `GOOGLE_OAUTH_*`, `BACKUP_AES_PASSPHRASE`, `WHATSAPP_SUPPORT_URL`) |
| `.env.demo` (`build/demo-review-dataset` only) | random local values generated by `devtools/demo.sh setup` |

Build-time (shell, not secret): `PUBLIC_NEON_DATA_API_URL`, `PUBLIC_ANALYTICS_COLLECTION`. Non-secret runtime vars
are in `serverless/wrangler.toml` (`ALLOWED_ORIGINS`, `CMS_R2_PREFIX`, `RAZORPAY_ALLOW_LIVE`, `ANALYTICS_COLLECTION`).
GitHub Actions secret names are listed in `DEPLOYMENT.md` §10.1 item 7 and the workflow files.

Prefer **regenerating** per-computer credentials (a new Neon API key, a new `wrangler login`) over copying old
files. Shared values (the development `.dev.vars`, production target pins) move through the encrypted transfer.

## 8. Cloudflare CLI authentication

```bash
cd D:/financepsuguide/serverless
npx wrangler login          # browser OAuth; token stored under %APPDATA%\xdg.config\.wrangler (never print it)
npx wrangler whoami         # confirm the client-owned account (D30)
```

Read-only checks are safe (`npx wrangler pages deployment list --project-name finance-psu-guide`).
`wrangler pages secret put` and every production `deploy` are owner-approved actions only.

## 9. Neon connection (development branch `phase9-development` only)

1. Neon Console → API keys → create a new key for this computer. Put it in `serverless/.env.neon.development`
   as `NEON_API_KEY=<NEON_API_KEY>`, along with the other §7 names for `phase9-development`.
2. Verify the guard and the migration plan (both read-only):

```bash
cd D:/financepsuguide
.venv/Scripts/python.exe serverless/scripts/neon_dev.py verify
.venv/Scripts/python.exe serverless/scripts/neon_dev.py migrate --dry-run
```

3. For local `npm run dev` you need `NEON_WORKER_DATABASE_URL` in `.dev.vars`. **Caution:** `neon_dev.py
   worker-login` sets a *new* random `psu_worker` password on `phase9-development` and writes it to `.dev.vars`.
   The cms-dev Preview secret `NEON_WORKER_DATABASE_URL` then stops working until the owner updates it in
   Cloudflare (D30). Prefer bringing the current development `.dev.vars` over through the encrypted transfer. Run
   `worker-login` only when you also intend to rotate the Preview secret.

`neon_dev.py` refuses any branch other than `phase9-development`. Production uses `neon_prod.py --production`
only, from a release worktree, under §15. Revoke the old computer's Neon API key once the new one works.

## 10. R2 configuration

The development content bucket `finance-psu-content-dev` is bound in `wrangler.toml` (`[env.preview]`,
`CMS_R2_PREFIX=dev`) and reached through the wrangler login. No R2 key is needed for local development.
Backup buckets and their scoped tokens (`R2_BACKUP_*`, `R2_CONTENT_*`) live only in GitHub Actions secrets.
Buckets stay private: no `r2.dev` URL and no custom domain (D11.4, D22).

## 11. Razorpay TEST setup

Use **TEST** keys only (`rzp_test_…`) from the Razorpay Dashboard in Test Mode:

```
RAZORPAY_KEY_ID=<rzp_test_KEY_ID>
RAZORPAY_KEY_SECRET=<TEST_KEY_SECRET>
RAZORPAY_WEBHOOK_SECRET=<TEST_WEBHOOK_SECRET>
```

They go in `serverless/.dev.vars` (local) or the Cloudflare **Preview** secrets (cms-dev). `wrangler.toml` keeps
`RAZORPAY_ALLOW_LIVE = "false"`, and LIVE keys are refused until the separate owner-approved LIVE release. Access is
granted only by the verified `payment.captured` webhook with `status == "captured"` (REQ-PAY-02, D11.1).
Automated tests use dummy keys and mock the Razorpay client, so they need none of these.

## 12. Local build

```bash
cd D:/financepsuguide/serverless
PUBLIC_NEON_DATA_API_URL=<https://ep-…apirest….neon.tech/neondb/rest/v1> npm run build
PSU_ALLOW_EMPTY_CONFIG=1 npm run build      # offline build check without a Data API URL (what the rehearsal ran)
PUBLIC_NEON_DATA_API_URL=<…> npm run dev    # http://localhost:8788 (needs .dev.vars)
```

The build writes the git-ignored `public/static/js/config.js` and `public/_headers`.

## 13. Automated tests

Run from the repository root in Git Bash:

```bash
PY=D:/financepsuguide/.venv/Scripts/python.exe

# Serverless — the same three steps as .github/workflows/serverless-ci.yml
(cd serverless && npm test)
PSU_TEST_PG_DSN=postgresql://postgres:postgres@127.0.0.1:55432/postgres $PY -m unittest discover -s serverless/db/tests
$PY -m unittest discover -s serverless/scripts -p "test_*.py"

# Django reference (non-production; docker compose db from §6)
DJANGO_SECRET_KEY=local-test-only DJANGO_DEBUG=true ALLOWED_HOSTS=localhost,127.0.0.1 \
DB_NAME=finance_psu_dev DB_USER=finance_psu_dev_user DB_PASSWORD=finance_psu_dev_password \
DB_HOST=127.0.0.1 DB_PORT=5432 $PY manage.py test

# Secret scan of the working tree and of all history
MSYS_NO_PATHCONV=1 docker run --rm -v "D:/financepsuguide:/repo" zricethezav/gitleaks:v8.28.0 git /repo --log-opts=--all --redact
```

Use `DB_HOST=127.0.0.1`, not `localhost` (slow IPv6 fallback). `DJANGO_DEBUG` must be truthy or
`DevelopmentEmailBackendTests` fails. One known pre-existing flake: `tests/test_student.py`
`test_expired_purchase_cannot_open_the_library` (~5%, random CSRF token). Rerun it.

## 14. cms-dev deployment (development preview only)

```bash
cd D:/financepsuguide            # a clean, committed checkout of the branch to preview
bash serverless/scripts/deploy-cms-dev.sh
```

The script refuses unless: `neon_dev.py verify` passes (phase9-development only), the tree under `serverless/` is
clean, the Preview secrets exist (names checked, values never read), and vitest + SQL + tooling tests pass. Then it
builds and deploys to the `cms-dev` preview alias. It never touches production.

## 15. Production release safety (unchanged; reference only)

- Production deploys and migrations are **manual, owner-authorized actions**. This migration changes none of them.
- Pages: `npx wrangler pages deploy public --project-name finance-psu-guide --branch main`, only from a tested,
  clean, reviewed commit in its own detached release worktree. Record the previous deployment id for rollback.
- Database: `neon_prod.py --production` from the release worktree, `plan` (read-only) first, then `migrate
  --backup-manifest <json>` with a fresh restore-verified encrypted backup kept outside the repository, and the
  typed `APPLY <n> TO <project>` confirmation by the owner. Post-apply ledger verification follows.
- Release-specific gates and smoke checks live in `tasks/evidence/<release>/tooling/` on the evidence branches
  (D47: `02_deploy_d47.sh`, `05_post_deploy_d47.sh`; D48: `02_deploy_d48.sh`, `lib_gates.sh`; 0020/0021:
  `01_backup_*.sh`, `rehearse_*.py`, `verify_*`). They depend on the §5 paths.
- Before any release on the new computer, confirm `npx wrangler whoami`, the pinned production identity in
  `.env.neon.production`, and the open blockers in `tasks/`.

### Production status (a dated snapshot: re-check it, do not rely on it)

- **Reported deployment.** `evidence/production-d47-2026-10-20` (`093b60a`, 2026-10-26) records D47 live-off deployment
  `1d9091b5` from commit `2d9c6c9` as production, with `137d252e` kept as the rollback target and
  `RAZORPAY_ALLOW_LIVE = "false"` bound.
- **Observed anonymously on 2026-10-30.** 13 public pages and 10 static assets on `financepsuguide.com` match
  `https://1d9091b5.finance-psu-guide.pages.dev` once Cloudflare's edge rewrites (email obfuscation, managed
  `robots.txt`) are normalized. `/api/home` returns 404, so D48 did not appear to be live, and both checkout endpoints
  answer 503 `PAYMENT_UNAVAILABLE`.
- **Not verified.** That `1d9091b5` is the *current* production deployment, and which `RAZORPAY_ALLOW_LIVE` value is
  bound now. Public responses cannot rule out a later deployment with identical files. Only Cloudflare can answer this:
  `npx wrangler pages deployment list --project-name finance-psu-guide` (read-only; needs §8).

## 16. Worktree recreation

`docs/new-device-worktrees.txt` records the 44 worktrees to recreate (folder, branch or detached, exact commit). It is
not every worktree that existed on the old computer: the 9 left out on purpose are accounted for in comments at the
end of that file, and the loop below ignores them. All 44 commits and branches were confirmed on GitHub on 2026-10-30.
Recreate only the ones you need. The release ones in §5 are required for D47/D48/0020/0021 tooling.

```bash
cd D:/financepsuguide
grep -v '^#' docs/new-device-worktrees.txt | while read -r dir branch sha; do
  [ -e "D:/$dir" ] && { echo "skip $dir (exists)"; continue; }
  if [ "$branch" = "-" ]; then
    git worktree add --detach "D:/$dir" "$sha"
  elif git show-ref -q --verify "refs/heads/$branch"; then
    git worktree add "D:/$dir" "$branch"
  else
    git worktree add --track -b "$branch" "D:/$dir" "origin/$branch"
  fi
done
git worktree list
```

A single one, for example the D48 live-off release: `git worktree add --track -b release/d48-live-off
D:/financepsuguide-d48-live-off origin/release/d48-live-off`. Branches check out at their GitHub tip. Where a tip
moved after 2026-10-27, compare it with the recorded commit before using that worktree for a release
(known: `docs/handover-traceability-2026-10-25` is recorded at `4685f66`; its GitHub tip is `8d908eb`).

## 17. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `connection timeout expired` in SQL/Django tests | Docker Desktop not running, or the container is not up: `docker info`, `docker ps` |
| Concurrency tests take minutes | Lock code broken or DB unreachable. A clean Django run is ~1–2 min |
| `PUBLIC_NEON_DATA_API_URL must be …` on build | Set the Data API URL, or `PSU_ALLOW_EMPTY_CONFIG=1` for an offline build |
| Cloudflare error 1010 from a Python script | Send a browser User-Agent (scripts in `serverless/scripts` already do) |
| A new `*.pages.dev` alias returns NXDOMAIN | Router DNS cache: `curl --doh-url https://1.1.1.1/dns-query …` |
| `docker run -v /d/...` mounts the wrong thing | Git Bash path conversion: use `MSYS_NO_PATHCONV=1` and `D:/…` paths (`cygpath -m`) |
| Neon development compute never sleeps | A leftover `watch_sessions.py --follow` or `wrangler pages dev`: stop stray python/node processes |
| `git worktree add` says the branch is checked out | Each branch can be in one worktree only. Use `--detach <sha>` for a second copy |

## 18. Windows PowerShell vs Git Bash

- Run `*.sh` scripts, the §13 commands and the §16 loop in **Git Bash**. Run `subst` and Docker Desktop startup in PowerShell.
- Environment variables: Git Bash `VAR=x cmd` / `export VAR=x`. PowerShell `$env:VAR = 'x'; cmd`.
- Paths: Git Bash `/d/financepsuguide` or `D:/financepsuguide` (prefer `D:/…` for native tools). PowerShell `D:\financepsuguide`.
- venv python: `.venv/Scripts/python.exe` (Bash) or `.\.venv\Scripts\python.exe` (PowerShell). Neither shell activates it automatically.
- `MSYS_NO_PATHCONV=1` stops Git Bash rewriting `origin/main:path` and `-v D:/x:/repo` arguments. PowerShell needs no equivalent.

## 19. macOS (development and read-only checks)

Sections 2, 6, 7, 9, 10, 11 and 12 apply once you swap the paths in the table below. The rest differs as follows.

**Production releases are not supported from macOS.** The release tooling hardcodes `/d/...` and
`.venv/Scripts/python.exe` (§5), and macOS has no `/d`. Those scripts and their guards are intentionally not changed
here. Run production deploys and migrations from the documented Windows layout until a separately reviewed change
makes the tooling portable. Do not work around the guards or edit evidence-branch scripts.

### What was run on macOS (2026-10-30)

From a GitHub clone at `6dc55b9` (same code as `main` `67c3d3e`): macOS 27.0 arm64, Git 2.56.0, Node 26.13.0, npm 11.20.0,
Python 3.12.16 (uv), Wrangler 4.152.0, Gitleaks 8.28.0 (native binary), embedded PostgreSQL 18.4 in place of Docker.

| Check | Result |
|---|---|
| `npm ci`, offline build | exit 0 |
| Vitest | 1016 passed |
| SQL suite | 418 passed |
| Django suite | 575 passed (first run 574: the §13 flake, then 8/8 alone) |
| Tooling suite | 71 passed with a resolved `TMPDIR` (see below); 70 of 71 without |
| Gitleaks, all history and tree | 0 findings |

**Not run on macOS:** Docker Desktop, `gh auth login`, `wrangler login`, `neon_dev.py`, `npm run dev`, cms-dev deployment.

### Tools

```bash
brew install git gh uv node           # serverless/ needs Node >= 20; CI uses 22, this run used 26
brew install --cask docker            # start Docker Desktop before §6
```

### Paths

Use any root in place of `D:/`. These commands assume `~/dev`.

| Windows (Git Bash) | macOS |
|---|---|
| `D:/financepsuguide` | `~/dev/financepsuguide` |
| `.venv/Scripts/python.exe` | `.venv/bin/python` |
| `subst`, `MSYS_NO_PATHCONV`, `cygpath` | not needed |
| Wrangler token in `%APPDATA%\xdg.config\.wrangler` | `~/Library/Preferences/.wrangler` (never print it) |

### Clone and Python environment

```bash
mkdir -p ~/dev && git clone https://github.com/Sasisundar2211/finance_psu_guide.git ~/dev/financepsuguide
cd ~/dev/financepsuguide
uv venv --python 3.12 .venv           # the system python3 may be too old
uv pip install --python .venv/bin/python -r requirements.txt -r serverless/scripts/requirements-operator.txt
(cd serverless && npm ci)
```

### Tests

Run the §13 commands with `PY=$PWD/.venv/bin/python`. Until the fix on `fix/macos-tmp-path-test` is on `main`, first run:

```bash
export TMPDIR="$(cd "${TMPDIR:-/tmp}" && pwd -P)"   # /var is a symlink; one test fixture needs the resolved path
```

Gitleaks: `docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:v8.28.0 git /repo --log-opts=--all --redact`.

### Worktrees

Run this with `bash`. The default shell, zsh, does not split unquoted variables the same way.

```bash
cd ~/dev/financepsuguide
grep -v '^#' docs/new-device-worktrees.txt | while read -r dir branch sha; do
  [ -e ~/dev/"$dir" ] && { echo "skip $dir (exists)"; continue; }
  if [ "$branch" = "-" ]; then
    git worktree add --detach ~/dev/"$dir" "$sha"
  elif git show-ref -q --verify "refs/heads/$branch"; then
    git worktree add ~/dev/"$dir" "$branch"
  else
    git worktree add --track -b "$branch" ~/dev/"$dir" "origin/$branch"
  fi
done
```

### Read-only production checks

`npx wrangler pages deployment list --project-name finance-psu-guide` works after `npx wrangler login`.
`05_post_deploy_d47.sh` runs checks 2 to 5 on macOS. Check 1 reports FAIL because it needs the `/d` paths, so that FAIL
says nothing about production: use the Wrangler command instead.
