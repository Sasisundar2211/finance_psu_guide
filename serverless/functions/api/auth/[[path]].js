// /api/auth/* → Neon Auth, same-origin (D31.1), with the D32 limiter. Logic: lib/auth-proxy.js, lib/d32.js.
// D62-3: with Option A on, GET /api/auth/token is answered by this Worker (lib/data-api-token.js) for every student.
import { handleAuthProxy } from "../../../lib/auth-proxy.js";
import { checkoutSession as liveSession } from "../../../lib/checkout.js"; // uncached (D54): the provider decides
import { neonD32 } from "../../../lib/d32.js";
import { handleDataApiToken } from "../../../lib/data-api-token.js";
import { neon } from "../../../lib/neon-http.js";

export const onRequest = async ({ request, env, params }) =>
  ([].concat(params.path || []).join("/") === "token" && await handleDataApiToken(request, env, { fetchSession: liveSession }))
  || handleAuthProxy(request, env, params.path, { d32: neonD32(env, neon) });
