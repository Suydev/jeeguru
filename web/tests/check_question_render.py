#!/usr/bin/env python3
"""Question-rendering gate — the pin for the recurring raw/cut-off maths bug.

Layers, cheapest first:
1. bank_normalise_test.ts — the stored-text repair rules, including the
   2026-12-09 screenshot question's served stem (shredded <style> block,
   <br> inside maths spans).
2. question_render_test.ts — the same records through span extraction:
   every formula lifts out valid, no raw TeX signature left in prose.
3. bank_excerpt_test.ts + pyq_text_extract_test.py — the EXCERPT path
   (2026-12-10 Notebook raw-CSS bug): stem_text extraction and the client
   excerpt cleaner must never let a <style>/<script> block's contents
   through as prose, while the match table survives.
4. render_audit.py in a real browser over the pinned battery's own paper
   files: no raw LaTeX visible, no horizontal cut-off at 390px, no
   missing-content flag. (rendered_empty is excused only for segments
   whose source is an image — the audit reads text, an image-only option
   has none; the image itself is served from the data site.)
5. sheet_render_test.ts — the OTHER surfaces (2026-12-10 app-wide sweep):
   concept sheets (the Heat calorie segment + its marks pinned, the full
   stored sheet corpus scanned), the shared span repair for the bank's
   KaTeX-crashing shapes, and the Notebook/Doubt Deck excerpt helpers.

Run: python3 web/tests/check_question_render.py
The browser layer needs the Playwright venv render_audit.py re-execs into
and web/node_modules (vite) — same requirements as render_audit.py itself.
"""
import json
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
sys.path.insert(0, str(ROOT))

# The battery: the screenshot question plus the worst real shapes in the
# bank (style blocks, tables, <br> in maths, brace leaks, image options,
# phone-width spills). If a future change re-breaks any of these, this
# gate fails by name.
BATTERY = [
    "ml8t8nbm",  # JEE Main 2026 EM Waves match — the 2026-12-09 screenshot
    "mnswhuku",  # <style> + table + <br> in maths (Units & Measurements)
    "mnswhuh4",  # <style> + table + <br> in maths (SHM)
    "mnsik85s",  # <style> + table + <br> in maths (Units & Measurements)
    "ml8t8kw6",  # brace-leak span (Area Under The Curves)
    "ml8t8l4l",  # brace-leak span (Sets and Relations)
    "ml8t8m0n",  # <style> + table (Chemistry, Biomolecules)
    "ml8t8nyy",  # <style> + table (Chemistry, Practical Organic)
    "mnt2t766",  # <style> + table + <br> in maths (Coordination Compounds)
    "mnsik6vv",  # long table stem — spilled at 390px before .tex-inline
    "ml8t8kps",  # brace leak + maths options (Limits)
    "mnswhxjz",  # brace leak (Hyperbola)
    "ml7qknyw",  # image-only options (Electrochemistry plots)
    "jaoe38c1lsf1p9jn",  # <style> + table (EMI match) — CSS printed on Notebook cards, 2026-12-10
    "mnsik6f1",  # 2026-12-10 hanging-maths screenshot (Rotational Motion cylinder)
]

NODE_TESTS = ["bank_normalise_test.ts", "question_render_test.ts", "bank_excerpt_test.ts", "sheet_render_test.ts"]
PYTHON_TESTS = ["pyq_text_extract_test.py"]


def run_node_tests() -> bool:
    ok = True
    for name in NODE_TESTS:
        proc = subprocess.run(
            ["node", "--no-warnings", str(WEB / "tests" / name)],
            cwd=str(ROOT), capture_output=True, text=True, timeout=180,
        )
        sys.stdout.write(proc.stdout)
        sys.stdout.write(proc.stderr)
        print(f"{name}:", "PASS" if proc.returncode == 0 else "FAIL")
        ok = ok and proc.returncode == 0
    return ok


def run_python_tests() -> bool:
    ok = True
    for name in PYTHON_TESTS:
        proc = subprocess.run(
            [sys.executable, str(WEB / "tests" / name)],
            cwd=str(ROOT), capture_output=True, text=True, timeout=600,
        )
        sys.stdout.write(proc.stdout)
        sys.stdout.write(proc.stderr)
        print(f"{name}:", "PASS" if proc.returncode == 0 else "FAIL")
        ok = ok and proc.returncode == 0
    return ok


def find_paper_files() -> list[Path]:
    """Locate the pyq-bank paper files holding the battery qids."""
    papers_dir = ROOT / "pyq-bank" / "papers"
    wanted = set(BATTERY)
    found: dict[str, Path] = {}
    for path in sorted(papers_dir.glob("*.json")):
        if wanted <= set(found):
            break
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if isinstance(data, dict):
            for qid in wanted & set(data):
                found[qid] = path
    missing = wanted - set(found)
    if missing:
        print("battery qids not found in pyq-bank/papers:", sorted(missing))
    return sorted(set(found.values()))


def run_browser_gate() -> bool:
    from jeeguru.pyq_bank import ingest

    paper_files = find_paper_files()
    if not paper_files:
        print("browser gate: no battery paper files found — FAIL")
        return False
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        papers = tmp_path / "papers"
        papers.mkdir()
        for path in paper_files:
            (papers / path.name).write_bytes(path.read_bytes())
        db_path = tmp_path / "index.db"
        ingest(tmp_path, db_path)
        out_path = tmp_path / "audit.json"
        proc = subprocess.run(
            [sys.executable, str(WEB / "tests" / "render_audit.py"),
             "--bank", str(db_path), "--out", str(out_path)],
            cwd=str(ROOT), capture_output=True, text=True, timeout=1200,
        )
        sys.stdout.write(proc.stdout[-3000:])
        sys.stdout.write(proc.stderr[-1000:])
        if proc.returncode != 0 or not out_path.exists():
            print("browser gate: render_audit.py failed — FAIL")
            return False
        report = json.loads(out_path.read_text(encoding="utf-8"))
        records = {r["qid"]: r for r in report["records"]}
        # Which segments rendered empty AND have an image in their source?
        import sqlite3
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        con.row_factory = sqlite3.Row

        def unpack(value):
            if isinstance(value, bytes):
                try:
                    return zlib.decompress(value).decode("utf-8")
                except Exception:
                    return value.decode("utf-8", "replace")
            return value or ""

        image_segments: set[tuple[str, str]] = set()
        for row in con.execute("select qid, stem_html, options_json from questions"):
            qid = str(row["qid"])
            if "<img" in unpack(row["stem_html"]):
                image_segments.add((qid, "stem"))
            for opt in json.loads(row["options_json"] or "[]"):
                if "<img" in (opt.get("html") or opt.get("text") or ""):
                    image_segments.add((qid, f"option:{opt.get('id')}"))
        con.close()
        empty_image_only = {
            qid for (qid, _kind) in image_segments
            if all((qid, k) in image_segments
                   for k in [s["kind"] for s in report["segmentFailures"]
                             if s["qid"] == qid and "rendered_empty" in s["classes"]])
        }
        ok = True
        for qid in BATTERY:
            classes = set(records.get(qid, {}).get("classes", []))
            bad = classes - {"rendered_empty"}
            if "rendered_empty" in classes and qid not in empty_image_only:
                bad.add("rendered_empty")
            if bad:
                print(f"browser gate: {qid} FAILS — {sorted(bad)}")
                ok = False
            else:
                print(f"browser gate: {qid} clean")
        return ok


def main() -> int:
    ok = run_node_tests()
    ok = run_python_tests() and ok
    ok = run_browser_gate() and ok
    print("CHECK:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
