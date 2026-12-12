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
_LINKS: dict[str, dict[str, Any]] | None = None
_TOPICS: dict[str, dict[str, Any]] | None = None
_INDEX: list[dict[str, Any]] | None = None
_MATHS: dict[str, dict[str, Any]] | None = None
_PHYSICS: dict[str, dict[str, Any]] | None = None
_NEW_TOPICS: dict[str, dict[str, Any]] | None = None

# The files table stores subjects lowercase ("maths"); the library's
# display subjects are the authored notes' ("Mathematics"). A chapter
# whose sheet is not authored yet must still land in the same library
# group as its authored siblings, not in a lowercase group of its own.
_DISPLAY_SUBJECTS = {"physics": "Physics", "chemistry": "Chemistry",
                     "maths": "Mathematics"}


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


def _load_links() -> dict[str, dict[str, Any]]:
    """The verified note -> syllabus/bank join (``concept_links.json``).

    Hand-built data, never a runtime fuzzy match: a note with no entry
    simply has no syllabus chips and no drill target.
    """
    global _LINKS
    if _LINKS is None:
        path = Path(__file__).with_name("concept_links.json")
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = {}
        _LINKS = {str(k): v for k, v in raw.items()
                  if isinstance(v, dict) and not k.startswith("_")}
    return _LINKS


_SUBJECT_ALIASES = {"maths": "mathematics", "math": "mathematics"}


def _link_for(file: str, note: dict[str, Any] | None) -> dict[str, Any]:
    """The note's syllabus/bank link, dropped whole when its bank
    subject differs from the note's own subject. The Physics
    basic-maths tool chapters (Pre Calculus, Differentiation,
    Application of Derivatives, Integration, Vectors) must never
    surface Mathematics PYQs, syllabus chips or top ideas — those
    questions belong to Maths, not Physics (Suyash, 2026-12-11).
    A link with no bank subject (syllabus-only) is kept only when it
    is not one of those cross-subject joins, which the data no
    longer carries; the guard here is the bank-subject mismatch."""
    link = _load_links().get(file, {})
    bank_subject = str(link.get("bankSubject") or "").strip().lower()
    if not bank_subject or not note:
        return link
    note_subject = str(note.get("subject") or "").strip().lower()
    bank_subject = _SUBJECT_ALIASES.get(bank_subject, bank_subject)
    note_subject = _SUBJECT_ALIASES.get(note_subject, note_subject)
    return link if bank_subject == note_subject else {}


def _load_topics() -> dict[str, dict[str, Any]]:
    """Topic-level sheets (``concept_topics.json``): a chapter's sheet
    broken into its own topics, each authored from the same notes pages
    with the same page-traced discipline. Keyed by notes file, exactly
    like ``concept_notes.json``; a chapter with no entry simply has no
    topic split yet and keeps its chapter-level sheet."""
    global _TOPICS
    if _TOPICS is None:
        path = Path(__file__).with_name("concept_topics.json")
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = {}
        _TOPICS = {str(k): v for k, v in raw.items()
                   if isinstance(v, dict) and isinstance(v.get("topics"), list)}
    return _TOPICS


def _load_maths() -> dict[str, dict[str, Any]]:
    """Maths sheets (``maths_concept_sheets.json``), keyed by PYQ-bank
    chapter. Built PYQ-first (Suyash, 2026-12-11): the Maths notes
    alone sit below PYQ level, so each sheet is weighted by every JEE
    Main Maths question 2020-2026 in that chapter, with the notes
    headings as coverage check and an NCERT HOTS callout inside the
    sheet (never a separate NCERT sheet). Bonus concepts felt via
    PYQs sit last in each sheet. Page chips are real: an item carries
    a page only on a strong match against the finished Maths OCR
    index (notesSlug + page); unmatched items stay page None."""
    global _MATHS
    if _MATHS is None:
        path = Path(__file__).with_name("maths_concept_sheets.json")
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = {}
        _MATHS = {str(k): v for k, v in raw.items() if isinstance(v, dict)}
    return _MATHS

def _load_physics() -> dict[str, dict[str, Any]]:
    """Physics whole-notes sheets (``physics_concept_sheets.json``),
    keyed by chapter. Built 2026-12-11: one worker per chapter read
    ALL stored OCR notes pages page 1 to end (42 chapters, 1,941
    pages, PDF = pictures = text = index) plus all chapter PYQs
    Main+Advanced 2019-2026 with solutions; bonus last, NCERT HOTS
    inside. These 42 consolidated chapters are the Physics library;
    the older 73 split notes sheets stay in ``concept_notes.json``
    for topic/teacher fallback but no longer list as duplicates.
    Page chips are real best-notes pages; those PDFs are not
    published yet, so chips render as page labels, never links.
    Mathematical Tools carries no PYQ link: bank vector questions
    are Mathematics, not Physics (Suyash, 2026-12-11)."""
    global _PHYSICS
    if _PHYSICS is None:
        path = Path(__file__).with_name("physics_concept_sheets.json")
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = {}
        _PHYSICS = {str(k): v for k, v in raw.items() if isinstance(v, dict)}
    return _PHYSICS


def _load_new_topics() -> dict[str, dict[str, Any]]:
    """Deep topic sheets for the consolidated Physics/Maths chapters
    (``concept_topics_new.json``, Suyash 2026-12-12: topic-wise sheets
    inside the chapter like the old structure, never one chapter one
    sheet; deep rebuild — Physics from best-notes plus Ambarish Sir's
    notes whole plus chapter PYQs, Maths concepts weighted from the
    PYQ side with notes support, Chemistry untouched as reference).
    Each topic carries its exact authored ``pyqIds``/``pyqs`` rows
    (every PYQ in exactly one topic of its subject, zero overlap);
    zero-PYQ topics are teaching/revision topics kept on purpose.
    Mathematical Tools vector PYQs (34, home topics 6-8) are linked
    and cross-shown in Mathematics Vector Algebra topics by method
    (rows carry ``crossLink``; Suyash 2026-12-12) — displayed slots
    count them in both chapters, unique questions count them once.
    Each chapter also carries ``derivations`` (section 7 add-on,
    Suyash 2026-12-12): authored derivations tagged to their topic,
    served on that topic's sheet after Linked PYQs. Chemistry
    derivations live the same way in ``concept_topics.json``;
    reaction/fact chapters carry an honest empty list with
    ``derivationsNoneReason`` — none invented."""
    global _NEW_TOPICS
    if _NEW_TOPICS is None:
        path = Path(__file__).with_name("concept_topics_new.json")
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = {}
        _NEW_TOPICS = {str(k): v for k, v in raw.items()
                       if isinstance(v, dict) and isinstance(v.get("topics"), list)}
    return _NEW_TOPICS


def _resolve_bank_topic(bank_subject: str, bank_chapter: str, name: str) -> str:
    """Best real bank topic tag for a topic sheet, by word overlap with
    the chapter's actual bank topics — related PYQs stay connected."""
    if not bank_subject or not bank_chapter:
        return ""
    key = (bank_subject.casefold(), bank_chapter.casefold())
    counts = _TOPIC_COUNTS.get(key)
    if counts is None:
        try:
            from . import pyq_drill
            counts = pyq_drill.topic_question_counts(
                bank_subject, bank_chapter, retrieve.db_path())
        except Exception:
            counts = {}
        _TOPIC_COUNTS[key] = counts
    def norm_words(text: str) -> set[str]:
        return {w[:-1] if len(w) > 3 and w.endswith("s") else w
                for w in re.findall(r"[a-z0-9]+", text.lower())}
    want = norm_words(name)
    best, best_score = "", 0
    for topic in counts:
        score = len(want & norm_words(topic))
        if score > best_score:
            best, best_score = topic, score
    return best if best_score else ""


def _authored_pyqs(entry: dict[str, Any]) -> list[dict[str, Any]] | None:
    """The topic's exact authored PYQ rows, or None when the topic
    carries no authored list (older data falls back to the bank-topic
    join). An authored empty list is real: a teaching-only topic."""
    rows = entry.get("pyqs")
    if not isinstance(rows, list):
        return None
    return [{"qid": str(r["qid"]), "exam": r.get("exam"),
             "year": r.get("year"), "type": r.get("type")}
            for r in rows if isinstance(r, dict) and r.get("qid")]


def _new_topic_summaries(subject: str, chapter: str, bank_chapter: str,
                         bank_subject: str) -> list[dict[str, Any]]:
    data = _load_new_topics().get(f"{subject}:{chapter}") or {}
    out = []
    for entry in data.get("topics", []):
        if not isinstance(entry, dict) or not entry.get("name"):
            continue
        authored = _authored_pyqs(entry)
        if authored is not None:
            pyq_count = len(authored)
        else:
            bank_topic = _resolve_bank_topic(bank_subject, bank_chapter, entry["name"])
            link = {"bankChapter": bank_chapter, "bankSubject": bank_subject}
            pyq_count = _topic_pyq_count(link, {"bankTopic": bank_topic}) if bank_topic else 0
        out.append({"name": entry["name"], "title": entry.get("title", ""),
                    "counts": _entry_counts(entry),
                    "pyqCount": pyq_count})
    return out


def _entry_counts(entry: dict[str, Any]) -> dict[str, int]:
    return {"core": len(entry.get("core", [])),
            "formulas": len(entry.get("formulas", [])),
            "patterns": len(entry.get("patterns", [])),
            "remember": len(entry.get("remember", []))}


_TOPIC_COUNTS: dict[tuple[str, str], dict[str, int]] = {}


def _topic_pyq_count(link: dict[str, Any], topic_entry: dict[str, Any]) -> int:
    """Linked-question count for one topic, from the chapter's batched
    counts (one database query per chapter, not per topic)."""
    bank_topic = str(topic_entry.get("bankTopic") or "").strip()
    bank_chapter = str(link.get("bankChapter") or "").strip()
    bank_subject = str(link.get("bankSubject") or "").strip()
    if not bank_topic or not bank_chapter or not bank_subject:
        return 0
    key = (bank_subject.casefold(), bank_chapter.casefold())
    counts = _TOPIC_COUNTS.get(key)
    if counts is None:
        from . import pyq_drill
        counts = pyq_drill.topic_question_counts(
            bank_subject, bank_chapter, retrieve.db_path())
        _TOPIC_COUNTS[key] = counts
    # Bank topic tags match case-insensitively in list_topic_questions;
    # keep the same rule here.
    if bank_topic in counts:
        return counts[bank_topic]
    folded = bank_topic.casefold()
    return sum(n for topic, n in counts.items()
               if topic.casefold() == folded)


def _topic_pyqs(link: dict[str, Any], topic_entry: dict[str, Any]) -> list[dict[str, Any]]:
    """The bank questions linked to one topic sheet: the chapter's
    verified bank join (concept_links) plus the topic's bank topic tag.
    No bank topic, or no bank chapter — no links, honestly empty."""
    bank_topic = str(topic_entry.get("bankTopic") or "").strip()
    bank_chapter = str(link.get("bankChapter") or "").strip()
    bank_subject = str(link.get("bankSubject") or "").strip()
    if not bank_topic or not bank_chapter or not bank_subject:
        return []
    from . import pyq_drill
    return pyq_drill.list_topic_questions(
        bank_subject, bank_chapter, bank_topic, retrieve.db_path())


def _topic_summaries(file: str, link: dict[str, Any]) -> list[dict[str, Any]] | None:
    """Topic list for one notes file, or None when the chapter has no
    topic split. Counts are the topics' real contents; pyqCount is the
    live bank count for the topic's tag triple."""
    data = _load_topics().get(file)
    if not data:
        return None
    out = []
    for entry in data["topics"]:
        if not isinstance(entry, dict) or not entry.get("name"):
            continue
        out.append({"name": entry["name"], "title": entry.get("title", ""),
                    "counts": _entry_counts(entry),
                    "pyqCount": _topic_pyq_count(link, entry)})
    return out or None


def index() -> list[dict[str, Any]]:
    """The concept-sheet library: one row per notes file, in notes order.

    Subjects and titles come from the authored notes (the topics feed's
    subject column mislabels some chapters). A notes file whose note has
    not been authored appears with ``covered`` False and no counts, so
    the library can show the gap instead of hiding the chapter.
    """
    global _INDEX
    if _INDEX is not None:
        return _INDEX
    notes = _load()
    links = _load_links()
    rows: list[dict[str, Any]] = []
    physics = _load_physics()
    for row in retrieve.topics(kind="notes"):
        file = str(row.get("file", ""))
        note = notes.get(file)
        if physics and note and note.get("subject") == "Physics":
            # Superseded in the library by the 42 whole-notes sheets
            # below; kept in concept_notes.json for topic fallback.
            continue
        link = _link_for(file, note)
        label = str(row.get("topic") or "").replace(" NOTES", "").strip().title()
        hay = [label, str(row.get("topic", ""))]
        counts = {"core": 0, "formulas": 0, "patterns": 0, "remember": 0}
        if note:
            counts = {"core": len(note.get("core", [])),
                      "formulas": len(note.get("formulas", [])),
                      "patterns": len(note.get("patterns", [])),
                      "remember": len(note.get("remember", []))}
            hay += [str(note.get("chapter", "")), str(note.get("title", "")),
                    str(note.get("topic", ""))]
            hay += [str(f.get("label", "")) for f in note.get("formulas", [])]
            hay += [str(p.get("pattern", "")) for p in note.get("patterns", [])]
        summaries = _topic_summaries(file, link) if note else None
        if summaries:
            # The chapter's content now lives in its topic sheets: the
            # library counts are the topics' real totals, so the card
            # never quotes numbers the chapter no longer holds.
            counts = {key: sum(s["counts"][key] for s in summaries)
                      for key in counts}
            hay += [s["name"] for s in summaries]
            hay += [s["title"] for s in summaries]
        hay += [str(link.get("bankChapter", ""))]
        hay += [str(s.get("name", "")) for s in link.get("syllabus", [])]
        try:
            chapter_no = int(str(row.get("chapter", "0")).strip())
        except ValueError:
            chapter_no = 0
        rows.append({
            "file": file,
            "chapterNo": chapter_no,
            "chapter": (note or {}).get("chapter", label),
            "topic": (note or {}).get("topic", ""),
            "title": (note or {}).get("title", ""),
            "subject": (note or {}).get("subject", "") or _DISPLAY_SUBJECTS.get(
                str(row.get("subject", "")).strip().lower(),
                str(row.get("subject", ""))),
            "thin": bool((note or {}).get("thin")),
            "covered": note is not None,
            "counts": counts,
            "syllabus": link.get("syllabus", []),
            "topIdeas": link.get("topIdeas", []),
            "bankChapter": link.get("bankChapter"),
            "bankSubject": link.get("bankSubject"),
            "topicCount": len(summaries) if summaries else 0,
            "topics": summaries or [],
            "searchText": " ".join(hay).lower(),
        })
    for i, (chapter, note) in enumerate(sorted(
            _load_maths().items(),
            key=lambda kv: -int((kv[1].get("pyqEvidence") or {})
                                .get("asked2020_2026") or 0))):
        summaries = _new_topic_summaries("Mathematics", chapter, chapter, "mathematics")
        counts = _entry_counts(note)
        title = str(note.get("title", ""))
        if summaries:
            counts = {key: sum(t["counts"][key] for t in summaries) for key in counts}
            title = str((_load_new_topics().get(f"Mathematics:{chapter}") or {}).get("title") or title)
        hay = [chapter, title, str(note.get("topic", ""))]
        hay += [str(f.get("label", "")) for f in note.get("formulas", [])]
        hay += [str(p.get("pattern", "")) for p in note.get("patterns", [])]
        hay += [t["name"] for t in summaries] + [t["title"] for t in summaries]
        rows.append({
            "file": f"maths:{chapter}",
            "chapterNo": 1000 + i,
            "chapter": chapter,
            "topic": note.get("topic", ""),
            "title": title,
            "subject": "Mathematics",
            "thin": False,
            "covered": True,
            "counts": counts,
            "syllabus": [],
            "topIdeas": [],
            "bankChapter": chapter,
            "bankSubject": "mathematics",
            "topicCount": len(summaries),
            "topics": summaries,
            "searchText": " ".join(hay).lower(),
        })
    for i, (chapter, note) in enumerate(sorted(
            physics.items(),
            key=lambda kv: -int((kv[1].get("pyqEvidence") or {})
                                .get("asked2019_2026") or 0))):
        summaries = _new_topic_summaries("Physics", chapter, str(note.get("bankChapter") or ""), str(note.get("bankSubject") or ""))
        counts = _entry_counts(note)
        title = str(note.get("title", ""))
        if summaries:
            counts = {key: sum(t["counts"][key] for t in summaries) for key in counts}
            title = str((_load_new_topics().get(f"Physics:{chapter}") or {}).get("title") or title)
        hay = [chapter, title, str(note.get("topic", ""))]
        hay += [str(f.get("label", "")) for f in note.get("formulas", [])]
        hay += [str(p.get("pattern", "")) for p in note.get("patterns", [])]
        hay += [t["name"] for t in summaries] + [t["title"] for t in summaries]
        rows.append({
            "file": f"physics:{chapter}",
            "chapterNo": 2000 + i,
            "chapter": chapter,
            "topic": note.get("topic", ""),
            "title": title,
            "subject": "Physics",
            "thin": False,
            "covered": True,
            "counts": counts,
            "syllabus": [],
            "topIdeas": [],
            "bankChapter": note.get("bankChapter"),
            "bankSubject": note.get("bankSubject"),
            "topicCount": len(summaries),
            "topics": summaries,
            "searchText": " ".join(hay).lower(),
        })
    rows.sort(key=lambda r: r["chapterNo"])
    _INDEX = rows
    return rows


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
    aliases = {"electrostatics": "40", "electric field": "40", "ray optics": "60", "optics": "60",
               # The notes file itself is named "73 Experimentsal Physics"
               # (source typo), so the correctly spelled query never matches.
               "experimental physics": "73"}
    chapter = aliases.get(q)
    return next((r for r in rows if str(r.get("chapter")) == chapter), None)


def _gap(chapter: str, reason: str) -> dict:
    return {"chapter": chapter, "covered": False, "given": chapter,
            "find": "A notes-grounded concept note",
            "sources": [], "formulas": [], "symbols": [], "concepts": [],
            "core": [], "callout": None, "patterns": [], "remember": [], "bonus": [],
            "subject": "", "topic": "", "title": "", "thin": False,
            "gap": reason, "cached": False}


def _core_figures(item: dict[str, Any], file: str, label: str) -> list[dict[str, Any]]:
    """The notes figures verified onto one core point, shaped as the
    diagram slides every other surface uses ({src, alt, title}). The
    authored data carries only {path, page} — the hand-verified join,
    never a runtime match; a point with no verified figure has none."""
    out: list[dict[str, Any]] = []
    for fig in item.get("figures") or []:
        if not isinstance(fig, dict):
            continue
        path = str(fig.get("path") or "").lstrip("/")
        if not path:
            continue
        page = fig.get("page")
        out.append({"src": f"/{path}",
                    "alt": f"Notes diagram — {label}" if label else "Notes diagram",
                    "title": f"{file} · p.{page}" if isinstance(page, int) else file,
                    "page": page if isinstance(page, int) else None})
    return out


def _shape_payload(entry: dict[str, Any], file: str, *, chapter: str,
                   given: str, find: str, subject: str, topic: str,
                   title: str, thin: bool, gap: str) -> dict:
    """The NoteCard payload for one authored entry (a whole chapter's
    note, or one topic's sheet) — identical shaping for both, so a topic
    sheet renders exactly like the chapter sheets students know."""
    # A cited page is (notes slug, page): Maths sheets span several
    # notes chapters, so page alone would collide. Maths notes PDFs
    # are not published yet, so their source url stays empty and the
    # chip renders as a real-page label, never a broken link.
    cited: list[tuple[str, int]] = []
    for group in (entry.get("core", []), entry.get("formulas", []), entry.get("patterns", [])):
        for item in group:
            page = item.get("page")
            key = (str(item.get("notesSlug") or file), page)
            if isinstance(page, int) and key not in cited:
                cited.append(key)
    cited.sort()
    sources = [{"n": i + 1, "file": f, "page": p,
                "url": ("" if f != file or file.startswith(("maths:", "physics:"))
                        else f"/pdfpage/{quote(file, safe='')}/{p}.png")}
               for i, (f, p) in enumerate(cited)]
    source_n = {key: i + 1 for i, key in enumerate(cited)}

    def _src(item: dict[str, Any]) -> int:
        return source_n.get((str(item.get("notesSlug") or file),
                             item.get("page")), 1)
    formulas = [{"tex": f["tex"], "label": f.get("label", ""), "source": _src(f)}
                for f in entry.get("formulas", [])]
    symbols: dict[str, str] = {}
    for f in entry.get("formulas", []):
        for k, v in (f.get("symbols") or {}).items():
            symbols.setdefault(k, v)
    core = []
    for c in entry.get("core", []):
        shaped = {"text": c["text"], "marks": c.get("marks", []), "page": c.get("page"),
                  "notesSlug": c.get("notesSlug")}
        figs = _core_figures(c, file, topic or title or chapter)
        if figs:
            shaped["figures"] = figs
        core.append(shaped)
    concepts = [{"text": c["text"], "source": _src(c)} for c in entry.get("core", [])]
    return {"chapter": chapter, "covered": True, "given": given, "find": find,
            "sources": sources, "formulas": formulas,
            "symbols": [{"symbol": k, "meaning": v} for k, v in symbols.items()],
            "concepts": concepts, "core": core,
            "callout": entry.get("callout"),
            "patterns": [{"pattern": p["pattern"], "move": p["move"], "page": p.get("page"),
                          "notesSlug": p.get("notesSlug")}
                         for p in entry.get("patterns", [])],
            "remember": list(entry.get("remember", [])),
            "bonus": list(entry.get("bonus", [])),
            "subject": subject, "topic": topic, "title": title,
            "thin": thin, "gap": gap, "cached": False}


def _shape_derivations(chapter_data: dict[str, Any], topic_name: str) -> list[dict[str, Any]]:
    """Section 7 (Derivations, Suyash 2026-12-12): the chapter's authored
    derivations for this topic, in authored order — steps explained,
    gold marks, result formula card, notes diagram where one is really
    attached, then assumptions taken and traps after the result.
    A diagram without a published path (Maths notes figures are not on
    the data host yet) renders nothing rather than a broken image; a
    derivation whose sheet topic has no notes page carries page None
    and no chip is invented."""
    out = []
    for item in chapter_data.get("derivations") or []:
        if not isinstance(item, dict) or item.get("topic") != topic_name:
            continue
        fig = item.get("diagram") if isinstance(item.get("diagram"), dict) else None
        diagram = None
        if fig and str(fig.get("path") or "").strip():
            page = fig.get("page")
            diagram = {"src": f"/{str(fig['path']).lstrip('/')}",
                       "alt": f"Notes diagram — {item.get('title', 'derivation')}",
                       "title": f"p.{page}" if isinstance(page, int) else "",
                       "page": page if isinstance(page, int) else None}
        page = item.get("page")
        out.append({
            "title": item.get("title", ""),
            "resultTex": item.get("resultTex", ""),
            "resultLabel": item.get("resultLabel", ""),
            "page": page if isinstance(page, int) else None,
            "steps": [{"text": s.get("text", ""), "marks": s.get("marks", [])}
                      for s in item.get("steps", []) if isinstance(s, dict)],
            "diagram": diagram,
            "assumptions": list(item.get("assumptions", [])),
            "traps": list(item.get("traps", [])),
            "conditions": item.get("conditions", ""),
        })
    return out


def _topic_payload(note: dict[str, Any], file: str, topic_name: str) -> dict:
    """One topic's sheet for a chapter that has a topic split."""
    data = _load_topics().get(file) or {}
    wanted = _norm(topic_name)
    entry = next((t for t in data.get("topics", [])
                  if isinstance(t, dict) and _norm(t.get("name", "")) == wanted), None)
    chapter = str(note.get("chapter", ""))
    if entry is None:
        return _gap(chapter, f"These notes do not split {chapter} into a topic "
                             f"called {topic_name}.")
    link = _link_for(file, note)
    payload = _shape_payload(
        entry, file,
        chapter=chapter,
        given=f"{note.get('subject', '')} · {chapter}",
        find=str(entry.get("title", "")),
        subject=str(note.get("subject", "")),
        topic=str(entry.get("name", "")),
        title=str(entry.get("title", "")),
        thin=bool(note.get("thin")),
        gap=("This chapter's notes are mostly worked examples; the note keeps only what the pages state plainly."
             if note.get("thin") else ""))
    payload["isTopicSheet"] = True
    payload["chapterFile"] = file
    payload["bankTopic"] = entry.get("bankTopic") if link else None
    payload["pyqs"] = _topic_pyqs(link, entry)
    payload["derivations"] = _shape_derivations(data, str(entry.get("name", "")))
    return payload


def _new_topic_payload(note: dict[str, Any], subject: str, chapter: str,
                       bank_chapter: str, bank_subject: str, topic_name: str) -> dict:
    data = _load_new_topics().get(f"{subject}:{chapter}") or {}
    wanted = _norm(topic_name)
    entry = next((t for t in data.get("topics", [])
                  if isinstance(t, dict) and _norm(t.get("name", "")) == wanted), None)
    if entry is None:
        return _gap(chapter, f"These notes do not split {chapter} into a topic called {topic_name}.")
    prefix = "maths" if subject == "Mathematics" else "physics"
    payload = _shape_payload(
        entry, f"{prefix}:{chapter}", chapter=chapter,
        given=f"{subject} · {chapter}", find=str(entry.get("title", "")),
        subject=subject, topic=str(entry.get("name", "")),
        title=str(entry.get("title", "")), thin=False, gap="")
    payload["isTopicSheet"] = True
    payload["chapterFile"] = f"{prefix}:{chapter}"
    payload["derivations"] = _shape_derivations(data, str(entry.get("name", "")))
    authored = _authored_pyqs(entry)
    if authored is not None:
        # Exact authored links: no word-overlap guessing, no PYQ in
        # two topics. Empty = teaching-only topic, shown honestly.
        payload["bankTopic"] = entry.get("bankTopic") or None
        payload["bankChapter"] = bank_chapter or None
        payload["bankSubject"] = bank_subject or None
        payload["pyqs"] = authored
        return payload
    bank_topic = _resolve_bank_topic(bank_subject, bank_chapter, entry["name"])
    payload["bankTopic"] = bank_topic or None
    payload["bankChapter"] = bank_chapter or None
    payload["bankSubject"] = bank_subject or None
    link = {"bankChapter": bank_chapter, "bankSubject": bank_subject}
    payload["pyqs"] = _topic_pyqs(link, {"bankTopic": bank_topic}) if bank_topic else []
    return payload


def build(chapter: str, topic: str | None = None) -> dict:
    chapter = str(chapter or "").strip()
    # Library rows carry maths:/physics: prefixed file names; the sheet
    # keys are the bare chapter names (2026-12-12 live defect: every
    # Physics/Maths sheet showed the honest-gap reply).
    for prefix in ("maths:", "physics:"):
        if chapter.lower().startswith(prefix):
            chapter = chapter[len(prefix):].strip()
            break
    if not chapter:
        return _gap("", "Choose a chapter to open its concept sheet.")
    maths = _load_maths()
    wanted = _norm(chapter)
    maths_key = next((k for k in maths if _norm(k) == wanted), None)
    if maths_key is not None:
        note = maths[maths_key]
        payload = _shape_payload(
            note, f"maths:{maths_key}",
            chapter=maths_key,
            given=f"Mathematics · {maths_key}",
            find=note.get("title", ""),
            subject="Mathematics", topic=note.get("topic", ""),
            title=note.get("title", ""), thin=False,
            gap=("Built PYQ-first from this chapter's JEE Main and Advanced questions "
                 "with solutions, then the finished Maths notes index; a page chip "
                 "appears only where the concept matched a real notes page."))
        payload["pyqEvidence"] = note.get("pyqEvidence")
        summaries = _new_topic_summaries("Mathematics", maths_key, maths_key, "mathematics")
        if summaries:
            payload["topics"] = summaries
            deep_title = (_load_new_topics().get(f"Mathematics:{maths_key}") or {}).get("title")
            if deep_title:
                payload["title"] = deep_title
        if topic:
            return _new_topic_payload(note, "Mathematics", maths_key, maths_key, "mathematics", topic)
        return payload
    physics = _load_physics()
    physics_key = next((k for k in physics if _norm(k) == wanted), None)
    if physics_key is not None:
        note = physics[physics_key]
        payload = _shape_payload(
            note, f"physics:{physics_key}",
            chapter=physics_key,
            given=f"Physics \u00b7 {physics_key}",
            find=note.get("title", ""),
            subject="Physics", topic=note.get("topic", ""),
            title=note.get("title", ""), thin=False,
            gap=("Built from the whole chapter notes read page 1 to end, "
                 "then every JEE Main and Advanced question 2019-2026 "
                 "for this chapter; page chips are real notes pages."))
        payload["pyqEvidence"] = note.get("pyqEvidence")
        payload["bankChapter"] = note.get("bankChapter")
        payload["bankSubject"] = note.get("bankSubject")
        summaries = _new_topic_summaries("Physics", physics_key, str(note.get("bankChapter") or ""), str(note.get("bankSubject") or ""))
        if summaries:
            payload["topics"] = summaries
            deep_title = (_load_new_topics().get(f"Physics:{physics_key}") or {}).get("title")
            if deep_title:
                payload["title"] = deep_title
        if topic:
            return _new_topic_payload(note, "Physics", physics_key, str(note.get("bankChapter") or ""), str(note.get("bankSubject") or ""), topic)
        return payload
    row = _find_row(chapter)
    if not row:
        return _gap(chapter, f"These notes do not cover {chapter}. No concept note was added from outside the notes.")
    note = _load().get(str(row.get("file", "")))
    label = str(row.get("topic") or chapter).replace(" NOTES", "").strip().title()
    if not note:
        return _gap(label, f"The {label} notes are indexed, but their concept note has not been authored yet. "
                           "Nothing was reconstructed without reading the pages.")
    file = str(row.get("file", ""))
    if topic:
        return _topic_payload(note, file, str(topic).strip())
    gap = ("This chapter's notes are mostly worked examples; the note keeps only what the pages state plainly."
           if note.get("thin") else "")
    payload = _shape_payload(
        note, file,
        chapter=note.get("chapter", label),
        given=f"{note.get('subject', '')} · {note.get('chapter', label)}",
        find=note.get("title", ""),
        subject=note.get("subject", ""), topic=note.get("topic", ""),
        title=note.get("title", ""), thin=bool(note.get("thin")), gap=gap)
    summaries = _topic_summaries(file, _link_for(file, note))
    if summaries:
        # The chapter opens into its topics; the chapter-level fields
        # stay populated for the surfaces that still read them.
        payload["topics"] = summaries
    return payload
