// GET /api/announcements — the homepage exam-update strip: published announcements inside their window, highest
// priority first, at most 5 (migration 0015, DECISIONS.md D36-1). Short public edge cache (lib/cms/handler.js, D22.1).
import { handleCms } from "../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
