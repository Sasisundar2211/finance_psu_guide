// GET /api/home — the homepage's dynamic parts in one read: published announcements (D36-1) and the owner's banner /
// module-card changes (migration 0021, DECISIONS.md D48). Short public edge cache (lib/cms/handler.js, D22.1).
import { handleCms } from "../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
