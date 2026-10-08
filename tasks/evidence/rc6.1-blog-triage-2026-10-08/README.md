# RC6.1 gate attempt 1 — blog browser suite triage (2026-10-08)

Gate attempt 1 on RC6.1 `ce48fa8` (`../final-gate-rc6.1-2026-10-08-attempt1-red/`): every step green except
`ui-blog exit=1`; the guarded cms-dev deploy was skipped ("local gate red"). Nothing was deployed.

## Failure (complete log: 7 lines; the suite stops at its first FAIL)

| Item | Value |
|---|---|
| Failed assertion | `check "$(st "print(d['blog'][0]['status'])")" "published" "published"` — `blog.browse.sh` line 26 |
| Expected / actual | `published` / `draft` |
| Page | owner CMS `http://127.0.0.1:8798/admin/#blog` (local UI fake); action: click the row's **Publish**, then `sleep 1`, then read the fake's state |
| Preceding checks | 5/5 ok on the same post (empty list, validation, create, list, edit with version) — setup data present and current |
| JS / network error | none logged by the fake server (`uimock-server.txt`: start line only); the suite exits before its console check |
| Position | first browser suite of the gate, right after the gstack browse daemon started (`[browse] Starting server...`) |

## Re-runs (unchanged, exactly as the gate runs them: same fake, port, fixtures, browse binary)

| Run | Tree | Result | Log |
|---|---|---|---|
| Isolated retry | RC6.1 `ce48fa8` | **9/9 ok, all checks passed** | `retry-rc6.1.txt` |
| Control | RC6 `49f2c97` (clean detached worktree) | **9/9 ok, all checks passed** | `control-rc6.txt` |

`blog.browse.sh`, `serverless/public/**` and `serverless/test/ui-mock/**` are byte-identical between RC6 and RC6.1
(RC6.1 changes only `lib/d32.js`, its test and the D32 spec). The same suite also passed 9/9 in the RC6 gate.

## Classification

**Probable flake / harness timing**, not RC6.1-caused and not a product defect: non-deterministic (1 failure, 3
passes on identical code), fixed `sleep 1` after an asynchronous Publish in the first suite after a cold browse
daemon. No blog code change. RC6.1 proceeds only on a completely green full gate re-run.
