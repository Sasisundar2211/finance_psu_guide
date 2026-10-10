# Safe-mode production release (D38-13) — OPERATOR PROCEDURE — NOT YET RUN

Release `b13e91d810272da38f068e43e1812c44ac8cbd36` (gate PASS 30/30, `../final-gate-safe-mode-2026-10-10/`).
Production writes and production reads are operator-run (D30). Each step must PASS before the next. Logs → `logs/`.

```
T=/d/financepsuguide-9b/tasks/evidence/production-safe-mode-2026-10-10; L=$T/logs; export SHA=b13e91d810272da38f068e43e1812c44ac8cbd36
PY=/d/financepsuguide/.venv/Scripts/python.exe; SL=/d/financepsuguide-safe-mode-deploy/serverless
bash $T/tooling/00_setup_worktree.sh                                   | tee $L/00-setup.txt
bash $T/tooling/01_backup.sh <KEEP dir outside the repos>              | tee $L/01-backup-rehearsal.txt   # manifest path printed
$PY $T/tooling/verify_prod_post_migrate_sm.py snap $L/02-before-counts.txt
(cd $SL && $PY scripts/neon_prod.py --production plan)                 | tee $L/03-plan.txt          # expect pending: 2 (0017, 0018)
(cd $SL && $PY scripts/neon_prod.py --production migrate --backup-manifest <manifest>)   | tee $L/04-migrate.txt   # type APPLY 2 TO <project>
$PY $T/tooling/verify_prod_post_migrate_sm.py $L/02-before-counts.txt  | tee $L/05-post-migration-verification.txt
bash $T/tooling/02_deploy.sh                                           | tee $L/06-deploy-dry-run.txt
bash $T/tooling/02_deploy.sh --deploy                                  | tee $L/07-deploy.txt        # typed confirmation
$PY $T/tooling/verify_prod_post_migrate_sm.py snap $L/08-counts-before-smoke.txt
bash $T/tooling/03_public_smoke.sh <draft asset id> <rollback deployment url> $SL/public | tee $L/09-public-smoke.txt
$PY $T/tooling/04_signed_in.py                                         | tee $L/10-signed-in.txt     # PRODUCTION student + owner
$PY $T/tooling/verify_prod_post_migrate_sm.py snap $L/11-counts-after-smoke.txt
diff <(grep -E 'cms\.(analytics|reviews|feedback)' $L/08-counts-before-smoke.txt) <(grep -E 'cms\.(analytics|reviews|feedback)' $L/11-counts-after-smoke.txt) && echo "collection OFF: no analytics/review/feedback rows written"
```
Rollback: app → `wrangler pages deployment rollback` to the deployment recorded in `logs/02-production-deployments-before.txt`;
DB → 0018/0017 are additive (rollback files exist; 0017's drops data) — prefer leaving the schema and rolling back the app.
