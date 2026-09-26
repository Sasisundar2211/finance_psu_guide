// /api/auth/* → Neon Auth, same-origin (D31.1). Logic and allow-list: lib/auth-proxy.js.
import { handleAuthProxy } from "../../../lib/auth-proxy.js";

export const onRequest = ({ request, env, params }) => handleAuthProxy(request, env, params.path);
