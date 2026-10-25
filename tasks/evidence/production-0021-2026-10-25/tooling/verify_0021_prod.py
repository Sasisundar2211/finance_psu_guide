"""READ-ONLY production verifier for migration 0021 (D48). Run before and after APPLY.

    python verify_0021_prod.py

Guarded neon_prod identity check of the 0021 release worktree, one server-enforced READ ONLY transaction, aggregate
counts only (never an id, e-mail, key or nonce):
  ledger count, 0020 / 0021 recorded and their digests; homepage table present, slot count, overridden slots, what the
  public homepage function returns; the 0020 access figures (owner visible / unpublished, non-owner users and pairs,
  anonymous) so 0021 can be shown not to change them; payment/customer table counts (orders, entitlements, mock
  entitlements, payment anomalies, price plans, profiles, users).
Expected after 0021: ledger 20 with 0021 (sha256 as reviewed); 5 slots, 0 overridden, public homepage {}; every other
figure equal to the pre-apply baseline.
"""
import sys

sys.path.insert(0, r"D:/financepsuguide-0021-release/serverless/scripts")
import neon_prod  # noqa: E402

SQL = {
    "ledger": """SELECT count(*), max(sha256) FILTER (WHERE name = '0020_owner_full_access.sql'),
                        max(sha256) FILTER (WHERE name = '0021_homepage_content.sql') FROM psu_meta.applied_migrations""",
    "homepage": "SELECT to_regclass('cms.homepage_slots') IS NOT NULL",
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
    "money": """SELECT (SELECT count(*) FROM cms.orders), (SELECT count(*) FROM cms.entitlements),
                       (SELECT count(*) FROM cms.mock_entitlements), (SELECT count(*) FROM cms.payment_anomalies),
                       (SELECT count(*) FROM cms.price_plans) + (SELECT count(*) FROM cms.mock_price_plans),
                       (SELECT count(*) FROM public.profiles), (SELECT count(*) FROM neon_auth."user")""",
}


def main():
    env = neon_prod.load_env()
    neon_prod.identify(env)
    conn = neon_prod.connect(env)
    with conn.transaction():
        conn.execute("SET TRANSACTION READ ONLY")
        r = {k: conn.execute(q).fetchone() for k, q in SQL.items()}
        if r["homepage"][0]:
            slots, overridden = conn.execute(
                "SELECT count(*), count(*) FILTER (WHERE coalesce(title, subtitle, availability, image_alt) IS NOT NULL "
                "OR image_id IS NOT NULL) FROM cms.homepage_slots").fetchone()
            public = conn.execute("SELECT app_private.cms_public_homepage()").fetchone()[0]
    print(f"ledger: {r['ledger'][0]} applied; 0020 sha256 {(r['ledger'][1] or 'MISSING')[:12]}; "
          f"0021 sha256 {(r['ledger'][2] or 'not applied')[:12]}")
    print(f"homepage table: {'present: %d slots, %d overridden, public homepage %s' % (slots, overridden, public) if r['homepage'][0] else 'absent'}")
    print(f"assets: visible {r['assets'][0]}, unpublished {r['assets'][1]}")
    print(f"owner reads: visible {r['owner_read'][0]}/{r['assets'][0]}, unpublished {r['owner_read'][1]}/{r['assets'][1]}")
    print(f"non-owner users: {r['others'][0]}; with any readable asset: {r['others'][1]}; readable pairs: {r['others'][2]}")
    print(f"anonymous readable: {r['anonymous'][0]}")
    o, e, me, pa, pp, pr, u = r["money"]
    print(f"orders {o}; entitlements {e}; mock entitlements {me}; payment anomalies {pa}; price plans {pp}; "
          f"profiles {pr}; users {u}")


if __name__ == "__main__":
    main()
