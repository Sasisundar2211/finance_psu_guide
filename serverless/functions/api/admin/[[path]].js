// /api/admin/* — owner-only content manager (lib/cms/handler.js).
import { handleCms } from "../../../lib/cms/handler.js";

export const onRequest = ({ request, env }) => handleCms(request, env);
