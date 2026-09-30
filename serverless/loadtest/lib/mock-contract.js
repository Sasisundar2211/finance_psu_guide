// The ONLY place the k6 scripts know the mock-test engine's API. CONTRACT-PENDING:
// the engine is not built yet, and these follow docs/API.md §10.4. When it is implemented, update
// this file (names, argument names, response fields) and nothing else. Then re-run
// `k6 inspect` and the L0 smoke against the local app.
import { rpc } from "./client.js";

export const MOCK_CONTRACT = {
  start: { fn: "start_attempt", args: (mockTestId) => ({ p_mock_test_id: mockTestId }) },
  checkpoint: { fn: "checkpoint_attempt", args: (attemptId, answers, seq) => ({ p_attempt_id: attemptId, p_answers: answers, p_seq: seq }) },
  submit: { fn: "submit_attempt", args: (attemptId, answers) => ({ p_attempt_id: attemptId, p_answers: answers }) },
  // Response field readers (API.md §10.4: attempt_id, deadline, now; submit → score, total_questions).
  attemptId: (json) => json.attempt_id,
  score: (res) => res.json("score"),
};

export function startAttempt(session, mockTestId) {
  const r = rpc(session, MOCK_CONTRACT.start.fn, MOCK_CONTRACT.start.args(mockTestId));
  return r.status === 200 ? { id: MOCK_CONTRACT.attemptId(r.json()), raw: r } : null;
}

export function checkpointAttempt(session, attemptId, answers, seq) {
  return rpc(session, MOCK_CONTRACT.checkpoint.fn, MOCK_CONTRACT.checkpoint.args(attemptId, answers, seq));
}

export function submitAttempt(session, attemptId, answers) {
  return rpc(session, MOCK_CONTRACT.submit.fn, MOCK_CONTRACT.submit.args(attemptId, answers));
}

export const scoreOf = (res) => (res.status === 200 ? MOCK_CONTRACT.score(res) : null);
