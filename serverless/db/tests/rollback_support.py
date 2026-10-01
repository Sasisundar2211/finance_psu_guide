"""Rollback tests run on a database with EVERY migration applied. A migration can only be rolled back
after the newer ones that depend on it (e.g. 0010's orders reference 0009's mock plans), so a
fresh-apply down/up test first unwinds the later migrations (newest first) and re-applies them after."""
from pathlib import Path

DB = Path(__file__).resolve().parent.parent


def later_migrations(number):
    """[(up, down)] for every migration newer than `number` (e.g. "0009"), oldest first."""
    pairs = []
    for up in sorted((DB / "migrations").glob("*.sql")):
        if up.name[:4] > number:
            down = DB / "rollback" / up.name.replace(".sql", ".down.sql")
            if not down.exists():
                raise AssertionError(f"{up.name} has no rollback file; a rollback test of {number} cannot unwind it")
            pairs.append((up, down))
    return pairs


def unwind(run_as_owner, number):
    later = later_migrations(number)
    for _, down in reversed(later):
        run_as_owner(down)
    return later


def rewind(run_as_owner, later):
    for up, _ in later:
        run_as_owner(up)
