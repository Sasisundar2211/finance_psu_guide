// GET /api/mock-tests — public mock-test catalogue: published tests, on-sale plans, linked courses.
// No questions or keys. Live from Postgres with a short public edge cache (lib/cms/handler.js, D22.1).
import { handleCms } from "../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
