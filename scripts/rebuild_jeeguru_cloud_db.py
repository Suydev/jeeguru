#!/usr/bin/env python3
"""Apply migrations/ in order to an empty Supabase project or any Postgres.

    JEEGURU_CLOUD_DATABASE_URL=postgresql://... python3 scripts/rebuild_jeeguru_cloud_db.py
    python3 scripts/rebuild_jeeguru_cloud_db.py --dsn postgresql://...   # or explicit
    python3 scripts/rebuild_jeeguru_cloud_db.py --check   # list applied vs pending only

Each file runs once inside its own transaction and is recorded in
_jeerag_migrations with its sha256, so a re-run on an already-built
database applies only what is new. A checksum mismatch on an applied file
aborts: migrations are append-only (edit by adding 0004_..., never by
rewriting history). The DSN is never printed.
"""
import argparse
import hashlib
import os
import sys
from pathlib import Path

import psycopg

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"


def migration_files():
    files = sorted(p for p in MIGRATIONS.glob("*.sql") if p.name[:4].isdigit())
    if not files:
        sys.exit(f"no migrations found in {MIGRATIONS}")
    return files


def checksum(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def applied(con) -> dict:
    row = con.execute(
        "SELECT to_regclass('public._jeerag_migrations') IS NOT NULL").fetchone()
    if not row[0]:
        return {}
    return dict(con.execute(
        "SELECT filename, checksum FROM _jeerag_migrations").fetchall())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default=(os.environ.get("JEEGURU_CLOUD_DATABASE_URL")
                                or os.environ.get("JEERAG_CLOUD_DATABASE_URL")))
    ap.add_argument("--check", action="store_true",
                    help="report applied/pending without changing anything")
    args = ap.parse_args()
    if not args.dsn:
        sys.exit("set JEEGURU_CLOUD_DATABASE_URL (or pass --dsn)")

    files = migration_files()
    with psycopg.connect(args.dsn, autocommit=False) as con:
        done = applied(con)
        pending = []
        for path in files:
            sha = checksum(path)
            if path.name in done:
                if done[path.name] != sha:
                    sys.exit(f"ABORT: {path.name} changed after it was applied "
                             f"(db {done[path.name][:12]} != file {sha[:12]}); "
                             "add a new migration instead")
                print(f"applied  {path.name}  {sha[:12]}")
            else:
                pending.append((path, sha))
        if args.check:
            for path, sha in pending:
                print(f"pending  {path.name}  {sha[:12]}")
            return 0
        for path, sha in pending:
            con.execute(path.read_text(encoding="utf-8"))
            con.execute(
                "INSERT INTO _jeerag_migrations (filename, checksum) VALUES (%s, %s)",
                (path.name, sha))
            con.commit()
            print(f"APPLIED  {path.name}  {sha[:12]}")
        n_tables = con.execute(
            "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'").fetchone()[0]
        print(f"ok: {len(done) + len(pending)} migrations recorded, "
              f"{n_tables} public tables")
    return 0


if __name__ == "__main__":
    sys.exit(main())
