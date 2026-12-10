#!/usr/bin/env python3
"""Chapter Mastery Map gate: tiles over real meta + real drill stats.

Fails on a pristine tree (no masteryMap/MasteryMap), passes with the feature.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
sys.path.insert(0, str(ROOT))


def main() -> int:
    ok = True

    lib = WEB / "src" / "lib" / "masteryMap.ts"
    view = WEB / "src" / "components" / "drill" / "MasteryMap.tsx"
    for path in (lib, view):
        exists = path.exists()
        print(f"{'PASS' if exists else 'FAIL'}  {path.relative_to(ROOT)} exists")
        ok = ok and exists
    if not ok:
        print("CHECK: FAIL")
        return 1

    from jeeguru import pyq_drill, retrieve

    meta = pyq_drill.get_meta(retrieve.db_path())
    details = meta.get("chapterDetails") or []
    has_details = bool(details)
    print(f"{'PASS' if has_details else 'FAIL'}  meta exposes chapterDetails ({len(details)} chapters)")
    ok = ok and has_details

    names = {row["name"] for row in details}
    for required in ("Electrostatics", "Thermodynamics"):
        hit = any(name.startswith(required) for name in names)
        print(f"{'PASS' if hit else 'FAIL'}  meta names {required}")
        ok = ok and hit

    source = view.read_text(errors="ignore")
    for marker, why in (
        ("Not tried yet", "honest not-tried copy"),
        ("fetchPyqMeta", "bank counts come from /api/pyq/meta"),
        ("buildMasteryTiles", "tiles come from the shared builder"),
        ("onPickChapter", "tapping a chapter starts a drill on it"),
    ):
        hit = marker in source
        print(f"{'PASS' if hit else 'FAIL'}  MasteryMap.tsx: {why}")
        ok = ok and hit

    hardcoded = "19100" in source or "19,100" in source
    print(f"{'PASS' if not hardcoded else 'FAIL'}  MasteryMap.tsx hardcodes no bank count")
    ok = ok and not hardcoded

    # Dual chapter membership: chapter bank counts now sum to MORE than
    # scoredTotal — a dual-listed scored question counts once in every
    # chapter it belongs to.  Compute that expectation independently of
    # pyq_drill's counting code (plain bank rows + the sidecar + the
    # bank's own scored rule) so the TS gate asserts behaviour.
    import sqlite3

    extras = pyq_drill._extra_chapters()
    con = sqlite3.connect(retrieve.db_path())
    con.row_factory = sqlite3.Row
    try:
        all_rows = [dict(r) for r in con.execute(
            "SELECT qid,chapter_id,gap_flags,answer_text,answer_spec_json "
            "FROM questions")]
    finally:
        con.close()
    expected_sum = 0
    for row in all_rows:
        if pyq_drill._is_unscored(row):
            continue
        expected_sum += 1 + sum(
            1 for extra in extras.get(str(row["qid"]), [])
            if str(extra).casefold()
            != str(row.get("chapter_id") or "").casefold())
    meta["expectedChapterSum"] = expected_sum

    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as handle:
        json.dump(meta, handle)
        meta_path = handle.name
    proc = subprocess.run(
        ["node", "--no-warnings", str(WEB / "tests" / "mastery_map_test.ts"), meta_path],
        cwd=str(ROOT), capture_output=True, text=True, timeout=180,
    )
    sys.stdout.write(proc.stdout)
    if proc.stderr.strip():
        sys.stdout.write(proc.stderr)
    ok = ok and proc.returncode == 0

    print("CHECK:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
