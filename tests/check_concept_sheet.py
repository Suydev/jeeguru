#!/usr/bin/env python3
"""Acceptance check for one-tap concept sheets.

Runs lane-free: it validates the pre-built concept notes against the real
SQLite index and hits the HTTP route through the local webapp. Sheets are
authored offline from the notes pages and shipped as data; the route only
looks them up, so no LLM lane is involved at all.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
def _free_port() -> int:
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


# OS-assigned port: parallel workstream gates must not collide on a fixed one.
PORT = int(os.environ.get("JEEGURU_TEST_PORT") or _free_port())
BASE = f"http://127.0.0.1:{PORT}"


def fail(msg: str) -> None:
    print(f"FAIL: {msg}")
    raise SystemExit(1)


def get_json(path: str) -> dict:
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


def assert_sheet(sheet: dict) -> None:
    for key in ("given", "find", "sources", "formulas", "symbols", "gap"):
        if key not in sheet:
            fail(f"covered sheet missing {key}")
    if not sheet.get("covered"):
        fail(f"covered chapter returned gap-only: {sheet.get('gap')}")
    if len(sheet.get("formulas") or []) < 1:
        fail("covered chapter has no boxed formula")
    # The redo: a covered sheet is a pre-built concept note in the
    # Revise Concept structure, not a scraped summary.
    if not sheet.get("title"):
        fail("covered sheet has no concept-note title")
    if len(sheet.get("core") or []) < 3:
        fail("covered sheet has no deep-core concept entries")
    if len(sheet.get("patterns") or []) < 3:
        fail("covered sheet has no How-JEE-Asks-It pattern rows")
    if len(sheet.get("remember") or []) < 2:
        fail("covered sheet has no Remember! traps")
    for entry in sheet.get("core") or []:
        if not entry.get("text"):
            fail("core entry without text")
    if len(sheet.get("sources") or []) < 1:
        fail("covered chapter has no source links")
    first = sheet["sources"][0]
    if not first.get("file") or not isinstance(first.get("page"), int) or first["page"] < 1:
        fail("source does not carry a real file + 1-based page")
    source_url = str(first.get("url", ""))
    if not source_url.startswith("/pdfpage/") or not source_url.endswith(f"/{first['page']}.png"):
        fail("source link does not use the real page-image route")
    from jeeguru import retrieve
    con = retrieve.connect()
    try:
        for src in sheet["sources"]:
            row = con.execute("SELECT kind FROM files WHERE file=?", (src["file"],)).fetchone()
            if not row or row["kind"] != "notes":
                fail(f"source file is not an indexed notes file: {src['file']}")
            hit = con.execute("SELECT 1 FROM pages WHERE file=? AND page=?",
                              (src["file"], src["page"] - 1)).fetchone()
            if not hit:
                fail(f"source page not in index: {src['file']} p.{src['page']}")
            want = "/pdfpage/" + urllib.parse.quote(src["file"], safe="") + f"/{src['page']}.png"
            if src.get("url") != want:
                fail(f"source url {src.get('url')} != page route {want}")
    finally:
        con.close()
    if not any("\\" in f.get("tex", "") or "=" in f.get("tex", "") for f in sheet["formulas"]):
        fail("formula summary does not carry renderable TeX")


def main() -> int:
    env = dict(os.environ, PYTHONPATH=str(ROOT), JEEGURU_CONFIG=str(ROOT / ".x-nollm.json"))
    code = "from http.server import ThreadingHTTPServer; from jeeguru.webapp import Handler; ThreadingHTTPServer(('127.0.0.1', int(__import__('os').environ['JEEGURU_TEST_PORT'])), Handler).serve_forever()"
    env["JEEGURU_TEST_PORT"] = str(PORT)
    proc = subprocess.Popen([sys.executable, "-c", code], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        wait(proc)
        sheet = get_json("/api/concept-sheet?chapter=" + urllib.parse.quote("Electric Field Notes"))
        assert_sheet(sheet)
        gap = get_json("/api/concept-sheet?chapter=" + urllib.parse.quote("Photosynthesis"))
        if gap.get("covered") or gap.get("formulas"):
            fail("uncovered topic produced invented coverage")
        if "do not cover" not in (gap.get("gap") or "").lower():
            fail("uncovered topic did not explain the honest gap")
        print("PASS: concept sheet covered chapter and honest gap path")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
