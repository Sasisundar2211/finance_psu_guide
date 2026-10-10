// GET /api/reviews?course=<id> — published (owner-moderated) reviews of a published course (D38-8). Public edge
// cache like the catalogue (D22.1).
import { handleCms } from "../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
