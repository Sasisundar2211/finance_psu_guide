// GET /api/catalog — published CMS metadata only, short public edge cache (lib/cms/handler.js, D22.1).
import { handleCms } from "../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
