#!/usr/bin/env python3
"""Export every jeeguru user-data row to an output directory OUTSIDE Supabase.

    JEEGURU_CLOUD_DATABASE_URL=postgresql://... \
        python3 scripts/export_jeeguru_cloud_backup.py <outdir>
    python3 scripts/export_jeeguru_cloud_backup.py <outdir> --dsn postgresql://...

Writes <outdir>/jeeguru-cloud-<UTCSTAMP>/ containing:
  dump.sql       one transaction, restorable into a database built by
                 scripts/rebuild_jeeguru_cloud_db.py (psql -f dump.sql)
  <table>.csv    the same rows as CSV with header, for human reading
  manifest.json  timestamp, row counts, sha256 of every file, the
                 migration checksums the dump was taken against

Password hashes are exported as-is (argon2id PHC strings), so a restored
user logs in with the original password. Deliberately NOT exported:
sessions (live bearer tokens; restoring them would resurrect logins) and
login_attempts (transient throttle counters). Restored users log in fresh.

RPO: the coordinator schedules this every 24 h and copies the directory to
Drive jeeguru-backups/cloud-db/. The DSN is never printed or written.
"""
import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from psycopg import sql

# Foreign-key order: parents first, so dump.sql loads without deferral.
TABLES = ("accounts", "settings", "chats", "exchanges", "generated_items",
          "deck_entries", "runs")
PRIMARY_KEYS = {"settings": "account_id"}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def export(dsn: str, outroot: Path) -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    outdir = outroot / f"jeeguru-cloud-{stamp}"
    outdir.mkdir(parents=True, exist_ok=False)
    counts: dict[str, int] = {}
    # REPEATABLE READ: every table is read from one consistent snapshot.
    with psycopg.connect(dsn, prepare_threshold=None) as con:
        con.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        migrations = dict(con.execute(
            "SELECT filename, checksum FROM _jeerag_migrations ORDER BY filename"
        ).fetchall())
        lines = [
            f"-- jeeguru cloud user-data dump {stamp}",
            "-- load into a database built by scripts/rebuild_jeeguru_cloud_db.py",
            "BEGIN;",
        ]
        for table in TABLES:
            pk = PRIMARY_KEYS.get(table, "id")
            rows = con.execute(sql.SQL(
                "SELECT to_jsonb(t)::text FROM {} t ORDER BY {}").format(
                    sql.Identifier(table), sql.Identifier(pk))).fetchall()
            counts[table] = len(rows)
            lines.append(f"-- {table}: {len(rows)} rows")
            for (doc,) in rows:
                lines.append(sql.SQL(
                    "INSERT INTO {t} SELECT * FROM jsonb_populate_record(NULL::{t}, {d}::jsonb);"
                ).format(t=sql.Identifier(table), d=sql.Literal(doc)).as_string(con))
            with (outdir / f"{table}.csv").open("wb") as fh:
                with con.cursor().copy(sql.SQL(
                        "COPY (SELECT * FROM {} ORDER BY {}) TO STDOUT WITH (FORMAT csv, HEADER)"
                ).format(sql.Identifier(table), sql.Identifier(pk))) as copy:
                    for chunk in copy:
                        fh.write(chunk)
        lines.append("COMMIT;")
        (outdir / "dump.sql").write_text("\n".join(lines) + "\n", encoding="utf-8")
    files = sorted(p.name for p in outdir.iterdir())
    manifest = {
        "createdAt": stamp,
        "tables": list(TABLES),
        "rowCounts": counts,
        "excluded": {"sessions": "live bearer tokens",
                     "login_attempts": "transient throttle counters"},
        "migrations": migrations,
        "sha256": {name: sha256(outdir / name) for name in files},
    }
    (outdir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return outdir


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("outdir")
    ap.add_argument("--dsn", default=(os.environ.get("JEEGURU_CLOUD_DATABASE_URL")
                                or os.environ.get("JEERAG_CLOUD_DATABASE_URL")))
    args = ap.parse_args()
    if not args.dsn:
        sys.exit("set JEEGURU_CLOUD_DATABASE_URL (or pass --dsn)")
    outdir = export(args.dsn, Path(args.outdir))
    manifest = json.loads((outdir / "manifest.json").read_text())
    print(f"ok: {outdir}")
    for table, n in manifest["rowCounts"].items():
        print(f"  {table:16} {n} rows")
    print(f"  dump.sql sha256 {manifest['sha256']['dump.sql'][:16]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
