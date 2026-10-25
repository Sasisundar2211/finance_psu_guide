"""READ-ONLY production access verifier for migration 0020 (D46). Run before and after APPLY.

    python verify_0020_prod.py

Uses the guarded neon_prod identity check of the 0020 release worktree and one server-enforced READ ONLY transaction.
Prints aggregate counts only (never an id, e-mail, key or nonce):
  ledger count and whether 0020 is recorded; owner count; visible / unpublished asset counts;
  owner readable visible / unpublished; per-role totals for non-owner users (how many can read anything, and the
  total readable pairs); anonymous readable count; published mocks the owner can take.
Expected after 0020: ledger 19 with 0020; owner reads every visible asset and no unpublished one; non-owner and
anonymous figures equal the pre-apply baseline.
"""
import sys

sys.path.insert(0, r"D:/financepsuguide-0020-release/serverless/scripts")
import neon_prod  # noqa: E402

SQL = {
    "ledger": "SELECT count(*), bool_or(name = '0020_owner_full_access.sql') FROM psu_meta.applied_migrations",
    "owners": "SELECT count(*) FROM cms.owners",
    "assets": """SELECT count(*) FILTER (WHERE app_private.cms_is_visible(a.id)),
                        count(*) FILTER (WHERE NOT app_private.cms_is_visible(a.id)) FROM cms.assets a""",
    "owner_read": """SELECT count(*) FILTER (WHERE app_private.cms_is_visible(a.id) AND app_private.cms_can_read(o.user_id, a.id)),
                            count(*) FILTER (WHERE NOT app_private.cms_is_visible(a.id) AND app_private.cms_can_read(o.user_id, a.id))
                     FROM cms.owners o CROSS JOIN cms.assets a""",
    "others": """SELECT count(DISTINCT u.id), count(DISTINCT u.id) FILTER (WHERE app_private.cms_can_read(u.id, a.id)),
                        count(*) FILTER (WHERE app_private.cms_can_read(u.id, a.id))
                 FROM neon_auth."user" u CROSS JOIN cms.assets a
                 WHERE NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id)""",
    "anonymous": "SELECT count(*) FILTER (WHERE app_private.cms_can_read(NULL, a.id)) FROM cms.assets a",
    "owner_mocks": """SELECT count(*), count(*) FILTER (WHERE app_private.cms_can_take_mock(o.user_id, m.id))
                      FROM cms.owners o CROSS JOIN cms.mock_tests m WHERE m.status = 'published'""",
}


def main():
    env = neon_prod.load_env()
    neon_prod.identify(env)
    conn = neon_prod.connect(env)
    with conn.transaction():
        conn.execute("SET TRANSACTION READ ONLY")
        r = {k: conn.execute(q).fetchone() for k, q in SQL.items()}
    print(f"ledger: {r['ledger'][0]} applied; 0020 recorded: {bool(r['ledger'][1])}")
    print(f"owners: {r['owners'][0]}")
    print(f"assets: visible {r['assets'][0]}, unpublished {r['assets'][1]}")
    print(f"owner reads: visible {r['owner_read'][0]}/{r['assets'][0]}, unpublished {r['owner_read'][1]}/{r['assets'][1]}")
    print(f"non-owner users: {r['others'][0]}; with any readable asset: {r['others'][1]}; readable pairs: {r['others'][2]}")
    print(f"anonymous readable: {r['anonymous'][0]}")
    print(f"published mocks: {r['owner_mocks'][0]}; owner can take: {r['owner_mocks'][1]}")


if __name__ == "__main__":
    main()
