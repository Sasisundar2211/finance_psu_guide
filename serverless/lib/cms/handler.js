// Owner CMS entry point for Pages Functions: /api/admin/*, /api/assets/*, /api/catalog.
// Real adapters (Neon Auth session + current nonce, psu_worker, private R2); the core
// service and router are the supplied, tested package code (lib/cms/*.mjs).
import { neon } from "../neon-http.js";
import { createCmsHttp } from "./http.mjs";
import { createCmsAdapters, neonAuthSession } from "./neon-adapters.js";
import { createCmsService } from "./service.mjs";
import { withSessionMappingCache } from "./session-mapping-cache.js";
import { withAuth0Session } from "../auth0-poc.js";

const cachedNeonAuthSession = withSessionMappingCache(neonAuthSession); // one per isolate (D54)
// D62 PoC: an Auth0 session cookie answers only when AUTH0_POC=on off the production host; otherwise unchanged.
const sessionSource = withAuth0Session(cachedNeonAuthSession, (env) => neonWorkerSql(env));

export function neonWorkerSql(env) {
  return (text, params) => {
    // Checked per call so a missing secret surfaces as a mapped failure, never a stack trace.
    if (!env.NEON_WORKER_DATABASE_URL) throw new Error("NEON_WORKER_DATABASE_URL is not configured");
    return neon(env.NEON_WORKER_DATABASE_URL).query(text, params);
  };
}

export function handleCms(request, env, deps = {}) {
  const adapters = createCmsAdapters(request, env, {
    sql: deps.sql || neonWorkerSql(env),
    fetchSession: deps.fetchSession || sessionSource,
  });
  // cache / waitUntil: the D22.1 edge cache for public catalogue reads (injectable for tests).
  // analytics: D38-3 collection switch (wrangler.toml ANALYTICS_COLLECTION); off unless exactly "on".
  return createCmsHttp(createCmsService(adapters), {
    cache: deps.cache, waitUntil: deps.waitUntil,
    analytics: deps.analytics !== undefined ? deps.analytics === true : env.ANALYTICS_COLLECTION === "on",
  })(request);
}
