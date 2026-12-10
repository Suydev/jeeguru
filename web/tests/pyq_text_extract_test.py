#!/usr/bin/env python3
"""Excerpt-extraction pin for the raw-CSS bug (Notebook screenshot, 2026-12-10).

Match-list bank records carry a TableGenerator <style> block in the stem.
The display sanitizer used to turn that block into inert *text*, and
html_to_text's tag-strip then left the CSS body standing as prose in
stem_text — the plain text every excerpt surface prints (Notebook bookmark
and missed-concept previews, Doubt Deck saves, related-PYQ lists, drill
speech text, the FTS search index). 434 bank stems carry such a block.

This test runs the REAL record (qid jaoe38c1lsf1p9jn — JEE Main 2024,
29 Jan Morning, Electromagnetic Induction) through the exact ingest
transforms and a full ingest, and asserts the served text is clean while
the table survives — as markup in stem_html, as words in stem_text.
Synthetic cases pin html_to_text against raw and entity-escaped
<style>/<script> blocks and prove ordinary maths text is untouched.

Run: python3 web/tests/pyq_text_extract_test.py
"""
from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from jeeguru.pyq_bank import html_to_text, ingest, sanitize_display_html, strip_images  # noqa: E402

QID = "jaoe38c1lsf1p9jn"
CSS_MARKERS = ("border-collapse", ".tg", "<style", "&lt;style")


def find_record() -> dict:
    papers = ROOT / "pyq-bank" / "papers"
    for path in sorted(papers.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if isinstance(data, dict) and QID in data:
            return data[QID]
    raise AssertionError(f"{QID} not found under {papers}")


def unpack(value) -> str:
    if isinstance(value, bytes):
        try:
            return zlib.decompress(value).decode("utf-8")
        except Exception:
            return value.decode("utf-8", "replace")
    return value or ""


def assert_clean(label: str, text: str) -> None:
    for marker in CSS_MARKERS:
        assert marker not in text, f"{label}: code-block residue {marker!r} in {text[:160]!r}"


def main() -> int:
    record = find_record()
    assert "<style" in (record.get("content") or ""), "record must carry the style block"

    # The exact transforms ingest applies.
    stem_html, _, _ = sanitize_display_html(record.get("content"), "stem")
    stem_text = html_to_text(strip_images(stem_html)[0])
    solution_html, _, _ = sanitize_display_html(record.get("solution"), "solution")
    solution_text = html_to_text(strip_images(solution_html)[0])
    assert_clean("stem_html", stem_html)
    assert_clean("stem_text", stem_text)
    assert_clean("solution_html", solution_html)
    assert_clean("solution_text", solution_text)
    for option in record.get("options") or []:
        clean, _, _ = sanitize_display_html(option.get("text"), "option")
        assert_clean("option_html", clean)
        assert_clean("option_text", html_to_text(strip_images(option.get("text") or "")[0]))

    # The table itself survives: real markup for the renderer, words for text.
    assert "<table" in stem_html, "match table must stay a table in stem_html"
    assert stem_text.startswith("Match List I with List II")
    assert "Gauss' law" in stem_text, "table rows must survive as text"
    assert "Choose the correct answer" in stem_text

    # Full ingest: the row the API actually serves.
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        (tmp_path / "papers").mkdir()
        src = next(
            p for p in sorted((ROOT / "pyq-bank" / "papers").glob("*.json"))
            if QID in json.loads(p.read_text(encoding="utf-8"))
        )
        (tmp_path / "papers" / src.name).write_bytes(src.read_bytes())
        db_path = tmp_path / "index.db"
        ingest(tmp_path, db_path)
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        row = con.execute(
            "SELECT stem_html, stem_text FROM questions WHERE qid = ?", (QID,)
        ).fetchone()
        con.close()
    assert row is not None, "ingested row missing"
    assert_clean("served stem_html", unpack(row["stem_html"]))
    assert_clean("served stem_text", unpack(row["stem_text"]))

    # Synthetic pins on the extractor itself.
    assert "border-collapse" not in html_to_text(
        '<p>A</p><style type="text/css">.tg {border-collapse:collapse;}</style><p>B</p>'
    )
    assert "alert" not in html_to_text("<p>A</p><script>alert(1)</script><p>B</p>")
    # Legacy sanitizer output: both tags entity-escaped, CSS body as prose.
    assert "border-collapse" not in html_to_text(
        '<p>A</p>&lt;style type="text/css"&gt;.tg {border-collapse:collapse;}&lt;/style&gt;<p>B</p>'
    )
    assert "alert" not in html_to_text("<p>A</p>&lt;script&gt;alert(1)&lt;/script&gt;<p>B</p>")
    # Ordinary maths prose is never eaten.
    assert html_to_text("<p>if a &lt; b and $x<1$</p>") == "if a < b and $x<1$"

    print("pyq_text_extract_test: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
