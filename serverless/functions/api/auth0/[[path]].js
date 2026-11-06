// /api/auth0/* — D62 proof of concept (off unless AUTH0_POC=on; never on the production host). Logic: lib/auth0-poc.js.
import { handleAuth0 } from "../../../lib/auth0-poc.js";
import { neonWorkerSql } from "../../../lib/cms/handler.js";
import { neonD32 } from "../../../lib/d32.js";
import { neon } from "../../../lib/neon-http.js";

export const onRequest = ({ request, env, params }) =>
  handleAuth0(request, env, [].concat(params.path || []).join("/"), { sql: neonWorkerSql(env), d32: neonD32(env, neon) });
