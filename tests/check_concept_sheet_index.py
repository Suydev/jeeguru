#!/usr/bin/env python3
"""Acceptance check for the concept-sheet library index.

Runs lane-free: boots the local webapp and validates GET /api/concept-sheets
against the shipped data — every notes file present in notes order, counts
equal to concept_notes.json, subjects taken from the authored notes (the
topics feed mislabels some), and every bank-chapter link naming a chapter
that really exists in the PYQ bank for that subject.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _free_port() -> int:
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


PORT = int(os.environ.get("JEEGURU_TEST_PORT") or _free_port())
BASE = f"http://127.0.0.1:{PORT}"


def fail(msg: str) -> None:
    print(f"FAIL: {msg}")
    raise SystemExit(1)


def get_json(path: str):
    with urllib.request.urlopen(BASE + path, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def wait(proc: subprocess.Popen[str]) -> None:
    for _ in range(80):
        if proc.poll() is not None:
            out = proc.stdout.read() if proc.stdout else ""
            fail(f"server exited early: {out[-800:]}")
        try:
            get_json("/api/health")
            return
        except Exception:
            time.sleep(0.25)
    fail("server did not become ready")


def main() -> int:
    env = dict(os.environ, PYTHONPATH=str(ROOT), JEEGURU_CONFIG=str(ROOT / ".x-nollm.json"))
    code = "from http.server import ThreadingHTTPServer; from jeeguru.webapp import Handler; ThreadingHTTPServer(('127.0.0.1', int(__import__('os').environ['JEEGURU_TEST_PORT'])), Handler).serve_forever()"
    env["JEEGURU_TEST_PORT"] = str(PORT)
    proc = subprocess.Popen([sys.executable, "-c", code], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        wait(proc)
        rows = get_json("/api/concept-sheets")
        if not isinstance(rows, list):
            fail("index is not a list")
        notes = json.loads((ROOT / "jeeguru" / "concept_notes.json").read_text(encoding="utf-8"))
        maths = json.loads((ROOT / "jeeguru" / "maths_concept_sheets.json").read_text(encoding="utf-8"))
        physics = json.loads((ROOT / "jeeguru" / "physics_concept_sheets.json").read_text(encoding="utf-8"))
        deep = json.loads((ROOT / "jeeguru" / "concept_topics_new.json").read_text(encoding="utf-8"))
        # Library = Chemistry notes rows + Maths sheets + 42 Physics
        # whole-notes sheets; the older 73 split Physics notes sheets
        # stay in concept_notes.json for topic fallback, unlisted.
        chem = sum(1 for v in notes.values() if v.get("subject") == "Chemistry")
        if len(rows) != chem + len(maths) + len(physics):
            fail(f"index has {len(rows)} rows, expected Chemistry {chem}"
                 f" + maths {len(maths)} + physics {len(physics)}")
        numbers = [r["chapterNo"] for r in rows]
        if numbers != sorted(numbers) or len(set(numbers)) != len(numbers):
            fail("rows are not in unique chapter-number order")

        from jeeguru import retrieve
        con = retrieve.connect()
        try:
            bank = {(r["chapter"].lower(), r["subject"].lower())
                    for r in con.execute("SELECT DISTINCT chapter, subject FROM questions WHERE chapter IS NOT NULL")}
        finally:
            con.close()

        bank_linked = 0
        syllabus_linked = 0
        for row in rows:
            note = (maths.get(row["file"][len("maths:"):])
                    if row["file"].startswith("maths:")
                    else physics.get(row["file"][len("physics:"):])
                    if row["file"].startswith("physics:")
                    else notes.get(row["file"]))
            if note is None:
                fail(f"index row for unknown notes file: {row['file']}")
            if not row["covered"]:
                fail(f"authored note not covered in index: {row['file']}")
            if row["subject"] != note.get("subject"):
                fail(f"subject for {row['file']} is {row['subject']}, note says {note.get('subject')}")
            # Physics/Maths library title+counts come from the deep
            # topic sheets (2026-12-12), not the chapter sheet.
            deep_entry = deep.get(f"{row['subject']}:{row['chapter']}") or {}
            want_title = deep_entry.get("title") or note.get("title")
            if row["title"] != want_title:
                fail(f"title mismatch for {row['file']}")
            for key, field in (("core", "core"), ("formulas", "formulas"),
                               ("patterns", "patterns"), ("remember", "remember")):
                want = (sum(len(t.get(field, [])) for t in deep_entry.get("topics", []))
                        if deep_entry.get("topics") else len(note.get(field, [])))
                if row["counts"][key] != want:
                    fail(f"count {key} mismatch for {row['file']}")
            if row["chapter"].lower() not in row["searchText"]:
                fail(f"searchText does not carry the chapter name for {row['file']}")
            if row.get("bankChapter"):
                bank_linked += 1
                if (row["bankChapter"].lower(), (row.get("bankSubject") or "").lower()) not in bank:
                    fail(f"bank link names a chapter the bank does not have: {row['bankChapter']} / {row.get('bankSubject')}")
            if row.get("syllabus"):
                syllabus_linked += 1
                for entry in row["syllabus"]:
                    if not entry.get("name"):
                        fail(f"syllabus entry without a name for {row['file']}")
                    if entry.get("priorityRank") is None and entry.get("weightageMarks") is None:
                        fail(f"syllabus entry without rank or weightage for {row['file']}")
            for idea in row.get("topIdeas", []):
                if not idea.get("idea") or not isinstance(idea.get("times"), int):
                    fail(f"top idea malformed for {row['file']}")
        if bank_linked < 70:
            fail(f"only {bank_linked} notes carry a bank-chapter link")
        if syllabus_linked < 70:
            fail(f"only {syllabus_linked} notes carry a syllabus link")
        # Every covered row must actually OPEN by its library file name
        # (2026-12-12: maths:/physics: prefixed names returned the gap
        # reply, so all Physics/Maths sheets looked uncovered live).
        from jeeguru import concept_sheet
        for row in rows:
            opened = concept_sheet.build(row["file"])
            if not opened.get("covered"):
                fail(f"sheet does not open by library name: {row['file']}")
        integration = next((r for r in rows if r["chapter"] == "Integration"), None)
        if not integration or integration["subject"] != "Mathematics":
            fail("Integration is not filed under Mathematics (topics-feed subject leak)")
        print(f"PASS: concept sheet index — {len(rows)} rows, {bank_linked} bank-linked, {syllabus_linked} syllabus-linked")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
