"""Tool registry for the in-stream agentic chat layer.

Each tool wraps an existing jeeguru backend (retrieve / pyq_sources / review /
tracker / formulas / caption) so the LLM can call it mid-stream by emitting a
marker line::

    TOOL search_pyqs {"query": "rotation"}

The webapp chat handler scans the model's stream for that line, executes the
tool (with a timeout), feeds the result back as context, and emits
``tool`` / ``tool_result`` SSE events; the frontend renders each result as a
card.  This module holds the registry (``SPEC``), the runner (``execute``)
and the system-prompt block that teaches the marker format.

Payload contract: every ``run()`` returns a dict starting with ``"ok"`` and
never raises; results are size-capped (~6 KB) — citations and URLs, not full
texts.
"""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from urllib.parse import quote

from . import retrieve

MAX_PAYLOAD = 6000  # bytes of JSON
ROOT = Path(__file__).resolve().parent.parent


# --- helpers ----------------------------------------------------------------

def page_url(file: str, page: int) -> str:
    """Viewer URL for a scanned page (1-based, same shape as webapp /pdfpage/)."""
    return f"/pdfpage/{quote(str(file))}/{int(page)}.png"


def _cap_str(v: str, n: int) -> str:
    return v if len(v) <= n else v[:n] + "…"


def _cap(obj, limit=MAX_PAYLOAD):
    """Shrink a payload to <= ``limit`` JSON bytes: trim long strings, then
    drop tail items of the biggest lists."""
    def trim(o):
        if isinstance(o, str):
            return _cap_str(o, 300)
        if isinstance(o, list):
            return [trim(x) for x in o[:20]]
        if isinstance(o, dict):
            return {k: trim(v) for k, v in o.items()}
        return o

    obj = trim(obj)
    while len(json.dumps(obj, ensure_ascii=False, default=str)) > limit:
        lists = [(len(v), k) for k, v in obj.items()
                 if isinstance(v, list) and v]
        if not lists:
            obj = _cap_str(json.dumps(obj, ensure_ascii=False, default=str), limit)
            break
        n, k = max(lists)
        if n <= 1:
            # Every list is already down to one item, so halving cannot
            # shrink anything further ([:1] is a no-op) — without this
            # guard the loop spins forever on a payload that is still
            # over the limit. Fall back to the truncated JSON string,
            # the same fallback as the no-lists case above.
            obj = _cap_str(json.dumps(obj, ensure_ascii=False, default=str), limit)
            break
        obj[k] = obj[k][: max(1, n // 2)]
    return obj


def _passage(h: dict) -> dict:
    out = {"file": h["file"], "page": h["page"],
           "topic": h.get("topic") or "", "text": _cap_str(h.get("text", ""), 280),
           "url": page_url(h["file"], h["page"])}
    # Provenance rides along: the agent harvests these payloads into the
    # answer's passage set, and the relevance floor can only grade rows
    # that still carry their search scores (see retrieve.PROVENANCE_FIELDS).
    for key in retrieve.PROVENANCE_FIELDS:
        if h.get(key) is not None:
            out[key] = h[key]
    return out


# --- tools ------------------------------------------------------------------

def _t_search_notes(query: str, k: int = 5) -> dict:
    # Per-call gathering bound (the agent may search several times per
    # answer; the teach prompt takes everything gathered at full text,
    # so a single call may bring back a real chapter's worth). The
    # gathered set still passes the model-derived admission gate in
    # webapp.answer_retrieval (200-passage ceiling, window budget).
    k = max(1, min(int(k), 48))
    try:
        from . import advanced_retrieve
        hits = advanced_retrieve.advanced_search(
            str(query), k=k, kind="notes", mode="direct", use_loop=False,
            rerank=False, contextual=False)["passages"]
    except Exception:
        hits = retrieve.search(str(query), k=k)
    return {"ok": True, "passages": [_passage(h) for h in hits]}


def _t_search_pyqs(query: str, k: int = 8) -> dict:
    k = max(1, min(int(k), 12))
    hits = retrieve.search(str(query), k=k, kind="pyq")
    years: dict = {}
    con = retrieve.connect()
    try:
        for r in con.execute(
                "SELECT chapter, COUNT(*) n FROM files WHERE kind='pyq' "
                "GROUP BY chapter ORDER BY chapter"):
            if r["chapter"]:
                years[r["chapter"]] = r["n"]
    finally:
        con.close()
    return {"ok": True, "passages": [_passage(h) for h in hits],
            "diagrams": retrieve.diagrams_for(hits, limit=4),
            "years": years}


def _bank_question(q: dict) -> dict:
    return {k: q.get(k) for k in (
        "qid", "exam", "year", "subject", "chapter", "topic", "type",
        "stem_text", "options", "correct", "answer_text", "solution_text",
        "has_image",
    )}


def _coerce_year(value) -> int | None:
    """Bank years are exact-match ints; planners pass strings/lists too."""
    if isinstance(value, (list, tuple)):
        value = value[0] if value else None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _stored_form(value, *, slug: bool = False) -> str | None:
    """Normalise a planner-supplied filter to the bank's stored form.

    The bank stores subject/exam/type as lowercase slugs ('physics',
    'jee-main', 'mcq') while planners naturally emit display forms
    ('Physics', 'JEE Main'); search_questions matches exactly, so the
    display form would silently return nothing.
    """
    text = str(value or "").strip().lower()
    if slug:
        text = text.replace("_", "-").replace(" ", "-")
    return text or None


def _t_search_pyq_bank(query: str = "", k: int = 5, qid: str = "",
                       chapter: str = "", exam: str = "", subject: str = "",
                       qtype: str = "", year=None) -> dict:
    from . import pyq_bank

    if qid:
        question = pyq_bank.get_question(str(qid), db_path=retrieve.db_path())
        return {"ok": True, "questions": [_bank_question(question)] if question else []}
    k = max(1, min(int(k), 8))
    questions = pyq_bank.search_questions(
        str(query), limit=k, db_path=retrieve.db_path(), operator="OR",
        chapter=str(chapter).strip() or None, exam=_stored_form(exam, slug=True),
        subject=_stored_form(subject), qtype=_stored_form(qtype),
        year=_coerce_year(year),
    )
    return {"ok": True, "questions": [_bank_question(q) for q in questions]}


def _t_find_similar_pyqs(question: str = "", query: str = "", k: int = 8) -> dict:
    """Bank questions similar to a question/topic — the similar-PYQ finder.

    ``retrieve.related_pyq`` is the gated matcher (lexical overlap over real
    stems/solutions); when its gate returns nothing, fall back to a raw
    bank search on the same text so a wording miss is not a dead end.
    """
    from . import pyq_bank

    text = str(question or query or "")
    if not text.strip():
        return {"ok": False, "error": "question or query required"}
    k = max(1, min(int(k), 12))
    rows = retrieve.related_pyq(text, k=max(k * 2, 12), limit=k)
    if not rows:
        rows = pyq_bank.search_questions(
            text, limit=k, db_path=retrieve.db_path(), operator="OR")
    return {"ok": True, "questions": [_bank_question(q) for q in rows],
            "note": (f"{len(rows)} similar past-year question(s) from the bank"
                     if rows else
                     "no similar past-year questions found in the bank")}


def _t_make_practice_set(qids=None, query: str = "", k: int = 8) -> dict:
    """Assemble a practice set: exact qids when named, else a bank search.

    The returned questions join the answer's PYQ candidates, so the normal
    PYQ-CHOICE -> practice-card -> drill flow carries the set to the student.
    """
    from . import pyq_bank

    questions: list = []
    if qids:
        if isinstance(qids, str):
            qids = [qids]
        for qid in list(qids)[:12]:
            question = pyq_bank.get_question(str(qid),
                                             db_path=retrieve.db_path())
            if question:
                questions.append(question)
    elif str(query).strip():
        k = max(1, min(int(k), 12))
        questions = pyq_bank.search_questions(
            str(query), limit=k, db_path=retrieve.db_path(), operator="OR")
    return {"ok": True, "practice_set": True,
            "qids": [q.get("qid") for q in questions],
            "questions": [_bank_question(q) for q in questions],
            "note": (f"practice set of {len(questions)} question(s)"
                     if questions else
                     "no questions matched — try find_similar_pyqs or "
                     "search_pyq_bank with different terms")}


def _t_make_twin() -> dict:
    """Registry placeholder: the real gate lives in the agent loop.

    Only ``agent_teacher`` may authorise a twin, and only after its own
    bank searches returned nothing; a direct call gets the honest refusal.
    """
    return {"ok": False,
            "error": "make_twin is gated: only the agent planner may use "
                     "it, after bank searches return no questions"}


def _t_web_search(query: str = "", k: int = 5) -> dict:
    from . import websearch
    return websearch.web_search(str(query), k=k)


def _t_web_fetch(url: str = "", max_chars: int = 4000) -> dict:
    from . import websearch
    return websearch.web_fetch(str(url), max_chars=max_chars)


def _t_pyq_solution(qno, key_pdf: str = "", page: int = 0) -> dict:
    """Official answer for one question number from the keys sidecar JSONs."""
    qno = str(qno).strip().lstrip("Qq. ")
    keys_dir = ROOT / "papers"
    out = []
    for side in sorted(keys_dir.glob("**/keys/*.answers.json")):
        if key_pdf and key_pdf.lower() not in side.name.lower():
            continue
        try:
            data = json.loads(side.read_text())
        except Exception:
            continue
        if qno in (data.get("answers") or {}):
            out.append({"file": data.get("file", side.stem), "qno": qno,
                        "answer": data["answers"][qno]})
    res = {"ok": bool(out), "answers": out}
    if out and page:
        pt = retrieve.page_text(out[0]["file"], int(page))
        if pt:
            res["ocr"] = _cap_str(pt["text"], 1200)
    if not out:
        res["error"] = f"no official key found for Q{qno}"
    return res


_QNO_RE = re.compile(r"(?:^|\n)\s*(?:Q\.?\s*)?(\d{1,3})[\.\)\s]", re.M)

def _t_build_paper(topic: str, n: int = 8, years=None) -> dict:
    """Mixed PYQ paper: n questions spread across years, official keys attached."""
    n = max(1, min(int(n), 10))
    hits = retrieve.search(str(topic), k=min(60, n * 6), kind="pyq")
    by_year: dict = {}
    for h in hits:
        by_year.setdefault(h.get("topic") or "misc", []).append(h)
    want = [str(y) for y in (years or [])]
    picked, seen = [], set()
    order = sorted(by_year, key=lambda t: -len(by_year[t]))
    for t in order:  # round-robin across years/chapters for the "mix"
        for h in by_year[t]:
            key = (h["file"], h["page"])
            if key in seen or len(picked) >= n:
                continue
            if want and not any(w in (h["file"] + t) for w in want):
                continue
            seen.add(key)
            m = _QNO_RE.search((h.get("text") or "")[:200])
            q = _passage(h)
            q["qno"] = m.group(1) if m else None
            picked.append(q)
            if len(picked) >= n:
                break
        if len(picked) >= n:
            break
    # attach official answers where a qno is parseable
    answers: dict = {}
    for side in sorted((ROOT / "papers").glob("**/keys/*.answers.json")):
        try:
            answers.update(json.loads(side.read_text()).get("answers") or {})
        except Exception:
            pass
    for q in picked:
        if q["qno"] and q["qno"] in answers:
            q["official_answer"] = answers[q["qno"]]
    return {"ok": True, "topic": str(topic), "questions": picked,
            "note": ("questions mixed across papers; official answers attached "
                     "where a question number was found" if picked
                     else "no PYQ passages matched this topic — try search_pyqs "
                          "first or a different topic")}


def _t_diagrams(query: str, n: int = 4) -> dict:
    from . import caption
    rows = caption.search(str(query), k=max(1, min(int(n), 6)))
    out = [{"file": r.get("file"), "page": r.get("page"),
            "path": r.get("path"), "url": "/" + r.get("path", "").lstrip("/")}
           for r in rows]
    return {"ok": bool(out), "diagrams": out}


def _t_open_page(file: str, page: int) -> dict:
    pt = retrieve.page_text(str(file), int(page))
    if not pt:
        return {"ok": False, "error": f"page not found: {file} p.{page}"}
    return {"ok": True, "file": file, "page": int(page),
            "text": _cap_str(pt["text"], 2000), "url": page_url(file, page),
            "diagrams": pt["diagrams"]}


def _t_open_page_image(file: str, page: int, cfg: dict | None = None) -> dict:
    from . import config, vision
    # cfg is the caller's request config: a student's own (BYO) model
    # reads the page on their asks. Without one, the server config —
    # exactly as before this parameter existed.
    return vision.read_page(str(file), int(page), cfg or config.load())


def _t_solve(question: str) -> dict:
    """Context grounding for the main LLM loop — solving stays with the model."""
    hits = retrieve.search(str(question), k=3)
    return {"ok": True, "note": "handled by main loop",
            "context": [_passage(h) for h in hits]}


def _t_study_stats(days: int = 7) -> dict:
    from .tracker import recent, summary
    days = max(1, min(int(days), 365))
    s = summary(days)
    return {"ok": True, "summary": s, "recent": recent(5)}


def _t_formulas(topic: str, k: int = 6) -> dict:
    from .formulas import collect
    sections = collect(str(topic), k=max(1, min(int(k), 8)))
    for s in sections:
        s["images"] = [{"path": p, "url": "/" + p} for p in s.get("images", [])]
        s["latex"] = [_cap_str(x, 160) for x in s.get("latex", [])[:8]]
    return {"ok": bool(sections), "topic": str(topic), "sections": sections}


def _t_due_cards() -> dict:
    from .review import due, stats
    cards = due()
    for c in cards:
        c["question"] = _cap_str(c.get("question", ""), 200)
        c["answer"] = _cap_str(c.get("answer", ""), 160)
    return {"ok": True, "due": cards, "stats": stats()}


SPEC = {
    "search_notes": {
        "desc": "Search the notes corpus (BM25) for passages on a topic.",
        "args_schema": {"query": "str (required)", "k": "int <=6 (default 5)"},
        "run": _t_search_notes,
    },
    "search_pyqs": {
        "desc": "Search past-year JEE questions (PYQ corpus) for a topic; returns passages, diagram crops and per-year counts.",
        "args_schema": {"query": "str (required)", "k": "int <=12 (default 8)"},
        "run": _t_search_pyqs,
    },
    "search_pyq_bank": {
        "desc": "Search the structured PYQ bank, or fetch one question by qid. Returns qid, stem, options, answer and solution. Optional exact-match filters: chapter, exam, subject, qtype, year.",
        "args_schema": {"query": "str (default empty)", "k": "int <=8 (default 5)", "qid": "str (optional exact fetch)",
                        "chapter": "str (optional, bank chapter name)", "exam": "str (optional)",
                        "subject": "str (optional)", "qtype": "str (optional)", "year": "int (optional, exact match)"},
        "run": _t_search_pyq_bank,
    },
    "find_similar_pyqs": {
        "desc": "Find past-year questions similar to a question or topic (the similar-PYQ finder). Returns real bank questions with qid, exam, year, chapter, topic, stem, options, official answer and solution.",
        "args_schema": {"question": "str (the question or topic text)", "query": "str (fallback when no question text)", "k": "int <=12 (default 8)"},
        "run": _t_find_similar_pyqs,
    },
    "make_practice_set": {
        "desc": "Assemble a practice set from bank questions: exact qids when named, otherwise a bank search on query. The set joins the answer's practice cards, ready to drill.",
        "args_schema": {"qids": "list[str] (optional exact set)", "query": "str (optional search)", "k": "int <=12 (default 8)"},
        "run": _t_make_practice_set,
    },
    "make_twin": {
        "desc": "Agent-planner gate only: authorises one generated practice question when the bank has none. Direct calls are refused.",
        "args_schema": {},
        "run": _t_make_twin,
    },
    "web_search": {
        "desc": "Search the public web (provider from SEARCH_PROVIDER env: searxng|brave|ddg). Honest not-configured/unavailable no-op otherwise.",
        "args_schema": {"query": "str (required)", "k": "int <=10 (default 5)"},
        "run": _t_web_search,
    },
    "web_fetch": {
        "desc": "Fetch one public http/https page and return its extracted plain text (no key needed).",
        "args_schema": {"url": "str (required)", "max_chars": "int <=20000 (default 4000)"},
        "run": _t_web_fetch,
    },
    "pyq_solution": {
        "desc": "Official answer for one question number from the answer-key PDFs.",
        "args_schema": {"qno": "str|int (required)", "key_pdf": "str filter (optional)",
                        "page": "int (optional, adds OCR text)"},
        "run": _t_pyq_solution,
    },
    "build_paper": {
        "desc": "Build a mixed PYQ question paper on a topic (n questions across years, official answers attached).",
        "args_schema": {"topic": "str (required)", "n": "int <=10 (default 8)",
                        "years": "list[str] (optional filter)"},
        "run": _t_build_paper,
    },
    "diagrams": {
        "desc": "Find figure/diagram crops matching a caption query.",
        "args_schema": {"query": "str (required)", "n": "int <=6 (default 4)"},
        "run": _t_diagrams,
    },
    "open_page": {
        "desc": "Open one scanned page: OCR text + viewer URL + its diagrams.",
        "args_schema": {"file": "str (required)", "page": "int 1-based (required)"},
        "run": _t_open_page,
    },
    "open_page_image": {
        "desc": "Read a rendered page image with the configured vision model; honest OCR/diagram fallback if vision is unavailable.",
        "args_schema": {"file": "str (required)", "page": "int 1-based (required)"},
        "run": _t_open_page_image,
    },
    "solve": {
        "desc": "Ground a question with 3 passages for the main answer loop.",
        "args_schema": {"question": "str (required)"},
        "run": _t_solve,
    },
    "study_stats": {
        "desc": "Study tracker summary (topics/queries over N days) + recent queries.",
        "args_schema": {"days": "int (default 7)"},
        "run": _t_study_stats,
    },
    "formulas": {
        "desc": "Harvest formula sections (LaTeX + images) for a topic.",
        "args_schema": {"topic": "str (required)", "k": "int <=8 (default 6)"},
        "run": _t_formulas,
    },
    "due_cards": {
        "desc": "Doubt-deck cards due for review right now.",
        "args_schema": {},
        "run": _t_due_cards,
    },
}


# --- execution ---------------------------------------------------------------

def execute(name: str, args: dict | None = None, timeout_s: float = 8.0,
            cfg: dict | None = None) -> dict:
    """Run a tool by name in a thread with a hard timeout; never raises.

    ``cfg`` (the caller's request config) reaches only the page-image
    reader: it is what lets a student's own (BYO) model read a page on
    their asks instead of the server lane's vision model."""
    entry = SPEC.get(name)
    if not entry:
        return {"ok": False, "error": f"unknown tool: {name}",
                "available": sorted(SPEC)}
    args = args or {}
    out: list = []

    def _go():
        try:
            if name == "open_page_image" and cfg is not None:
                out.append(_t_open_page_image(
                    args.get("file"), args.get("page"), cfg) or {"ok": True})
            else:
                out.append(entry["run"](**args) or {"ok": True})
        except Exception as e:  # noqa: BLE001 — tool boundary must not raise
            out.append({"ok": False, "error": f"{type(e).__name__}: {e}"})

    th = threading.Thread(target=_go, daemon=True)
    th.start()
    th.join(timeout_s)
    if not out:
        return {"ok": False, "error": f"tool timed out after {timeout_s}s"}
    return _cap(out[0])


# --- system prompt -----------------------------------------------------------

def SYSTEM_PROMPT_BLOCK() -> str:
    names = ", ".join(SPEC)
    lines = [
        "TOOLS: you may call tools by emitting, on its own line, exactly:",
        'TOOL <name> {"arg": "value"}',
        f"Available: {names}.",
        "Examples:",
        'TOOL search_pyqs {"query": "rotational motion"}',
        'TOOL pyq_solution {"qno": 12}',
        'TOOL build_paper {"topic": "electrostatics", "n": 6}',
        "Rules: call a tool only when it helps; one per line; wait for its "
        "RESULT (inserted above) before continuing; at most 3 tools per "
        "answer; never mention the TOOL syntax to the user.",
    ]
    return "\n".join(lines)
