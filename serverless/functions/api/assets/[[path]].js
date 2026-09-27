// /api/assets/:id/pdf — current-session, entitlement-gated PDF (lib/cms/handler.js).
import { handleCms } from "../../../lib/cms/handler.js";

export const onRequest = ({ request, env }) => handleCms(request, env);
