"""Read-only E5 session watcher (phase9-development only).

Prints, for ONE non-test account, the live Neon Auth sessions by position and which
one holds the single-active-session claim. Never prints tokens, emails, IDs or nonces.

    python serverless/scripts/watch_sessions.py            # snapshot
    python serverless/scripts/watch_sessions.py --follow   # re-print on every change (Ctrl+C to stop)
"""
import sys
import time
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))
import neon_dev  # noqa: E402


def snapshot(c):
    c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
    users = c.execute("""SELECT id FROM neon_auth."user" WHERE email NOT LIKE 'psu9b-e2e-%%' ORDER BY "createdAt" """).fetchall()
    if len(users) != 1:
        return f"expected exactly one non-test account, found {len(users)}"
    uid = users[0][0]
    sessions = c.execute("""SELECT id, "createdAt", "expiresAt" > now() FROM neon_auth.session
                            WHERE "userId" = %s ORDER BY "createdAt", id""", (uid,)).fetchall()
    prof = c.execute("""SELECT active_session_id, active_session_created_at FROM public.profiles WHERE user_id = %s""",
                     (uid,)).fetchone()
    lines = [f"live sessions: {sum(1 for s in sessions if s[2])} (total rows {len(sessions)})"]
    claimed = prof[0] if prof else None
    for i, (sid, created, live) in enumerate(sessions, 1):
        tag = "  <- CLAIMED (active)" if sid == claimed else ""
        lines.append(f"  session #{i}: created {created:%H:%M:%S}Z live={live}{tag}")
    if claimed and claimed not in [s[0] for s in sessions]:
        lines.append(f"  claim points to a session that no longer exists (created {prof[1]:%H:%M:%S}Z) -> every browser must log in again")
    newest = sessions[-1][0] if sessions else None
    lines.append(f"claim is on the newest session: {claimed == newest if sessions else 'n/a'}")
    return "\n".join(lines)


def main():
    env = neon_dev.load_env()
    neon_dev.verify_branch(env)
    with psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True, connect_timeout=30) as c:
        last = None
        while True:
            snap = snapshot(c)
            if snap != last:
                print(time.strftime("[%H:%M:%S]"), snap, flush=True)
                last = snap
            if "--follow" not in sys.argv:
                return
            time.sleep(2)


if __name__ == "__main__":
    main()
