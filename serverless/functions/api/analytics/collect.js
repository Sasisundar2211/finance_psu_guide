// POST /api/analytics/collect — opted-in first-party usage beacon (REQ-ANALYTICS-01, DECISIONS.md D38-2..6).
// Refused (404 COLLECTION_OFF) unless ANALYTICS_COLLECTION is "on"; validated by lib/analytics.mjs and again in SQL.
import { handleCms } from "../../../lib/cms/handler.js";

export const onRequest = ({ request, env, waitUntil }) => handleCms(request, env, { waitUntil });
