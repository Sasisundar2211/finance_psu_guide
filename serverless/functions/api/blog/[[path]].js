// GET /api/blog (published posts) and /api/blog/<slug> (one published post; 404 otherwise).
// Live from Postgres with a short public edge cache (lib/cms/handler.js, D22.1).
import { handleCms } from "../../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
