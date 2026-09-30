// GET /api/thumbs/:imageId — a published course's current thumbnail, immutable (lib/cms/handler.js, D22.1).
import { handleCms } from "../../../lib/cms/handler.js";

export const onRequest = ({ request, env }) => handleCms(request, env);
