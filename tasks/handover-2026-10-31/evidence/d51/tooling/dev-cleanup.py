# Development branch only: removes rows the hosted suites created (titles "Test d50-..."). Run from serverless/ with scripts on the path.
import sys; sys.path.insert(0, 'scripts'); import neon_dev, psycopg
env = neon_dev.load_env(); neon_dev.verify_branch(env)
with psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True, connect_timeout=30) as db:
    for t in ("cms.blog_posts", "cms.announcements", "cms.courses"):
        print(t, db.execute(f"DELETE FROM {t} WHERE title LIKE 'Test d50-%%' OR title = 'Unsaved text'").rowcount)
    print('hero text rows', db.execute("UPDATE cms.homepage_slots SET hero_text = NULL WHERE slot = 'hero' AND hero_text IS NOT NULL").rowcount)
