"""Pre-built, notes-grounded concept sheets.

The sheets are authored offline from the actual notes pages (every formula,
pattern and trap traced to a page) and shipped as structured data in
``concept_notes.json``. This module only looks a chapter up and shapes the
payload — nothing is generated, scraped or reconstructed at request time.
A chapter with no authored note returns an honest gap, never filler.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import quote

from . import retrieve

_DATA: dict[str, dict[str, Any]] | None = None


def _load() -> dict[str, dict[str, Any]]:
    global _DATA
    if _DATA is None:
        path = Path(__file__).with_name("concept_notes.json")
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = {}
        _DATA = {str(k): v for k, v in raw.items() if isinstance(v, dict)}
    return _DATA


def _norm(value: Any) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", str(value).lower()))


def _find_row(query: str) -> dict | None:
    q = _norm(query)
    rows = retrieve.topics(kind="notes")
    for row in rows:
        hay = _norm(f"{row.get('chapter','')} {row.get('topic','')} {row.get('file','')}")
        if q == _norm(row.get("topic", "")) or q == _norm(row.get("chapter", "")) \
                or (q and all(x in hay for x in q.split())):
            return row
    aliases = {"electrostatics": "40", "electric field": "40", "ray optics": "60", "optics": "60"}
    chapter = aliases.get(q)
    return next((r for r in rows if str(r.get("chapter")) == chapter), None)


def _gap(chapter: str, reason: str) -> dict:
    return {"chapter": chapter, "covered": False, "given": chapter,
            "find": "A notes-grounded concept note",
            "sources": [], "formulas": [], "symbols": [], "concepts": [],
            "core": [], "callout": None, "patterns": [], "remember": [],
            "subject": "", "topic": "", "title": "", "thin": False,
            "gap": reason, "cached": False}


def build(chapter: str) -> dict:
    chapter = str(chapter or "").strip()
    if not chapter:
        return _gap("", "Choose a chapter to open its concept sheet.")
    row = _find_row(chapter)
    if not row:
        return _gap(chapter, f"These notes do not cover {chapter}. No concept note was added from outside the notes.")
    note = _load().get(str(row.get("file", "")))
    label = str(row.get("topic") or chapter).replace(" NOTES", "").strip().title()
    if not note:
        return _gap(label, f"The {label} notes are indexed, but their concept note has not been authored yet. "
                           "Nothing was reconstructed without reading the pages.")
    file = str(row.get("file", ""))
    cited: list[int] = []
    for group in (note.get("core", []), note.get("formulas", []), note.get("patterns", [])):
        for item in group:
            page = item.get("page")
            if isinstance(page, int) and page not in cited:
                cited.append(page)
    cited.sort()
    sources = [{"n": i + 1, "file": file, "page": p,
                "url": f"/pdfpage/{quote(file, safe='')}/{p}.png"}
               for i, p in enumerate(cited)]
    source_n = {p: i + 1 for i, p in enumerate(cited)}
    formulas = [{"tex": f["tex"], "label": f.get("label", ""), "source": source_n.get(f.get("page"), 1)}
                for f in note.get("formulas", [])]
    symbols: dict[str, str] = {}
    for f in note.get("formulas", []):
        for k, v in (f.get("symbols") or {}).items():
            symbols.setdefault(k, v)
    core = [{"text": c["text"], "marks": c.get("marks", []), "page": c.get("page")}
            for c in note.get("core", [])]
    concepts = [{"text": c["text"], "source": source_n.get(c.get("page"), 1)} for c in note.get("core", [])]
    gap = ("This chapter's notes are mostly worked examples; the note keeps only what the pages state plainly."
           if note.get("thin") else "")
    return {"chapter": note.get("chapter", label), "covered": True,
            "given": f"{note.get('subject', '')} · {note.get('chapter', label)}",
            "find": note.get("title", ""),
            "sources": sources, "formulas": formulas,
            "symbols": [{"symbol": k, "meaning": v} for k, v in symbols.items()],
            "concepts": concepts, "core": core,
            "callout": note.get("callout"),
            "patterns": [{"pattern": p["pattern"], "move": p["move"], "page": p.get("page")}
                         for p in note.get("patterns", [])],
            "remember": list(note.get("remember", [])),
            "subject": note.get("subject", ""), "topic": note.get("topic", ""),
            "title": note.get("title", ""), "thin": bool(note.get("thin")),
            "gap": gap, "cached": False}
