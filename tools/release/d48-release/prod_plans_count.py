"""READ ONLY: number of production price-plan rows (course + mock), printed as one integer. No ids, no PII."""
import sys
sys.path.insert(0, '/Users/taylor/Desktop/finance-psu-handover/d48/serverless/scripts')
import neon_prod  # noqa: E402

env = neon_prod.load_env()
neon_prod.identify(env)
with neon_prod.connect(env) as c:
    c.autocommit = False
    c.execute("SET TRANSACTION READ ONLY")
    n = c.execute("SELECT (SELECT count(*) FROM cms.price_plans) + (SELECT count(*) FROM cms.mock_price_plans)").fetchone()[0]
    c.rollback()
print(n)
