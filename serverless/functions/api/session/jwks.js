// GET /api/session/jwks — the only keys the branch's Data API trusts under D62-3 (Option A). Logic: lib/data-api-token.js.
import { handleJwks } from "../../../lib/data-api-token.js";

export const onRequest = ({ request, env }) => handleJwks(request, env);
