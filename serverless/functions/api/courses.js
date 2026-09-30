// GET /api/courses — public course catalogue: published courses, on-sale plans, outline, counts.
// Live from Postgres with a short public edge cache (lib/cms/handler.js, DECISIONS.md D22.1).
import { handleCms } from "../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
