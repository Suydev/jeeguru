"""Tag-driven PYQ drill selection and question payloads.

Pure backend helpers for Round 3.  The web routes only parse HTTP and delegate
here; all selection is over stored bank tags, never FTS/search text.
"""
from __future__ import annotations

import json
import os
import sqlite3
from collections import Counter
from pathlib import Path
from typing import Any, Mapping, Sequence

from . import config, pyq_bank, pyq_tags

# Bank figures live on GitHub Pages (data-site branch img/), never on Vercel
# storage — the old Blob store is blocked (403) and the standing rule is
# store nothing on Vercel; GitHub + device carry data.
PYQ_IMAGE_BASE_URL = "https://suydev.github.io/jeeguru"
_VALID_MODES = {"chapter", "paper", "exam", "mixed"}
_FILTER_COLUMNS = {
    "qid": "qid",
    "exam": "exam",
    "subject": "subject",
    "chapter": "chapter",
    "chapterId": "chapter_id",
    "topic": "topic",
    "topicId": "topic_id",
    "paper": "paper",
    "paperKey": "paper_key",
    "type": "type",
    "difficulty": "difficulty",
}


_DERIVED_LABELS: dict[str, Any] | None = None

_EXTRA_CHAPTERS_PATH = Path(__file__).with_name("extra_chapters.json")
_EXTRA_CHAPTERS: dict[str, list[str]] | None = None
_EXTRA_CHAPTER_META: dict[str, Any] = {}


def _derived_labels() -> dict[str, Any]:
    """Unified unique/repeat labels (jeeguru/pyq_tags.py): the chapter
    redo (unique_redo.json, with concept-trap) wins per question,
    derived_unique.json fills chapters not redone yet. Loaded once;
    tolerant of absence (empty map = pre-sidecar behaviour)."""
    global _DERIVED_LABELS
    if _DERIVED_LABELS is None:
        _DERIVED_LABELS = {
            qid: {"class": v["derived_class"],
                  "uniqueClass": v["unique_class"],
                  "conceptTrap": v["concept_trap"],
                  "repeatOf": v["repeat_of"]}
            for qid, v in pyq_tags.load_unique_index().items()
        }
    return _DERIVED_LABELS


def _extra_chapters() -> dict[str, list[str]]:
    """Dual-chapter membership sidecar, loaded once at module level.

    Maps qid -> extra chapter ids the question ALSO belongs to (its home
    chapter tag is never changed).  Generated offline by
    project-knowledge/code/build_extra_chapters.py.  Tolerant of absence:
    a missing or unreadable file yields an empty map and every caller
    behaves exactly as before the sidecar existed.
    """
    global _EXTRA_CHAPTERS, _EXTRA_CHAPTER_META
    if _EXTRA_CHAPTERS is None:
        try:
            raw = json.loads(_EXTRA_CHAPTERS_PATH.read_text(encoding="utf-8"))
            meta = raw.get("_meta") if isinstance(raw, dict) else None
            _EXTRA_CHAPTER_META = meta if isinstance(meta, dict) else {}
            _EXTRA_CHAPTERS = {
                str(qid): [str(chapter) for chapter in entry]
                for qid, entry in raw.items()
                if qid != "_meta" and isinstance(entry, list)
            }
        except (OSError, ValueError):
            _EXTRA_CHAPTERS = {}
    return _EXTRA_CHAPTERS


def _extra_chapter_info() -> dict[str, dict[str, str]]:
    """chapter_id -> {"name", "subject"} declared by the sidecar's _meta,
    used only when no bank row carries that chapter as a home tag."""
    _extra_chapters()
    chapters = _EXTRA_CHAPTER_META.get("chapters") or {}
    return {
        str(chapter_id): {
            "name": str(info.get("name") or chapter_id),
            "subject": str(info.get("subject") or ""),
        }
        for chapter_id, info in chapters.items() if isinstance(info, dict)
    }


def _path(db_path: Path | str | None) -> Path:
    return Path(db_path) if db_path is not None else pyq_bank._database_path()


def _loads(value: Any, fallback: Any) -> Any:
    if isinstance(value, (list, dict)):
        return value
    try:
        return json.loads(value or "")
    except (TypeError, json.JSONDecodeError):
        return fallback


def _json_list(value: Any) -> list[Any]:
    if value in (None, "", [], ()):
        return []
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return []
        if text.startswith("["):
            parsed = _loads(text, None)
            if parsed is not None:
                return parsed if isinstance(parsed, list) else [parsed]
        return [part.strip() for part in text.split(",") if part.strip()]
    if isinstance(value, Sequence) and not isinstance(value, (bytes, bytearray)):
        out: list[Any] = []
        for item in value:
            out.extend(_json_list(item))
        return out
    return [value]


def _first(request: Mapping[str, Any], *names: str) -> Any:
    for name in names:
        if name in request and request[name] not in (None, "", [], ()):
            value = request[name]
            return value[0] if isinstance(value, list) and len(value) == 1 else value
    return None


def _bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().casefold() in {"1", "true", "yes", "on"}


def _spec_is_unscored(spec: Mapping[str, Any]) -> bool:
    """A spec the scorer cannot honestly mark: BONUS, or a free-text key
    that is not machine-safe (the client scorer returns unscored for it)."""
    if str(spec.get("kind") or "").casefold() == "bonus":
        return True
    if str(spec.get("text") or "").strip().casefold() == "bonus":
        return True
    if str(spec.get("kind") or "").casefold() == "text":
        safe = spec.get("machineSafe", spec.get("machine_safe",
                                               spec.get("safe", False)))
        return not _bool(safe)
    return False


def _is_unscored(row: Mapping[str, Any]) -> bool:
    """Gap and official BONUS records are browseable but not scored drills."""
    if _loads(row.get("gap_flags"), []):
        return True
    if str(row.get("answer_text") or "").strip().casefold() == "bonus":
        return True
    return _spec_is_unscored(_loads(row.get("answer_spec_json"), {}))


def _count(rows: list[Mapping[str, Any]], field: str) -> dict[str, int]:
    counts = Counter(str(row.get(field)) for row in rows if row.get(field) not in (None, ""))
    return dict(sorted(counts.items(), key=lambda item: item[0].casefold()))


def get_meta(db_path: Path | str | None = None) -> dict[str, Any]:
    """True bank-tag counts, never search-result counts.

    ``total`` is the raw bank total.  Breakdown counts are scored/drillable
    records: gap records and official BONUS rows are excluded by default to
    match the scored-drill contract while remaining visible via unscoredTotal.
    """
    con = sqlite3.connect(_path(db_path))
    con.row_factory = sqlite3.Row
    try:
        rows = [dict(row) for row in con.execute(
            "SELECT qid,exam,subject,chapter,chapter_id,topic,year,type,difficulty,"
            "paper_key,paper_title,date,"
            "gap_flags,answer_text,answer_spec_json FROM questions")]
    finally:
        con.close()
    scored = [row for row in rows if not _is_unscored(row)]
    raw = {
        "exam": _count(rows, "exam"),
        "subject": _count(rows, "subject"),
        "chapter": _count(rows, "chapter"),
        "topic": _count(rows, "topic"),
        "year": _count(rows, "year"),
        "type": _count(rows, "type"),
        "difficulty": _count(rows, "difficulty"),
    }
    breakdowns = {
        "exam": _count(scored, "exam"),
        "subject": _count(scored, "subject"),
        "chapter": _count(scored, "chapter"),
        "topic": _count(scored, "topic"),
        "year": _count(scored, "year"),
        "type": _count(scored, "type"),
        "difficulty": _count(scored, "difficulty"),
    }
    # Dual-chapter membership: a question also counts toward each extra
    # chapter the sidecar assigns it (its home chapter is untouched, so a
    # chapter breakdown can sum to more than the scored total — that is
    # the point of membership in two chapters at once).  Raw breakdowns
    # above stay home-only.
    extras_map = _extra_chapters()
    extra_info = _extra_chapter_info()
    # chapter_id -> (subject, name) from real bank rows, so an extra
    # chapter displays with its true name and subject.
    chapter_directory: dict[str, tuple[str, str]] = {}
    for row in rows:
        dir_id = str(row.get("chapter_id") or "").strip()
        dir_name = str(row.get("chapter") or "").strip()
        if dir_id and dir_name and dir_id not in chapter_directory:
            chapter_directory[dir_id] = (
                str(row.get("subject") or "").strip(), dir_name)
    # A display-ready chapter catalogue keeps the UI on real bank tags.  The
    # legacy `chapters` mapping remains unchanged for existing clients.
    chapter_counts: Counter[tuple[str, str, str]] = Counter()
    for row in scored:
        chapter = str(row.get("chapter") or "").strip()
        if not chapter:
            continue
        chapter_id = str(row.get("chapter_id") or "").strip()
        chapter_counts[(
            str(row.get("subject") or "").strip(),
            chapter,
            chapter_id,
        )] += 1
        for extra_id in extras_map.get(str(row.get("qid") or ""), []):
            extra_id = str(extra_id).strip()
            if not extra_id or extra_id.casefold() == chapter_id.casefold():
                continue
            extra_subject, extra_name = chapter_directory.get(extra_id) or (
                str(extra_info.get(extra_id, {}).get("subject") or ""),
                str(extra_info.get(extra_id, {}).get("name") or extra_id),
            )
            if not extra_name:
                continue
            chapter_counts[(extra_subject, extra_name, extra_id)] += 1
            breakdowns["chapter"][extra_name] = (
                breakdowns["chapter"].get(extra_name, 0) + 1)
    breakdowns["chapter"] = dict(sorted(
        breakdowns["chapter"].items(), key=lambda item: item[0].casefold()))
    # One tile per (subject, chapter_id): two spellings of one chapter slug
    # to the same id ("Units & Measurements" vs "Units and Measurements"),
    # so per-name tiles carried per-name counts while the drill serves the
    # merged id — and the drill screen throws "Count mismatch" for both
    # tiles. Merge the spellings under the majority name (most scored
    # questions; alphabetical on a tie) with the summed count, so the tile
    # count is exactly what the drill serves. Cross-subject ids stay
    # separate: the drill request carries the subject too.
    by_key: dict[tuple[str, str], Counter[str]] = {}
    for (subject, chapter, chapter_id), count in chapter_counts.items():
        key = (subject, chapter_id or chapter.casefold().replace(" ", "-"))
        by_key.setdefault(key, Counter())[chapter] += count
    merged_details: list[dict[str, Any]] = []
    for (subject, chapter_id), names in by_key.items():
        display = min(names.items(),
                      key=lambda kv: (-kv[1], kv[0].casefold()))[0]
        merged_details.append({
            "id": chapter_id,
            "name": display,
            "subject": subject,
            "count": sum(names.values()),
        })
    chapter_details = sorted(
        merged_details,
        key=lambda entry: (entry["subject"].casefold(),
                           entry["name"].casefold()),
    )
    # Paper catalogue: one entry per distinct paper_key, scored counts only,
    # so a year -> papers browse serves exactly what a paper drill serves.
    paper_groups: dict[str, dict[str, Any]] = {}
    for row in scored:
        key = str(row.get("paper_key") or "").strip()
        if not key:
            continue
        entry = paper_groups.get(key)
        if entry is None:
            entry = paper_groups[key] = {
                "paperKey": key,
                "paperTitle": str(row.get("paper_title") or "").strip(),
                "exam": str(row.get("exam") or "").strip(),
                "year": row.get("year"),
                "date": row.get("date"),
                "count": 0,
            }
        entry["count"] += 1
        if not entry["date"] and row.get("date"):
            entry["date"] = row["date"]
        if not entry["paperTitle"] and row.get("paper_title"):
            entry["paperTitle"] = str(row["paper_title"]).strip()
    papers = sorted(
        paper_groups.values(),
        key=lambda p: (-(p["year"] or 0), str(p["date"] or "9999"),
                       str(p["paperTitle"]).casefold()),
    )
    labels = _derived_labels()
    derived_unique_total = sum(
        1 for row in scored
        if (labels.get(str(row.get("qid") or "")) or {}).get("class") == "derived_unique"
    )
    return {
        "total": len(rows),
        "scoredTotal": len(scored),
        "unscoredTotal": len(rows) - len(scored),
        "derivedUniqueTotal": derived_unique_total,
        "extraChapters": extras_map,
        "breakdowns": breakdowns,
        "papers": papers,
        "rawBreakdowns": raw,
        "exams": breakdowns["exam"],
        "subjects": breakdowns["subject"],
        "chapters": breakdowns["chapter"],
        "chapterDetails": chapter_details,
        "topics": breakdowns["topic"],
        "years": breakdowns["year"],
        "types": breakdowns["type"],
        "difficulties": breakdowns["difficulty"],
    }


def request_from_query(query: Mapping[str, list[str]]) -> dict[str, Any]:
    return {key: (values[0] if len(values) == 1 else values) for key, values in query.items()}


def _normalise_request(request: Mapping[str, Any], con: sqlite3.Connection) -> dict[str, Any]:
    filters = request.get("filters") if isinstance(request.get("filters"), dict) else {}
    merged = {**filters, **{k: v for k, v in request.items() if k != "filters"}}
    mode = str(_first(merged, "mode") or "mixed").strip().casefold()
    if mode == "year":
        mode = "exam"
    if mode not in _VALID_MODES:
        raise ValueError("mode must be chapter, paper, exam or mixed")
    out: dict[str, Any] = {"mode": mode}
    aliases = {
        "qid": ("qid", "qids"), "exam": ("exam", "exams"),
        "subject": ("subject", "subjects"), "chapterId": ("chapterId", "chapter_id"),
        "topicId": ("topicId", "topic_id"), "paperKey": ("paperKey", "paper_key"),
        "type": ("type", "types"),
    }
    for key in _FILTER_COLUMNS:
        values = _json_list(_first(merged, *aliases.get(key, (key,))))
        if values:
            out[key] = values
    years = _json_list(_first(merged, "years", "year"))
    if years:
        try:
            out["years"] = sorted({int(value) for value in years})
        except (TypeError, ValueError):
            raise ValueError("year/years must contain integers") from None
    year_range = _first(merged, "yearRange", "year_range")
    start = _first(merged, "yearFrom", "year_from", "from")
    end = _first(merged, "yearTo", "year_to", "to")
    if isinstance(year_range, str):
        year_range = _loads(year_range, {})
    if isinstance(year_range, dict):
        start = year_range.get("from", year_range.get("start", start))
        end = year_range.get("to", year_range.get("end", end))
    if start not in (None, "") or end not in (None, ""):
        try:
            out["yearRange"] = {
                "from": int(start) if start not in (None, "") else None,
                "to": int(end) if end not in (None, "") else None,
            }
        except (TypeError, ValueError):
            raise ValueError("year range bounds must be integers") from None
    # --- MORE-LIKE-THIS: exclude source qid(s), cap the queue, newest-first ---
    excluded = _json_list(_first(merged, "excludeQid", "excludeQids", "exclude_qid"))
    if excluded:
        out["excludeQid"] = [str(value) for value in excluded]
    limit = _first(merged, "limit")
    if limit is not None:
        try:
            out["limit"] = max(1, min(int(limit), 200))
        except (TypeError, ValueError):
            raise ValueError("limit must be an integer") from None
    order = str(_first(merged, "order") or "").strip().casefold()
    if order:
        if order != "recent":
            raise ValueError("order must be recent")
        out["order"] = order
    include = _first(merged, "includeGapRecords", "includeUnscored", "include_gaps")
    exclude = _first(merged, "excludeGapRecords", "excludeUnscored")
    out["includeGapRecords"] = _bool(include, False) if include is not None else not _bool(exclude, True)
    facets = _first(merged, "facets")
    if facets is not None:
        out["facets"] = _bool(facets, False)
    unique_only = _first(merged, "uniqueOnly", "unique_only")
    if unique_only is not None:
        out["uniqueOnly"] = _bool(unique_only, False)
    for key, names in (("subtopic", ("subtopic",)),
                       ("subtopicId", ("subtopicId", "subtopic_id")),
                       ("uniqueClass", ("uniqueClass", "unique_class"))):
        values = _json_list(_first(merged, *names))
        if values:
            out[key] = [str(v) for v in values]
    if mode == "mixed":
        out.setdefault("exam", ["jee-main", "jee-advanced"])
        if "years" not in out and "yearRange" not in out:
            maximum = con.execute("SELECT MAX(year) FROM questions").fetchone()[0]
            out["yearRange"] = {"from": int(maximum) - 4, "to": int(maximum)}
        out["difficultyOrder"] = ["medium", "easy", "hard", ""]
    return out


def _where(filters: Mapping[str, Any]) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    for key, column in _FILTER_COLUMNS.items():
        values = filters.get(key)
        if not values:
            continue
        if key == "paper":
            try:
                values = [int(value) for value in values]
            except (TypeError, ValueError):
                raise ValueError("paper must contain integers") from None
        marks = ",".join("?" for _ in values)
        clauses.append(f"{column} COLLATE NOCASE IN ({marks})")
        params.extend(values)
    years = filters.get("years")
    if years:
        marks = ",".join("?" for _ in years)
        clauses.append(f"year IN ({marks})")
        params.extend(years)
    bounds = filters.get("yearRange") or {}
    if bounds.get("from") is not None:
        clauses.append("year >= ?")
        params.append(bounds["from"])
    if bounds.get("to") is not None:
        clauses.append("year <= ?")
        params.append(bounds["to"])
    return ((" WHERE " + " AND ".join(clauses)) if clauses else "", params)


def _marking_from_payload(payload: Mapping[str, Any]) -> dict[str, Any]:
    negative = payload.get("negMarks")
    qtype = str(payload.get("type") or "").casefold()
    return {
        "full": payload.get("marks"),
        "negative": -abs(negative) if negative not in (None, "") else None,
        "partial": [],
        "mode": "record",
        "type": qtype,
        "sources": {
            "full": "record.marks" if payload.get("marks") is not None else None,
            "negative": "record.negMarks" if negative not in (None, "") else None,
            "partial": None,
        },
    }


def _light(row: Mapping[str, Any], unscored: bool) -> dict[str, Any]:
    return {
        "qid": row["qid"], "exam": row["exam"], "sourceExam": row["source_exam"] or row["exam"],
        "year": row["year"], "date": row["date"], "paperKey": row["paper_key"], "paperTitle": row["paper_title"],
        "shift": row["shift"], "session": row["session"], "paper": row["paper"],
        "number": row["number"], "subject": row["subject"], "chapter": row["chapter"],
        "chapterId": row["chapter_id"], "topic": row["topic"], "topicId": row["topic_id"],
        "type": row["type"], "difficulty": row["difficulty"] or None,
        "marks": row["marks"], "negMarks": row["neg_marks"],
        "gapFlags": _loads(row["gap_flags"], []), "unscored": unscored,
        "subtopic": row.get("subtopic"), "subtopicId": row.get("subtopic_id"),
        "uniqueClass": (_derived_labels().get(str(row["qid"])) or {}).get("uniqueClass"),
        "derivedClass": (_derived_labels().get(str(row["qid"])) or {}).get("class"),
        "conceptTrap": (_derived_labels().get(str(row["qid"])) or {}).get("conceptTrap"),
        "extraChapters": _extra_chapters().get(str(row["qid"]), []),
    }


def get_drill(request: Mapping[str, Any] | None = None, db_path: Path | str | None = None) -> dict[str, Any]:
    """Select the complete qid queue for a drill from bank tags only."""
    con = sqlite3.connect(_path(db_path))
    con.row_factory = sqlite3.Row
    try:
        filters = _normalise_request(request or {}, con)
        # Chapter membership is home tag OR sidecar extra chapter, which
        # SQL cannot express over the bank table: when a chapter filter is
        # present it is applied in Python over the otherwise-filtered rows.
        chapter_ids = {str(value).casefold()
                       for value in filters.get("chapterId") or []}
        sql_filters = ({key: value for key, value in filters.items()
                        if key != "chapterId"} if chapter_ids else filters)
        where, params = _where(sql_filters)
        rows = [dict(row) for row in con.execute(
            "SELECT qid,exam,source_exam,year,date,paper_key,paper_title,shift,session,"
            "paper,number,subject,chapter,chapter_id,topic,topic_id,type,difficulty,"
            "marks,neg_marks,gap_flags,answer_text,answer_spec_json FROM questions" + where +
            " ORDER BY year ASC, COALESCE(paper,0) ASC, paper_key ASC, number ASC, qid ASC", params)]
    finally:
        con.close()
    if chapter_ids:
        extras_map = _extra_chapters()
        rows = [row for row in rows
                if str(row.get("chapter_id") or "").casefold() in chapter_ids
                or chapter_ids & {str(extra).casefold() for extra
                                  in extras_map.get(str(row.get("qid") or ""), [])}]
    tagged = [(row, _is_unscored(row)) for row in rows]
    if not filters["includeGapRecords"]:
        tagged = [(row, unscored) for row, unscored in tagged if not unscored]
    if filters["mode"] == "mixed":
        rank = {"medium": 0, "easy": 1, "hard": 2, "": 3}
        # Most bank rows carry no per-paper number (NULL); the gap fill
        # added the first numbered ones. Compare NULL-ness first so the
        # sort never pits None against int — unnumbered rows first,
        # mirroring the SQL ORDER BY in the chapter path.
        tagged.sort(key=lambda pair: (
            rank.get(str(pair[0].get("difficulty") or "").casefold(), 3),
            pair[0]["year"], pair[0].get("paper") or 0,
            pair[0].get("paper_key") or "",
            pair[0].get("number") is not None,
            pair[0].get("number") or 0, pair[0]["qid"]))
    excluded = {q.casefold() for q in filters.get("excludeQid") or []}
    if excluded:
        tagged = [pair for pair in tagged if str(pair[0]["qid"]).casefold() not in excluded]
    if filters.get("subtopic") or filters.get("subtopicId"):
        con = sqlite3.connect(_path(db_path))
        try:
            subtopics = {
                str(qid): (subtopic, subtopic_id)
                for qid, subtopic, subtopic_id in con.execute(
                    "SELECT qid, subtopic, subtopic_id FROM question_topics")
            }
        except sqlite3.Error:
            subtopics = {}
        finally:
            con.close()
        want_names = {v.casefold() for v in filters.get("subtopic") or []}
        want_ids = {v.casefold() for v in filters.get("subtopicId") or []}
        kept = []
        for row, unscored in tagged:
            name, sid = subtopics.get(str(row["qid"]), (None, None))
            row["subtopic"], row["subtopic_id"] = name, sid
            if want_names and str(name or "").casefold() not in want_names:
                continue
            if want_ids and str(sid or "").casefold() not in want_ids:
                continue
            kept.append((row, unscored))
        tagged = kept
    if filters.get("uniqueOnly") or filters.get("uniqueClass"):
        labels = _derived_labels()
        want = {v.casefold() for v in filters.get("uniqueClass") or []}
        if filters.get("uniqueOnly"):
            want.add("unique")
        tagged = [pair for pair in tagged
                  if str((labels.get(str(pair[0]["qid"])) or {})
                         .get("uniqueClass") or "").casefold() in want]
    if filters.get("order") == "recent":
        tagged.sort(key=lambda pair: (-int(pair[0]["year"] or 0), pair[0]["qid"]))
    available = len(tagged)
    facets = None
    if filters.get("facets"):
        # Exact per-dimension counts over the very set this response serves
        # (after scored filtering, before limit), so filter UIs never drift
        # from the drill itself.
        facet_rows = [row for row, _unscored in tagged]
        facets = {field: _count(facet_rows, field) for field in
                  ("exam", "subject", "chapter", "topic", "year", "type", "difficulty")}
        labels = _derived_labels()
        facets["uniqueClass"] = _count(
            [{"uniqueClass": (labels.get(str(r["qid"])) or {}).get("uniqueClass")}
             for r in facet_rows], "uniqueClass")
    if filters.get("limit"):
        tagged = tagged[:filters["limit"]]
    questions = [_light(row, unscored) for row, unscored in tagged]
    payload = {
        "mode": filters["mode"],
        "filters": {key: value for key, value in filters.items() if key != "mode"},
        "total": len(questions),
        "available": available,
        "qids": [q["qid"] for q in questions],
        "questions": questions,
    }
    if facets is not None:
        payload["facets"] = facets
    return payload


def list_topic_questions(subject: str, chapter: str, topic: str,
                         db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """Scored bank questions for one (subject, chapter, topic) tag triple,
    newest first — the concept sheet's linked-PYQ list. Same scored rule
    as get_drill (gap records and BONUS rows are not drillable, so they
    are not linked either). Tag matching is case-insensitive: the bank
    stores subjects lowercase ('physics') while the sheet links carry
    display case ('Physics'); the topic itself is the bank's own string."""
    con = sqlite3.connect(_path(db_path))
    con.row_factory = sqlite3.Row
    try:
        rows = [dict(row) for row in con.execute(
            "SELECT qid,exam,year,type,gap_flags,answer_text,answer_spec_json "
            "FROM questions WHERE subject=? COLLATE NOCASE "
            "AND chapter=? COLLATE NOCASE AND topic=? COLLATE NOCASE",
            (subject, chapter, topic))]
    finally:
        con.close()
    out = [{"qid": str(row["qid"]), "exam": row["exam"],
            "year": row["year"], "type": row["type"]}
           for row in rows if not _is_unscored(row)]
    out.sort(key=lambda q: (-(q["year"] or 0), q["qid"]))
    return out


def topic_question_counts(subject: str, chapter: str,
                          db_path: Path | str | None = None) -> dict[str, int]:
    """Scored-question counts for every topic of one (subject, chapter),
    in ONE query. The concept-sheet index needs a count per topic
    (~1,973 topics); asking list_topic_questions per topic opened the
    database 1,973 times and the cold index took ~53 s live. Same
    scored rule as list_topic_questions."""
    con = sqlite3.connect(_path(db_path))
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            "SELECT topic,gap_flags,answer_text,answer_spec_json "
            "FROM questions WHERE subject=? COLLATE NOCASE "
            "AND chapter=? COLLATE NOCASE", (subject, chapter))
        counts: dict[str, int] = {}
        for row in rows:
            if _is_unscored(dict(row)):
                continue
            topic = str(row["topic"] or "")
            counts[topic] = counts.get(topic, 0) + 1
        return counts
    finally:
        con.close()


def _image_base() -> str:
    cfg = config.load()
    configured = cfg.get("PYQ_IMAGE_BASE_URL") or cfg.get("pyq_image_base_url")
    base = str(os.environ.get("PYQ_IMAGE_BASE_URL") or configured or PYQ_IMAGE_BASE_URL).rstrip("/")
    # A stale env/config value may still point at the blocked Vercel Blob
    # store; never emit those URLs — fall back to GitHub Pages.
    if "blob.vercel-storage.com" in base:
        return PYQ_IMAGE_BASE_URL
    return base


def get_question(qid: str, db_path: Path | str | None = None) -> dict[str, Any] | None:
    payload = pyq_bank.get_drill_question(str(qid), _path(db_path))
    if payload is None:
        return None
    refs = list(payload.get("imageRefs") or [])
    base = _image_base()
    urls = [f"{base}/{ref.lstrip('/')}" for ref in refs]
    spec = payload.get("answerSpec") or {}
    payload["imageUrls"] = urls
    payload["resolvedImages"] = [{"ref": ref, "url": url} for ref, url in zip(refs, urls)]
    payload["marking"] = _marking_from_payload(payload)
    payload["unscored"] = bool(payload.get("gapFlags")) or str(payload.get("answer") or "").casefold() == "bonus" or _spec_is_unscored(spec)
    derived = _derived_labels().get(str(qid))
    if derived:
        payload["derivedClass"] = derived.get("class")
        payload["clusterSize"] = derived.get("cluster_size")
    extras = _extra_chapters().get(str(qid))
    if extras:
        payload["extraChapters"] = extras
    payload.setdefault("solutionText", pyq_bank.html_to_text(payload.get("solutionHtml") or ""))
    return payload
