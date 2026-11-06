# D62 proof-of-concept harness (development only)

**Mock provider.** Auth0 and MSG91 are simulated by `server.mjs`: it issues genuinely RS256-signed ID tokens and keeps the
"SMS" in an in-memory outbox. The handler (`lib/auth0-poc.js`), the page, and the SQL (all migrations + proposed 0026 on a
throwaway local PostgreSQL 18) are the real code. A pass here is **not** evidence of real SMS delivery or of a real tenant.

```sh
# 1. throwaway PostgreSQL 18 on 127.0.0.1:55432 (user/password postgres), as for db/tests
DB=$(PSU_TEST_PG_DSN=postgresql://postgres:postgres@127.0.0.1:55432/postgres python -I setup_db.py <worktree>)
# 2. harness (real handler + mock Auth0) — needs psql (libpq) on PATH or PSQL=...
node server.mjs <worktree> "$DB" 8793 &
# 3. browser test (playwright-core + Chrome); screenshots and e2e.txt to <out>
node e2e.mjs http://localhost:8793 "$DB" <out> "$(command -v psql)"
# 4. drop the database afterwards (it holds psu_worker grants that the SQL suite recreates)
psql postgresql://postgres:postgres@127.0.0.1:55432/postgres -c "DROP DATABASE \"$DB\" WITH (FORCE)"
```
