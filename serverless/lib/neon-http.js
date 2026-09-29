// Minimal Neon SQL-over-HTTP client for the Worker path (`psu_worker`, D31.3).
//
// Replaces @neondatabase/serverless here: the driver (~197 KB of the 225 KB Functions
// bundle, with WebSocket/Pool/TLS code the Worker never uses) was ~90 % of the Worker's
// start-up cost (finding U1, CPU p99 at the Workers Free 10 ms limit; scripts/profile-cpu.mjs).
// Same wire format as the driver's `neon(url).query(text, params)`: one HTTPS POST per query
// to https://api.<host minus first label>/sql. Errors keep the SQLSTATE in `code`, so
// mapDbError() and every fail-closed path behave exactly as before.
const TEXT = (v) => v;
const PARSERS = {
  16: (v) => v === "t", // bool
  21: Number, // int2
  23: Number, // int4
  114: JSON.parse, // json
  3802: JSON.parse, // jsonb
  // Everything else (text, uuid, int8, numeric, timestamps …) stays the raw text value.
};
const ERROR_FIELDS = ["severity", "code", "detail", "hint", "position", "where", "schema", "table",
  "column", "dataType", "constraint", "routine"];

function param(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) throw new TypeError("array parameters are not supported");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

// A stalled database must not hold a student's request open indefinitely: after this long the
// query is aborted and the caller's fail-closed path answers (500/503, never a grant). It is
// generous next to a Neon cold start (sub-second to a few seconds) and measured p99s of ~10 ms.
export const QUERY_TIMEOUT_MS = 10_000;

export function neon(connectionString, { fetch: fetchImpl = (...a) => fetch(...a), timeoutMs = QUERY_TIMEOUT_MS } = {}) {
  let url;
  try {
    url = new URL(String(connectionString || ""));
  } catch {
    url = null; // never echo the string: it carries the role's password
  }
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || !url.username || !url.hostname) {
    throw new Error("Invalid Neon connection string");
  }
  const endpoint = `https://${url.hostname.replace(/^[^.]+\./, "api.")}/sql`;
  const headers = {
    "Neon-Connection-String": String(connectionString),
    "Neon-Raw-Text-Output": "true",
    "Neon-Array-Mode": "true",
  };

  return {
    async query(text, params = []) {
      const body = JSON.stringify({ query: text, params: params.map(param) });
      const signal = AbortSignal.timeout(timeoutMs); // also bounds reading the response body
      let res;
      try {
        res = await fetchImpl(endpoint, { method: "POST", headers, body, signal });
      } catch {
        throw new Error(signal.aborted ? "Database request timed out" : "Error connecting to database");
      }
      if (res.status === 400) {
        const detail = await res.json().catch(() => ({}));
        const err = new Error(String(detail.message || "Database error"));
        for (const f of ERROR_FIELDS) if (detail[f] !== undefined) err[f] = detail[f];
        throw err;
      }
      if (!res.ok) throw new Error(`Database server error (HTTP ${res.status})`);
      const out = await res.json();
      if (!Array.isArray(out?.fields) || !Array.isArray(out?.rows)) throw new Error("Unexpected database response");
      const cols = out.fields.map((f) => [f.name, PARSERS[f.dataTypeID] || TEXT]);
      return out.rows.map((row) => Object.fromEntries(cols.map(([name, parse], i) =>
        [name, row[i] === null ? null : parse(row[i])])));
    },
  };
}
