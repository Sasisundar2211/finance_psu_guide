// POST /api/session/claim — single active session (D20 via D31.2). Logic: lib/session-claim.js.
import { neon } from "@neondatabase/serverless";
import { handleSessionClaim, neonClaimRunner } from "../../../lib/session-claim.js";

export const onRequest = ({ request, env, waitUntil }) =>
  handleSessionClaim(request, env, { runClaim: neonClaimRunner(env, neon), waitUntil });
