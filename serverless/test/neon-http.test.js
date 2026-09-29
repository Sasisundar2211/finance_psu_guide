// lib/neon-http.js — minimal Neon SQL-over-HTTP client that replaces @neondatabase/serverless
// on the Worker path (finding U1: the driver was ~90 % of the Functions bundle's start-up).
// Pins the wire format the driver used and the error shape mapDbError() depends on.
import { describe, expect, it, vi } from "vitest";
import { mapDbError } from "../lib/cms/neon-adapters.js";
import { neon, QUERY_TIMEOUT_MS } from "../lib/neon-http.js";

const URL_ = "postgresql://psu_worker:s3cret-pw@ep-cool-name-a1b2c3-pooler.c-4.ap-southeast-1.aws.neon.tech/neondb?sslmode=require";
const ok = (fields, rows) => new Response(JSON.stringify({
  command: "SELECT", rowCount: rows.length, rowAsArray: true,
  fields: fields.map(([name, dataTypeID]) => ({ name, dataTypeID })), rows }), { status: 200 });

describe("neon-http request", () => {
  it("posts to the api.<host>/sql endpoint with the driver's headers and body", async () => {
    const fetch = vi.fn(async () => ok([["r", 25]], [["x"]]));
    await neon(URL_, { fetch }).query("SELECT app_private.f($1, $2) AS r", ["a", null]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.c-4.ap-southeast-1.aws.neon.tech/sql");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "Neon-Connection-String": URL_, "Neon-Raw-Text-Output": "true", "Neon-Array-Mode": "true",
    });
    expect(JSON.parse(init.body)).toEqual({ query: "SELECT app_private.f($1, $2) AS r", params: ["a", null] });
  });

  it("encodes params like pg's prepareValue for the types the Worker sends", async () => {
    const fetch = vi.fn(async () => ok([["r", 25]], [["x"]]));
    await neon(URL_, { fetch }).query("q", [null, undefined, true, false, 5, "t", { a: 1 }]);
    expect(JSON.parse(fetch.mock.calls[0][1].body).params)
      .toEqual([null, null, "true", "false", "5", "t", '{"a":1}']);
  });

  it("refuses array params (pg array literals are not needed on the Worker path)", async () => {
    const fetch = vi.fn();
    await expect(neon(URL_, { fetch }).query("q", [[1, 2]])).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("neon-http results", () => {
  it("returns row objects with bool/json/jsonb/int parsed and text-like types as strings", async () => {
    const fetch = async () => ok(
      [["b", 16], ["j", 114], ["jb", 3802], ["i2", 21], ["i4", 23], ["i8", 20], ["t", 25], ["u", 2950], ["n", 3802]],
      [["t", '{"a":1}', '[{"id":"x"}]', "7", "42", "9007199254740993", "hello", "2d7d…", null]],
    );
    const rows = await neon(URL_, { fetch }).query("q", []);
    expect(rows).toEqual([{ b: true, j: { a: 1 }, jb: [{ id: "x" }], i2: 7, i4: 42, i8: "9007199254740993",
      t: "hello", u: "2d7d…", n: null }]);
  });

  it("parses 'f' as false (cms_nonce_superseded must not read a string as truthy)", async () => {
    const rows = await neon(URL_, { fetch: async () => ok([["r", 16]], [["f"]]) }).query("q", []);
    expect(rows[0].r).toBe(false);
  });

  it("returns [] for no rows (claim runner reads rows[0])", async () => {
    expect(await neon(URL_, { fetch: async () => ok([["r", 25]], []) }).query("q", [])).toEqual([]);
  });
});

describe("neon-http errors (fail closed, no secrets)", () => {
  it("HTTP 400 carries the SQLSTATE so mapDbError still maps PSU01/42501/28000", async () => {
    for (const [code, status] of [["PSU01", 409], ["42501", 403], ["28000", 401], ["PSU04", 404]]) {
      const fetch = async () => new Response(JSON.stringify({ message: "denied", code, severity: "ERROR" }), { status: 400 });
      const err = await neon(URL_, { fetch }).query("q", []).catch((e) => e);
      expect(err.code).toBe(code);
      expect(err.message).toBe("denied");
      expect(mapDbError(err).status).toBe(status);
    }
  });

  it("PSU09 keeps its message (mapDbError picks the conflict reason from it)", async () => {
    const fetch = async () => new Response(JSON.stringify({ message: "NOT_APPROVED", code: "PSU09" }), { status: 400 });
    const err = await neon(URL_, { fetch }).query("q", []).catch((e) => e);
    expect(mapDbError(err).code).toBe("NOT_APPROVED");
  });

  it("other HTTP errors and network failures reject without a code (→ 500 / 503, never a grant)", async () => {
    for (const fetch of [async () => new Response("bad gateway", { status: 502 }), async () => { throw new TypeError("net"); }]) {
      const err = await neon(URL_, { fetch }).query("q", []).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.code).toBeUndefined();
      expect(mapDbError(err)).toBe(err); // unknown → rethrown → generic 500
    }
  });

  it("a stalled database is aborted after the timeout and rejects without a code (fail closed)", async () => {
    // Settles ONLY when the client aborts, like a Neon endpoint that never answers.
    const fetch = vi.fn((url, init) => new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(init.signal.reason))));
    const started = Date.now();
    const err = await neon(URL_, { fetch, timeoutMs: 40 }).query("q", []).catch((e) => e);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(err.message).toBe("Database request timed out");
    expect(err.code).toBeUndefined();
    expect(mapDbError(err)).toBe(err);
    expect(String(err.message)).not.toContain("s3cret-pw");
  });

  it("every query carries an abort signal; the default timeout is 10 s", async () => {
    const fetch = vi.fn(async () => ok([["r", 25]], [["x"]]));
    await neon(URL_, { fetch }).query("q", []);
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(QUERY_TIMEOUT_MS).toBe(10_000);
  });

  it("a malformed success body rejects instead of returning undefined rows", async () => {
    const err = await neon(URL_, { fetch: async () => new Response("{}", { status: 200 }) }).query("q", []).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
  });

  it("rejects missing/invalid connection strings and never echoes the password", () => {
    for (const bad of ["", undefined, "https://u:s3cret-pw@h/db", "postgresql://h/db", "not a url s3cret-pw"]) {
      let err;
      try { neon(bad); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(Error);
      expect(String(err.message)).not.toContain("s3cret-pw");
    }
  });

  it("network error messages do not include the connection string", async () => {
    const err = await neon(URL_, { fetch: async () => { throw new Error("boom"); } }).query("q", []).catch((e) => e);
    expect(String(err.message)).not.toContain("s3cret-pw");
  });
});
