# Mock-test requirement coverage — client confirmation 2026-10-05 (DECISIONS.md D34)

> Client: "questions, papers and mock test content we will only give, but we need that mock test implementation."

The client supplies all exam content; the platform supplies the engine. Nothing below generates, invents
or auto-corrects a question. "Local" = automated tests in this repo; "Hosted" = real-browser runs on the
cms-dev preview with owner-entered synthetic content. A hosted re-run with **client-supplied** content is
still required (§7, last column).

## 1–2. Ingestion and mock configuration

| Requirement | Implementation | Evidence |
|---|---|---|
| Question text, options (2–6), correct answer, explanation | Owner form (`mcq-form.js`) and **bulk CSV import** (`question-import.js`, D34-3) — same validators (`mcqPayload` / `mockQuestionPayload`), server re-checks (`learn-validation.mjs`, DB CHECK `cms_valid_mcq`) | `test/question-import.test.js` (21), `test/ui-mock/import.browse.sh` (9), `test_0009` validation tests |
| Dry run, validation, rejected rows with reasons, accepted/rejected counts, no invented data, idempotent, owner reviews before publish | Import panel: "Check file (nothing is saved)" → counts + per-line reasons → Import; duplicates skipped; practice imported unpublished; mock stays unpublished | `import.browse.sh`: dry run writes nothing, counts, reason per line, re-import skips 2, status draft |
| Subject/chapter/topic mapping | Practice: chapter (chosen in the tab). Mock questions: **no topic field** — supplied topic column reported "ignored, not stored" | D34-5 open decision |
| Mock membership and order | Questions added to a test; reorder up/down; locked once attempts exist (wording still editable) | `test_publish_needs_questions_and_questions_reorder`, `test_questions_locked_once_attempts_exist_except_wording`, `mocks.browse.sh` 16/16 |
| Title, description, duration, correct / negative / unanswered marks, attempt limit, result and solution visibility | Per-test rules (`mockInput`, owner Mock tests tab) | `test_create_with_all_rules_and_course_links`, `test_rule_validation`; hosted P2 owner 22/22 |
| Course inclusion, standalone price, publish/unpublish | Course links, mock price plans, status | `test_course_links_replace_and_price_plans`; hosted P2 (mock B ₹99 / 30 d); hosted P3-A purchase |

## 3–4. Student engine and security

| Requirement | Evidence |
|---|---|
| Start, navigation, answer change, autosave (IndexedDB + 120 s server checkpoint), lifecycle save (hide/pagehide keepalive), pre-deadline save (15 s), reload/resume | `test_start_returns_questions_without_key_and_resume_returns_same_attempt`, `test_checkpoint_saves_snapshot_and_ignores_older_sequence`; `learn.js` D21 engine; hosted P2 student 42/42 (autosave, resume) |
| Server-authoritative timer, automatic timeout submission, final submission | `test_deadline_is_server_authoritative`, `test_late_submit_ignores_its_snapshot`, `test_parallel_submits_score_exactly_once`; hosted P2 1-minute timeout |
| Scoring incl. negative and unanswered marks | `test_submit_scores_with_per_test_rules_and_is_idempotent`; hosted P2 score 1.5/6 |
| Results / solutions visibility | `test_on_submit_shows_score_and_solutions`, `test_owner_release_hides_result_until_released`, `test_after_close_waits_for_the_close_date` |
| Attempt history and limit | `test_attempt_limit_and_expired_unfinished_attempt_is_finalized_on_start`, `test_parallel_starts_open_one_attempt`; hosted P2 (page + server) |
| Answer keys never exposed before allowed | `test_start_returns…without_key`, `test_public_catalogue_has_no_questions_or_keys`, `test_mock_questions_never_appear_in_practice`; hosted P2 "no key on the running page" |
| Unpublished inaccessible; unpaid / expired / revoked denied; course-included via active course entitlement | `test_access_by_standalone_grant_or_course_link_only_when_published`, `test_revoked_or_expired_mock_grant_removes_access`, `test_0013` access metadata; hosted P3-C inheritance runs |
| Protected APIs authenticated/authorized; client timer not authoritative | `test_owner_functions_not_callable_from_data_api…`, `test_another_students_attempt_is_indistinguishable_from_unknown`; D21 |

## 5–6. Operations and assembly

- The client never needs SQL/Git: content → owner page (form or CSV import) → configure → publish (D34-3).
- Automatic assembly: **not built**; no approved requirement (D34-4).

## 7. Acceptance with client-supplied content (hosted)

| Item | Proven so far (synthetic content) | With client content |
|---|---|---|
| Catalogue, entitled/paid opens, unauthorized refused | hosted P2, P3-A, P3-C | pending |
| Timer, autosave, reload/resume, timeout, submission | hosted P2 | pending |
| Marking incl. negative marking | hosted P2 + SQL | pending |
| Visibility rules, answer key protected, attempt limit | hosted P2 + SQL | pending |
| My Mock Tests, course-included access, standalone purchase | hosted P2, P3-C, P3-A | pending |

Pending because no client question set has been supplied yet and cms-dev cannot be redeployed until the P4
blockers clear (Postgres 5432 from this network; D32 Preview secrets; 0012 apply).
