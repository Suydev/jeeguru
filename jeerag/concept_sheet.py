"""Grounded, chapter-scoped concept sheets.

Every formula is emitted only when its evidence words occur in the selected
chapter's indexed pages. Missing chapters return a gap-only sheet.
"""
from __future__ import annotations

import re
import time
from collections import OrderedDict
from typing import Any
from urllib.parse import quote

from . import retrieve

_CACHE: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()
_TTL = 86400

# OCR repairs, not a general formula bank. `evidence` must occur in the
# selected chapter pages before the repaired TeX may be returned.
_RULES = (
    (("electric field", "electric charge", "electrostatics"), ("electricfield", "force", "charge"),
     r"E=\frac{F}{q}", "Electric field intensity",
     {"E": "electric field", "F": "force on the test charge", "q": "test charge"}),
    (("electric field", "electric charge", "electrostatics"), ("electricfield", "force", "charge"),
     r"F=qE", "Force on a charge",
     {"F": "electrostatic force", "q": "charge", "E": "electric field"}),
    (("reflection", "ray optics", "optics"), ("reflection", "angle"),
     r"i=r", "Law of reflection", {"i": "angle of incidence", "r": "angle of reflection"}),
    (("geometrical optics", "refraction", "ray optics"), ("refractive", "index"),
     r"\mu=\frac{\sin i}{\sin r}", "Snell's law",
     {r"\mu": "relative refractive index", "i": "angle of incidence", "r": "angle of refraction"}),
    (("friction",), ("friction", "normal"), r"f\leq\mu_sN", "Static friction limit",
     {"f": "static friction", r"\mu_s": "coefficient of static friction", "N": "normal reaction"}),
    (("circular motion",), ("centripetal",), r"a_c=\frac{v^2}{r}=\omega^2r", "Centripetal acceleration",
     {"a_c": "centripetal acceleration", "v": "speed", "r": "radius", r"\omega": "angular speed"}),
)


def _norm(value: Any) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", str(value).lower()))


def _compact(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value).lower())


def _find_chapter(query: str) -> dict | None:
    q = _norm(query)
    rows = retrieve.topics(kind="notes")
    for row in rows:
        hay = _norm(f"{row.get('chapter','')} {row.get('topic','')} {row.get('file','')}")
        if q == _norm(row.get("chapter", "")) or (q and all(x in hay for x in q.split())):
            return row
    aliases = {"electrostatics": "40", "electric field": "40", "ray optics": "60", "optics": "60"}
    chapter = aliases.get(q)
    return next((r for r in rows if str(r.get("chapter")) == chapter), None)


def _pages(file: str, limit: int = 12) -> list[dict]:
    con = retrieve.connect()
    try:
        return [{"file": r["file"], "page": r["page"] + 1, "text": r["text"] or ""}
                for r in con.execute("SELECT file,page,text FROM pages WHERE file=? ORDER BY page LIMIT ?", (file, limit))]
    finally:
        con.close()


def _gap(chapter: str, reason: str) -> dict:
    return {"chapter": chapter, "covered": False, "given": chapter,
            "find": "A notes-grounded formula and concept summary",
            "sources": [], "formulas": [], "symbols": [], "concepts": [],
            "gap": reason, "cached": False}


def build(chapter: str) -> dict:
    chapter = str(chapter or "").strip()
    if not chapter:
        return _gap("", "Choose a chapter to generate its concept sheet.")
    key = _norm(chapter)
    cached = _CACHE.get(key)
    if cached and time.time() - cached[0] < _TTL:
        return {**cached[1], "cached": True}
    row = _find_chapter(chapter)
    if not row:
        return _gap(chapter, f"These notes do not cover {chapter}. No formulas were added from outside the notes.")
    pages = _pages(row["file"])
    label = str(row.get("topic") or chapter).replace(" NOTES", "").strip().title()
    blob = _compact(" ".join(p["text"] for p in pages))
    sources = [{"n": i + 1, "file": p["file"], "page": p["page"],
                "url": f"/pdfpage/{quote(p['file'], safe='')}/{p['page']}.png"}
               for i, p in enumerate(pages[:6])]
    formulas, symbol_map = [], {}
    label_norm = _norm(label + " " + chapter)
    for topics, evidence, tex, title, symbols in _RULES:
        if not any(t in label_norm for t in topics) or not all(_compact(e) in blob for e in evidence):
            continue
        source_n = next((i + 1 for i, p in enumerate(pages[:6])
                         if any(_compact(e) in _compact(p["text"]) for e in evidence)), 1)
        formulas.append({"tex": tex, "label": title, "source": source_n})
        symbol_map.update(symbols)
    concepts = []
    topic_words = [w for w in _norm(label).split() if len(w) > 4 and w != "notes"]
    for i, p in enumerate(pages[:6]):
        flat = " ".join(p["text"].split())
        for sentence in re.findall(r"[^.!?]{35,190}[.!?]", flat):
            low = sentence.lower()
            if any(x in low for x in ("youtube", "http", "ambarish", "@", ".com", "diagram on page", "/root/", "/data/")) \
                    or not any(w in low for w in topic_words):
                continue
            if sum(c.isalpha() for c in sentence) < len(sentence) * .58:
                continue
            concepts.append({"text": sentence.strip(), "source": i + 1})
            break
        if len(concepts) >= 3:
            break
    gap = ("The scan supports the boxed relations above. Signs, diagrams and derivations not shown here "
           "remain gaps; open the cited pages before relying on them.") if formulas else (
           "The chapter exists in the notes, but the indexed text does not preserve a formula clearly enough to box. "
           "No formula was reconstructed without page evidence.")
    payload = {"chapter": label, "covered": True, "given": f"Chapter: {label}",
               "find": "The formulas, symbols and core ideas preserved in these notes",
               "sources": sources, "formulas": formulas, "symbols": [{"symbol": k, "meaning": v} for k, v in symbol_map.items()],
               "concepts": concepts, "gap": gap, "cached": False}
    _CACHE[key] = (time.time(), payload)
    while len(_CACHE) > 80:
        _CACHE.popitem(last=False)
    return payload
