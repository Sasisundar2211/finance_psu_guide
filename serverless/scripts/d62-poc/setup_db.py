"""D62 PoC harness: a throwaway local PostgreSQL 18 database with every migration, the PROPOSED 0026, two existing
students (one e-mail, one Google-style) and a published free AAI course. Never touches Neon. Prints the database name."""
import sys
from pathlib import Path

WT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(WT / "serverless/db/tests"))
import psycopg  # noqa: E402
from test_profiles_session import MIGRATIONS, OWNER, OWNER_PW, _apply_migration, _create_db, _dsn  # noqa: E402

name = _create_db()
_apply_migration(name, MIGRATIONS)
with psycopg.connect(_dsn(name), autocommit=True) as c:
    for email in ("existing.email@example.com", "existing.google@example.com"):
        u = c.execute('INSERT INTO neon_auth."user" (email, name, "emailVerified") VALUES (%s, %s, true) RETURNING id', (email, email.split("@")[0])).fetchone()[0]
        c.execute("INSERT INTO public.profiles (user_id) VALUES (%s)", (u,))
    c.execute("""INSERT INTO cms.courses (title, offering_kind, status, created_by, free_for_registered)
                 VALUES ('AAI Finance Course Bundle', 'generic', 'published', gen_random_uuid(), true)""")
with psycopg.connect(_dsn(name, OWNER, OWNER_PW), autocommit=True) as c:
    c.execute((WT / "serverless/db/proposed/0026_auth0_identity.sql").read_text(encoding="utf-8"))
print(name)
