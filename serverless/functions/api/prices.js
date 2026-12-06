// GET /api/prices — D86 public price list: on-sale prices of visible subjects, chapters and documents, and Free flags.
// Live from Postgres with a short public edge cache (lib/cms/handler.js, D22.1). Prices are display only:
// checkout re-reads the price inside the database (app_private.cms_create_order).
import { handleCms } from "../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
