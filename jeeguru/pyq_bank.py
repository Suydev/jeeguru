#!/usr/bin/env python3
"""Build and query the structured PYQ question bank in ``data/index.db``.

The notes index remains authoritative for teaching/evidence.  This module owns
only the separate ``questions`` and ``questions_fts`` tables used for practice
questions.  Run it with ``python -m jeeguru.pyq_bank``.
"""
from __future__ import annotations

import argparse
from html.parser import HTMLParser
import html
import json
import re
import sqlite3
import zlib
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable

from . import config

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BANK_DIR = ROOT / "pyq-bank"

_IMG_RE = re.compile(r"<img\b[^>]*>", re.I | re.S)
_BREAK_RE = re.compile(r"<(?:br\s*/?|/p|/div|/li)>\s*", re.I)
_TAG_RE = re.compile(r"<[^>]+>", re.S)
# <script>/<style> blocks are code, never question content — remove them WITH
# their contents wherever HTML is sanitised or turned into text. Two forms
# exist in the pipeline: the raw block in bank source (TableGenerator match
# tables carry one), and the entity-escaped block the display sanitizer used
# to emit as inert text (&lt;style&gt;…&lt;/style&gt;), whose CSS body then
# survived naive tag-stripping as visible prose in stem_text.
_CODE_BLOCK_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1\s*>", re.S | re.I)
_CODE_BLOCK_ESCAPED_RE = re.compile(r"&lt;(script|style)\b.*?&gt;.*?&lt;/\1\s*&gt;", re.S | re.I)
# Rendered MathJax pasted into a bank record (2026-12-10, ml89h5wn): a
# span.math-inline holding hidden <mathml>/<asciimath> source plus an
# <mjx-container> SVG. The sanitiser escaped those unknown tags as inert
# text, so pages of SVG path data printed where the formula belonged.
# Recover the formula from the hidden asciimath source; any such markup
# without a recoverable source is dropped whole, never printed.
_MATHJAX_SPAN_RE = re.compile(
    r"<span\b[^>]*class=\"[^\"]*math-inline[^\"]*\"[^>]*>.*?</mjx-container>\s*</span>",
    re.S | re.I)
_MATHJAX_ELEMENT_RE = re.compile(
    r"<(mjx-container|mathmlword|mathml|asciimath)\b[^>]*>.*?</\1\s*>", re.S | re.I)
_ASCIIMATH_RE = re.compile(r"<asciimath\b[^>]*>(.*?)</asciimath\s*>", re.S | re.I)
_SPACE_RE = re.compile(r"[ \t\f\v]+")
_TOKEN_RE = re.compile(r"[a-z0-9]+", re.I)
# Canonical bank diagram ref is img/<id>.webp (Round 0 contract §5). ~150 source
# records still carry an img/<id>.svg src; we rewrite those to img/<id>.webp rather
# than drop them (asset existence is for Round 1 to confirm; see ROUND-2-RESULTS.md)
# (SVG wrapping is rejected in PYQ-DRILL-PLAN.md §B). Any other source is non-canonical
# and dropped+counted.
_IMAGE_SRC_RE = re.compile(r"^img/([A-Za-z0-9_-]+)\.(?:webp|svg)$")
_ALLOWED_TAGS = {
    "a", "b", "blockquote", "br", "code", "col", "colgroup", "div", "em", "h2", "h3",
    "h4", "h5", "hr", "i", "li", "ol", "p", "picture", "span", "strong", "sub",
    "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul", "img",
}
_VOID_TAGS = {"br", "col", "hr", "img"}
_STRAY_LT_RE = re.compile(
    r"<(?!!--|/?(?:" + "|".join(sorted(_ALLOWED_TAGS, key=len, reverse=True)) + r")(?=[\s/>]))", re.I)
_ALLOWED_ATTRS = {
    "a": {"href"},
    "col": {"style"},
    "div": {"style"},
    "h2": {"style"},
    "ol": {"start", "type"},
    "span": {"class", "style"},
    "table": {"border", "cellpadding", "cellspacing", "class", "style"},
    "td": {"class", "colspan", "rowspan", "style"},
    "th": {"class", "colspan", "rowspan", "style"},
    "tr": {"style"},
}

# Named lint signals, seeded from pyq-bank/AUDIT.py's ARTIFACT expression and
# extended with the specific reconstruction failures found during acquisition.
LINT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("thinspace-subscript", re.compile(r"\\,\s*_\{")),
    ("thinspace-brace", re.compile(r"\\,\s*\{")),
    ("empty-minus-brace", re.compile(r"-\{\}")),
    ("empty-subscript", re.compile(r"_\{\}")),
    ("unit-superscript", re.compile(r"\\mathrm\{[A-Za-z]\}\s*\^")),
    ("garbled-frac-script", re.compile(r"\\frac\{\{\}\^\{")),
    ("spaced-negative-exponent", re.compile(r"\^\{-\s+")),
    ("replacement-character", re.compile("�")),
    ("rendered-mathjax-markup", re.compile(r"<(mjx-container|mathml|asciimath)\b", re.I)),
)


def _database_path() -> Path:
    return Path(config.load()["data_dir"]) / "index.db"


class _DisplaySanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.parts: list[str] = []
        self.refs: list[dict[str, str]] = []
        self.dropped_images = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag not in _ALLOWED_TAGS:
            # Bank maths occasionally contains angle-bracket fragments that
            # HTMLParser interprets as tags. Preserve them as inert text.
            self.parts.append(html.escape(self.get_starttag_text() or f"<{tag}>", quote=False))
            return
        if tag == "img":
            src = ""
            for name, value in attrs:
                if name and name.lower() == "src" and value:
                    src = html.unescape(value).strip()
                    break
            match = _IMAGE_SRC_RE.fullmatch(src)
            if not match:
                self.dropped_images += 1
                return
            src = f"img/{match.group(1)}.webp"
            self.refs.append({"ref": src})
            self.parts.append(f'<img src="{html.escape(src, quote=True)}">')
            return
        out_attrs: list[str] = []
        allowed = _ALLOWED_ATTRS.get(tag, set())
        for name, value in attrs:
            name = (name or "").lower()
            if name not in allowed or name.startswith("data-") or value is None:
                continue
            value = html.unescape(value).strip()
            if name == "href" and not (value.startswith("#") or value.startswith("/") or value.startswith("http://") or value.startswith("https://")):
                continue
            out_attrs.append(f'{name}="{html.escape(value, quote=True)}"')
        suffix = (" " + " ".join(out_attrs)) if out_attrs else ""
        self.parts.append(f"<{tag}{suffix}>")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in _ALLOWED_TAGS and tag not in _VOID_TAGS:
            self.parts.append(f"</{tag}>")
        elif tag not in _ALLOWED_TAGS:
            self.parts.append(html.escape(f"</{tag}>", quote=False))

    def handle_data(self, data: str) -> None:
        self.parts.append(html.escape(data, quote=False))

    def handle_entityref(self, name: str) -> None:
        self.parts.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        self.parts.append(f"&#{name};")


def asciimath_to_latex(source: str) -> str:
    """The small asciimath dialect the rendered-MathJax blobs carry."""
    tex = html.unescape(source).strip()
    tex = re.sub(r"\bbar\(([A-Za-z])\)", r"\\bar{\1}", tex)
    tex = re.sub(r"\bln\b", r"\\ln", tex)
    tex = re.sub(r"\^\(([^()]*)\)", r"^{\1}", tex)
    tex = re.sub(r"_\(([^()]*)\)", r"_{\1}", tex)
    for _ in range(4):
        tex = re.sub(r"\(([^()]*)\)/\(([^()]*)\)", r"\\frac{\1}{\2}", tex)
    # Bare units after a number read as units, not variables: 2dm^3, =320K.
    tex = re.sub(r"(\d)(dm|cm|mm|m)(\^\{)", r"\1\\,\\mathrm{\2}\3", tex)
    tex = re.sub(r"(\d)K(?![A-Za-z])", r"\1\\,\\mathrm{K}", tex)
    return tex


def recover_rendered_mathjax(value: str | None) -> str:
    """Replace rendered-MathJax blobs with the formula they were drawn from.

    The hidden <asciimath> source is the record's own formula; a blob with
    no such source is removed whole so its SVG can never print as text.
    """
    value = value or ""
    if "mjx-container" not in value and "<mathml" not in value and "<asciimath" not in value:
        return value

    def _span(match: re.Match[str]) -> str:
        source = _ASCIIMATH_RE.search(match.group(0))
        if not source:
            return ""
        return "$" + asciimath_to_latex(source.group(1)) + "$"

    value = _MATHJAX_SPAN_RE.sub(_span, value)
    # Any element left standing (no math-inline wrapper) goes the same way.
    value = _MATHJAX_ELEMENT_RE.sub(
        lambda m: ("$" + asciimath_to_latex(m.group(0).split(">", 1)[1].rsplit("<", 1)[0]) + "$")
        if m.group(1).lower() == "asciimath" else "", value)
    return value


def sanitize_display_html(value: str | None, location: str = "") -> tuple[str, list[dict[str, str]], int]:
    """Keep the bank's display HTML subset and canonical image refs only."""
    parser = _DisplaySanitizer()
    try:
        # Drop <script>/<style> blocks whole first: their contents are code,
        # and the stray-"<" escape below would otherwise turn the block into
        # inert *visible* text that leaks into excerpts and the full render.
        # Escape every "<" that does not open/close an allowed tag. Bank maths such as
        # "0<A,B,C<\\frac" otherwise reads as an unterminated tag and HTMLParser drops it.
        parser.feed(_STRAY_LT_RE.sub("&lt;", _CODE_BLOCK_RE.sub("", recover_rendered_mathjax(value))))
        parser.close()
    except Exception:
        # HTMLParser is forgiving, but in the worst case preserve text only.
        return html.escape(html_to_text(value), quote=False), [], len(_IMG_RE.findall(value or ""))
    refs = []
    for item in parser.refs:
        item = dict(item)
        if location:
            item["location"] = location
        refs.append(item)
    return "".join(parser.parts), refs, parser.dropped_images


def strip_images(value: str | None) -> tuple[str, int]:
    """Remove image tags for search text generation and legacy callers."""
    value = value or ""
    return _IMG_RE.subn("", value)


def _blank_answer(value: Any) -> bool:
    if value in (None, [], {}):
        return True
    return not str(value).strip()


def gap_flags_for_record(q: dict[str, Any], correct: Any | None = None, answer: Any | None = None,
                         spec: Any | None = None) -> list[str]:
    qtype = str(q.get("type") or "").lower()
    flags: list[str] = []
    if qtype in {"mcq", "mcqm"}:
        options = q.get("options") or []
        def _empty(opt: Any) -> bool:
            raw = str((opt or {}).get("text") or "")
            if html_to_text(raw).strip():
                return False
            # A diagram-only option is blank for drilling unless its image survives
            # sanitisation as a canonical img/<id>.webp ref.
            _, refs, _ = sanitize_display_html(raw)
            return not refs
        if not options or any(_empty(opt) for opt in options):
            flags.append("no_option_text")
        c = q.get("correct") if correct is None else correct
        if not c:
            flags.append("no_correct_option")
    if qtype in {"integer", "numerical"}:
        a = q.get("answer") if answer is None else answer
        sp = q.get("answerSpec") if spec is None else spec
        sp_missing = not sp or (isinstance(sp, dict) and sp.get("kind") in (None, "none"))
        answer_missing = _blank_answer(a) or str(a).strip().lower() in {"solve it.", "solve it", "not available", "na", "n/a"}
        if answer_missing and sp_missing:
            flags.append("no_published_answer")
    return flags


def _merge_image_refs(*groups: list[dict[str, str]]) -> list[dict[str, str]]:
    seen: set[tuple[str, str]] = set()
    out: list[dict[str, str]] = []
    for group in groups:
        for item in group:
            ref = item.get("ref") or ""
            location = item.get("location") or ""
            key = (ref, location)
            if ref and key not in seen:
                seen.add(key)
                out.append(dict(item))
    return out


def image_refs_flat(value: Any) -> list[str]:
    if isinstance(value, str):
        try:
            value = json.loads(value or "[]")
        except json.JSONDecodeError:
            return []
    refs: list[str] = []
    seen: set[str] = set()
    for item in value or []:
        ref = item.get("ref") if isinstance(item, dict) else str(item)
        if ref and ref not in seen:
            seen.add(ref)
            refs.append(ref)
    return refs


def drill_payload(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    q = row_to_question(row)
    return {
        "qid": q["qid"], "exam": q.get("exam"), "sourceExam": q.get("source_exam"),
        "paperKey": q.get("paper_key"), "paperTitle": q.get("paper_title"),
        "year": q.get("year"), "date": q.get("date"), "shift": q.get("shift"),
        "session": q.get("session"), "paper": q.get("paper"), "number": q.get("number"),
        "subject": q.get("subject"), "chapter": q.get("chapter"), "chapterId": q.get("chapter_id"),
        "topic": q.get("topic"), "topicId": q.get("topic_id"), "type": q.get("type"),
        "difficulty": q.get("difficulty"), "marks": q.get("marks"), "negMarks": q.get("neg_marks"),
        "stemHtml": q.get("stem_html"), "stemText": q.get("stem_text"),
        "options": [{"id": o.get("id"), "text": o.get("html") or o.get("text") or "",
                     "textPlain": o.get("text") or ""} for o in (q.get("options") or [])],
        "correct": q.get("correct"), "answer": q.get("answer_text") or None,
        "answerSpec": q.get("answer_spec") or None, "solutionHtml": q.get("solution_html"),
        "imageRefs": q.get("imageRefs", []), "gapFlags": q.get("gapFlags", []),
    }


def html_to_text(value: str | None) -> str:
    """Turn the bank's small HTML subset into readable text, preserving LaTeX."""
    value = value or ""
    # Code blocks out first, contents included — a tag-strip alone leaves the
    # CSS/JS body behind as prose (the Notebook raw-CSS bug, 2026-12-10).
    value = recover_rendered_mathjax(value)
    value = _CODE_BLOCK_RE.sub("", value)
    value = _CODE_BLOCK_ESCAPED_RE.sub("", value)
    value = _BREAK_RE.sub("\n", value)
    value = _TAG_RE.sub("", value)
    value = html.unescape(value).replace("\xa0", " ")
    lines = [_SPACE_RE.sub(" ", line).strip() for line in value.splitlines()]
    return "\n".join(line for line in lines if line).strip()


def lint_flags(*values: str) -> list[str]:
    joined = "\n".join(v or "" for v in values)
    return [name for name, pattern in LINT_PATTERNS if pattern.search(joined)]


def _pack_text(value: str | None) -> bytes:
    return zlib.compress((value or "").encode("utf-8"), level=9)


def _unpack_text(value: Any) -> str:
    if value in (None, ""):
        return ""
    if isinstance(value, bytes):
        try:
            return zlib.decompress(value).decode("utf-8")
        except zlib.error:
            return value.decode("utf-8", errors="replace")
    return str(value)


def _answer_missing(q: dict[str, Any]) -> bool:
    if q.get("correct"):
        return False
    if q.get("answer") not in (None, "", []):
        return False
    spec = q.get("answerSpec")
    return not spec or spec.get("kind") in (None, "none")


def _normal_tokens(value: str | None) -> list[str]:
    # Removing TeX command names avoids awarding similarity merely because two
    # maths questions both contain frac/mathit/mathrm markup.
    text = html_to_text(value).lower()
    text = re.sub(r"\\[a-z]+", " ", text)
    return _TOKEN_RE.findall(text)


def stem_similarity(a: str | None, b: str | None) -> float:
    """Conservative normalised token overlap for official-answer cross-fill."""
    left, right = set(_normal_tokens(a)), set(_normal_tokens(b))
    if not left or not right:
        return 0.0
    overlap = len(left & right)
    # Coverage of the shorter wording tolerates markup and minor source edits;
    # Jaccard prevents a tiny generic fragment from passing a long question.
    containment = overlap / min(len(left), len(right))
    jaccard = overlap / len(left | right)
    return 0.65 * containment + 0.35 * jaccard


def _propar_answer_text(row: dict[str, Any]) -> str:
    spec = row.get("correct_answer") or {}
    if spec.get("kind") == "bonus":
        return "BONUS"
    raw = row.get("answer_raw")
    if raw not in (None, "", []):
        return str(raw)
    if "value" in spec:
        value = spec["value"]
        return json.dumps(value, ensure_ascii=False) if isinstance(value, (list, dict)) else str(value)
    return spec.get("note") or spec.get("kind") or ""


def _propar_correct(row: dict[str, Any]) -> list[Any]:
    spec = row.get("correct_answer") or {}
    value = spec.get("value")
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _records(path: Path) -> list[dict[str, Any]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        return list(raw.values())
    if isinstance(raw, list):
        return raw
    raise ValueError(f"{path}: expected a JSON object or array")


def _paper_number(q: dict[str, Any]) -> int | None:
    value = q.get("paper")
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _prepare_crossfill(
    questions: list[dict[str, Any]], propar_rows: list[dict[str, Any]], threshold: float
) -> tuple[dict[str, dict[str, Any]], int]:
    """Return verified qid->official-row fills and unverified skip count.

    Studio numbering is deliberately ignored.  Within each
    (year, paper, subject) group, acquisition order supplies the ordinal, which
    is matched to Propar's q_number and then independently verified by stem
    overlap before any answer is accepted.
    """
    official: dict[tuple[int, int, str, int], dict[str, Any]] = {}
    for row in propar_rows:
        try:
            key = (int(row["year"]), int(row["paper"]),
                   str(row["subject"]).lower(), int(row["q_number"]))
        except (KeyError, TypeError, ValueError):
            continue
        official[key] = row

    ordinals: defaultdict[tuple[int, int, str], int] = defaultdict(int)
    fills: dict[str, dict[str, Any]] = {}
    skipped = 0
    for q in questions:
        if str(q.get("exam") or "").lower() != "jee-advanced":
            continue
        paper = _paper_number(q)
        try:
            year = int(q.get("year"))
        except (TypeError, ValueError):
            continue
        subject = str(q.get("subject") or "").lower()
        if paper not in (1, 2) or not subject:
            continue
        group = (year, paper, subject)
        ordinals[group] += 1
        if not _answer_missing(q):
            continue
        candidate = official.get((*group, ordinals[group]))
        if candidate is None:
            continue
        if stem_similarity(q.get("content"), candidate.get("question_text")) >= threshold:
            fills[str(q["id"])] = candidate
        else:
            skipped += 1
    return fills, skipped


def _schema(con: sqlite3.Connection) -> None:
    # Rebuild only the bank-owned tables. Notes, diagrams and semantic tables
    # are neither dropped nor modified.
    con.executescript("""
    DROP TABLE IF EXISTS questions_fts;
    DROP TABLE IF EXISTS questions;
    DROP TABLE IF EXISTS questions_build;
    DROP TABLE IF EXISTS question_topics;
    CREATE TABLE questions(
        qid TEXT PRIMARY KEY,
        exam TEXT,
        year INTEGER,
        paper_key TEXT,
        paper_title TEXT,
        shift TEXT,
        subject TEXT,
        chapter TEXT,
        topic TEXT,
        unit TEXT,
        type TEXT,
        difficulty TEXT,
        marks REAL,
        neg_marks REAL,
        stem_html TEXT,
        stem_text TEXT,
        options_json TEXT NOT NULL,
        correct_json TEXT NOT NULL,
        answer_text TEXT,
        answer_spec_json TEXT NOT NULL,
        solution_html TEXT,
        solution_text TEXT,
        source_url TEXT,
        has_image INTEGER NOT NULL DEFAULT 0,
        lint_flags TEXT NOT NULL DEFAULT '[]',
        answer_source TEXT NOT NULL DEFAULT 'studio',
        source_exam TEXT,
        date TEXT,
        session INTEGER,
        paper INTEGER,
        number INTEGER,
        chapter_id TEXT,
        topic_id TEXT,
        image_refs TEXT NOT NULL DEFAULT '[]',
        gap_flags TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX questions_filters ON questions(year, exam, subject, chapter, type);
    CREATE VIRTUAL TABLE questions_fts USING fts5(
        stem_text, solution_text, subject, chapter, topic,
        content='', tokenize='unicode61'
    );
    CREATE TABLE questions_build(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE question_topics(
        qid TEXT NOT NULL,
        role TEXT NOT NULL,
        subject TEXT,
        chapter_id TEXT,
        chapter TEXT,
        topic_id TEXT,
        topic TEXT,
        subtopic_id TEXT,
        subtopic TEXT,
        exam TEXT,
        year INTEGER,
        paper_key TEXT,
        shift TEXT,
        type TEXT,
        marks REAL,
        neg_marks REAL,
        has_solution INTEGER NOT NULL DEFAULT 0,
        has_image INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (qid, role, chapter_id, topic_id)
    );
    CREATE INDEX question_topics_topic ON question_topics(subject, chapter_id, topic_id);
    CREATE INDEX question_topics_subtopic ON question_topics(subtopic_id);
    """)


def ingest(
    bank_dir: Path | str = DEFAULT_BANK_DIR,
    db_path: Path | str | None = None,
    similarity_threshold: float = 0.55,
) -> dict[str, Any]:
    """Rebuild bank tables and return the persisted build statistics."""
    bank_dir = Path(bank_dir)
    db_path = Path(db_path) if db_path else _database_path()
    paper_files = sorted((bank_dir / "papers").glob("*.json"))
    paper_files += sorted((bank_dir / "gapfill").glob("*.json"))
    if not paper_files:
        raise FileNotFoundError(f"no question JSON files under {bank_dir}")

    questions: list[dict[str, Any]] = []
    for path in paper_files:
        questions.extend(_records(path))
    propar_path = bank_dir / "propar-advanced-answers.json"
    propar = json.loads(propar_path.read_text(encoding="utf-8")) if propar_path.exists() else []
    tags_path = bank_dir / "topic_tags.json"
    topic_tags: dict[str, Any] = {}
    if tags_path.exists():
        raw_tags = json.loads(tags_path.read_text(encoding="utf-8"))
        if isinstance(raw_tags, dict):
            topic_tags = {k: v for k, v in raw_tags.items() if not k.startswith("_")}
    fills, skipped = _prepare_crossfill(questions, propar, similarity_threshold)

    db_path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(db_path)
    exams: Counter[str] = Counter()
    flagged = images_stripped = crossfilled = questions_with_image_refs = 0
    tag_rows = tagged_from_file = tagged_fallback = 0
    try:
        con.execute("BEGIN IMMEDIATE")
        _schema(con)
        for q in questions:
            qid = str(q.get("id") or "")
            if not qid:
                raise ValueError("bank record has no id")

            stem_html, stem_refs, n = sanitize_display_html(q.get("content"), "stem")
            images_stripped += n
            solution_html, solution_refs, n = sanitize_display_html(q.get("solution"), "solution")
            images_stripped += n
            clean_options = []
            option_lint_values = []
            option_refs: list[dict[str, str]] = []
            for option in q.get("options") or []:
                option = dict(option)
                original = str(option.get("text") or "")
                location = f"option:{option.get('id') or ''}".rstrip(":")
                clean, refs, n = sanitize_display_html(original, location)
                images_stripped += n
                stripped, _ = strip_images(original)
                option["text"] = html_to_text(stripped)
                option["html"] = clean
                option_lint_values.append(original)
                clean_options.append(option)
                option_refs.extend(refs)

            flags = lint_flags(str(q.get("content") or ""),
                               *option_lint_values,
                               str(q.get("solution") or ""))
            flagged += bool(flags)
            source = "studio"
            correct = q.get("correct") or []
            answer = q.get("answer")
            spec = q.get("answerSpec") or {}
            official = fills.get(qid)
            if official is not None:
                source = "propar-crossfill"
                crossfilled += 1
                correct = _propar_correct(official)
                answer = _propar_answer_text(official)
                spec = official.get("correct_answer") or {}

            if answer in (None, "", []):
                if correct:
                    answer = ", ".join(str(x) for x in correct)
                elif spec.get("kind") == "bonus":
                    answer = "BONUS"
                elif spec.get("value") is not None:
                    answer = _propar_answer_text({"correct_answer": spec})
                elif spec.get("text") not in (None, ""):
                    answer = str(spec["text"])
                else:
                    answer = ""

            stem_text = html_to_text(strip_images(stem_html)[0])
            solution_text = html_to_text(strip_images(solution_html)[0])
            image_refs = _merge_image_refs(stem_refs, option_refs, solution_refs)
            questions_with_image_refs += bool(image_refs)
            gap_flags = gap_flags_for_record(q, correct, answer, spec)
            has_image = bool(image_refs)
            exam = str(q.get("exam") or q.get("sourceExam") or "")
            exams[exam] += 1
            row = (
                qid, exam, q.get("year"), q.get("paperKey") or "",
                q.get("paperTitle") or "", q.get("shift"),
                q.get("subject") or "", q.get("chapter") or "",
                q.get("topic") or "", q.get("unit") or "", q.get("type") or "",
                q.get("difficulty") or "", q.get("marks"), q.get("negMarks"),
                _pack_text(stem_html), _pack_text(stem_text),
                json.dumps(clean_options, ensure_ascii=False, separators=(",", ":")),
                json.dumps(correct, ensure_ascii=False, separators=(",", ":")),
                str(answer), json.dumps(spec, ensure_ascii=False, separators=(",", ":")),
                _pack_text(solution_html), _pack_text(solution_text), q.get("sourceUrl") or q.get("source_url") or "",
                int(has_image), json.dumps(flags, separators=(",", ":")), source,
                q.get("sourceExam") or exam, q.get("date"), q.get("session"),
                q.get("paper"), q.get("number"), q.get("chapterId") or "", q.get("topicId") or "",
                json.dumps(image_refs, ensure_ascii=False, separators=(",", ":")),
                json.dumps(gap_flags, ensure_ascii=False, separators=(",", ":")),
            )
            cur = con.execute("INSERT INTO questions VALUES (" + ",".join("?" * 35) + ")", row)
            con.execute("INSERT INTO questions_fts(rowid,stem_text,solution_text,subject,chapter,topic) "
                        "VALUES (?,?,?,?,?,?)",
                        (cur.lastrowid, stem_text, solution_text, q.get("subject") or "",
                         q.get("chapter") or "", q.get("topic") or ""))

            # question_topics: the tag + metadata layer (one row per
            # question-topic pair). Classification comes from the bank-dir
            # sidecar topic_tags.json; a question the sidecar does not cover
            # yet (e.g. a freshly added bank record) falls back to its own
            # record's chapter/topic as a single primary row, so the table
            # always covers every question in the bank.
            entries = topic_tags.get(qid)
            if entries:
                tagged_from_file += 1
            else:
                tagged_fallback += 1
                entries = [{
                    "role": "primary",
                    "chapter_id": q.get("chapterId") or "",
                    "chapter": q.get("chapter") or "",
                    "topic_id": q.get("topicId") or "",
                    "topic": q.get("topic") or "",
                    "subtopic_id": "",
                    "subtopic": "",
                }]
            for e in entries:
                con.execute(
                    "INSERT OR REPLACE INTO question_topics VALUES ("
                    + ",".join("?" * 18) + ")",
                    (qid, e.get("role") or "primary", q.get("subject") or "",
                     e.get("chapter_id") or "", e.get("chapter") or "",
                     e.get("topic_id") or "", e.get("topic") or "",
                     e.get("subtopic_id") or "", e.get("subtopic") or "",
                     exam, q.get("year"), q.get("paperKey") or "",
                     q.get("shift"), q.get("type") or "",
                     q.get("marks"), q.get("negMarks"),
                     int(bool(solution_text)), int(has_image)))
                tag_rows += 1

        stats: dict[str, Any] = {
            "rows_total": len(questions),
            "by_exam": dict(sorted(exams.items())),
            "answers_crossfilled": crossfilled,
            "crossfill_skipped_unverified": skipped,
            "lint_flagged": flagged,
            "images_stripped": images_stripped,
            "questions_with_image_refs": questions_with_image_refs,
            "paper_files": len(paper_files),
            "topic_tag_rows": tag_rows,
            "topic_tagged_from_file": tagged_from_file,
            "topic_tagged_fallback": tagged_fallback,
            "similarity_threshold": similarity_threshold,
            "storage": "zlib-compressed-display-fields",
        }
        for key, value in stats.items():
            con.execute("INSERT INTO questions_build(key,value) VALUES (?,?)",
                        (key, json.dumps(value, ensure_ascii=False)))
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()

    # Rebuilds free whole pages; without a VACUUM the file keeps its old
    # high-water mark and the shipped bundle would be needlessly large.
    con = sqlite3.connect(db_path)
    try:
        con.execute("VACUUM")
    finally:
        con.close()
    stats["db_size_bytes"] = db_path.stat().st_size
    return stats


def _fts_query(value: str, operator: str = "OR") -> str:
    """FTS5 query over the same meaningful terms notes retrieval uses
    (stop words such as 'of'/'the' never match every stem)."""
    from .retrieve import _query_terms
    terms = [t for t in _query_terms(value) if _TOKEN_RE.fullmatch(t)]
    if not terms:
        terms = list(dict.fromkeys(_TOKEN_RE.findall(value.lower())))
    joiner = " AND " if operator.upper() == "AND" else " OR "
    return joiner.join('"' + term.replace('"', '""') + '"' for term in terms)


def row_to_question(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    data = dict(row)
    stem_html = _unpack_text(data.get("stem_html"))
    stem_text = _unpack_text(data.get("stem_text"))
    solution_html = _unpack_text(data.get("solution_html"))
    solution_text = _unpack_text(data.get("solution_text"))
    options = json.loads(data.get("options_json") or "[]")
    correct = json.loads(data.get("correct_json") or "[]")
    answer_spec = json.loads(data.get("answer_spec_json") or "{}")
    image_refs = json.loads(data.get("image_refs") or "[]")
    gap_flags = json.loads(data.get("gap_flags") or "[]")
    source_exam = data.get("source_exam") or data.get("exam")
    out = {
        "qid": data["qid"], "exam": data.get("exam"), "year": data.get("year"),
        "paper_key": data.get("paper_key"), "paper_title": data.get("paper_title"),
        "source_exam": source_exam, "date": data.get("date"),
        "shift": data.get("shift"), "session": data.get("session"), "paper": data.get("paper"),
        "number": data.get("number"), "subject": data.get("subject"),
        "chapter": data.get("chapter"), "chapter_id": data.get("chapter_id"),
        "topic": data.get("topic"), "topic_id": data.get("topic_id"),
        "unit": data.get("unit"), "type": data.get("type"),
        "difficulty": data.get("difficulty"), "marks": data.get("marks"),
        "neg_marks": data.get("neg_marks"), "stem_html": stem_html, "stem_text": stem_text,
        "options": options, "correct": correct,
        "answer_text": data.get("answer_text") or "", "answer_spec": answer_spec,
        "solution_html": solution_html, "solution_text": solution_text,
        "solution_available": bool(solution_text.strip()),
        "source_url": data.get("source_url") or "",
        "has_image": bool(data.get("has_image")),
        "image_refs": image_refs, "imageRefs": image_refs_flat(image_refs),
        "gap_flags": gap_flags, "gapFlags": gap_flags,
        "lint_flags": json.loads(data.get("lint_flags") or "[]"),
        "answer_source": data.get("answer_source") or "studio",
        "score": data.get("score"),
    }
    out.update({
        "sourceExam": source_exam, "paperKey": out["paper_key"], "paperTitle": out["paper_title"],
        "chapterId": out["chapter_id"], "topicId": out["topic_id"], "negMarks": out["neg_marks"],
        "stemHtml": stem_html, "stemText": stem_text, "answerSpec": answer_spec,
        "solutionHtml": solution_html, "solutionText": solution_text,
    })
    return out


def search_questions(
    query: str = "", limit: int = 10, *, year: int | None = None,
    subject: str | None = None, exam: str | None = None,
    chapter: str | None = None, qtype: str | None = None,
    db_path: Path | str | None = None, operator: str = "OR",
) -> list[dict[str, Any]]:
    """Search bank records with optional exact metadata filters.

    ``operator='AND'`` requires every meaningful term (student search box);
    ``'OR'`` is the recall mode ``related_pyq`` gates by lexical overlap."""
    path = Path(db_path) if db_path else _database_path()
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        exists = con.execute("SELECT 1 FROM sqlite_master WHERE name='questions'").fetchone()
        if not exists:
            return []
        where, params = [], []
        for column, value in (("q.year", year), ("q.subject", subject),
                              ("q.exam", exam), ("q.chapter", chapter),
                              ("q.type", qtype)):
            if value not in (None, ""):
                where.append(f"{column} = ?")
                params.append(value)
        if query.strip():
            match = _fts_query(query, operator)
            if not match:
                return []
            # FTS5 column weights, in table order (stem, solution, subject,
            # chapter, topic): the stem is the question itself, so it is the
            # primary ranking signal; the solution supports it. A weight of
            # 0 on the stem used to score an exact stem match as 0.0 and
            # bury it below every solution match (and out of related_pyq's
            # tail cut entirely).
            sql = ("SELECT q.*, bm25(questions_fts, 8, 2, 1, 1, 1) score "
                   "FROM questions_fts JOIN questions q ON q.rowid=questions_fts.rowid "
                   "WHERE questions_fts MATCH ?")
            args: list[Any] = [match]
            if where:
                sql += " AND " + " AND ".join(where)
            sql += " ORDER BY score LIMIT ?"
            args.extend(params)
            args.append(max(1, min(int(limit), 100)))
        else:
            sql = "SELECT q.*, NULL score FROM questions q"
            args = list(params)
            if where:
                sql += " WHERE " + " AND ".join(where)
            sql += " ORDER BY q.year DESC, q.paper_key, q.qid LIMIT ?"
            args.append(max(1, min(int(limit), 100)))
        return [row_to_question(row) for row in con.execute(sql, args)]
    finally:
        con.close()


def get_question(qid: str, db_path: Path | str | None = None) -> dict[str, Any] | None:
    path = Path(db_path) if db_path else _database_path()
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        row = con.execute("SELECT *, NULL score FROM questions WHERE qid=?", (qid,)).fetchone()
        return row_to_question(row) if row else None
    finally:
        con.close()


def get_drill_question(qid: str, db_path: Path | str | None = None) -> dict[str, Any] | None:
    """Round 0 contract question payload (contracts §1) for one qid, or None."""
    path = Path(db_path) if db_path else _database_path()
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        row = con.execute("SELECT *, NULL score FROM questions WHERE qid=?", (qid,)).fetchone()
        return drill_payload(row) if row else None
    finally:
        con.close()


def get_drill_questions(qids: Iterable[str], db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """Contract payloads for several qids, in the order given (missing qids skipped)."""
    wanted = [str(q) for q in qids]
    if not wanted:
        return []
    path = Path(db_path) if db_path else _database_path()
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        found: dict[str, dict[str, Any]] = {}
        for i in range(0, len(wanted), 500):
            chunk = wanted[i:i + 500]
            marks = ",".join("?" * len(chunk))
            for row in con.execute(f"SELECT *, NULL score FROM questions WHERE qid IN ({marks})", chunk):
                found[row["qid"]] = drill_payload(row)
        return [found[q] for q in wanted if q in found]
    finally:
        con.close()


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the structured PYQ bank")
    parser.add_argument("--bank-dir", default=str(DEFAULT_BANK_DIR))
    parser.add_argument("--db", default=None)
    parser.add_argument("--similarity-threshold", type=float, default=0.55)
    args = parser.parse_args(list(argv) if argv is not None else None)
    stats = ingest(args.bank_dir, args.db, args.similarity_threshold)
    print(json.dumps(stats, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
