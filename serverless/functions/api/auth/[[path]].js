// /api/auth/* → Neon Auth, same-origin (D31.1), with the D32 limiter. Logic: lib/auth-proxy.js, lib/d32.js.
import { handleAuthProxy } from "../../../lib/auth-proxy.js";
import { neonD32 } from "../../../lib/d32.js";
import { neon } from "../../../lib/neon-http.js";

export const onRequest = ({ request, env, params }) =>
  handleAuthProxy(request, env, params.path, { d32: neonD32(env, neon) });
