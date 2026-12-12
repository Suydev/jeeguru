"""Shared retrieval core over the SQLite FTS5 index."""
import logging
import os
import re
import sqlite3
from pathlib import Path

from . import config, semantic

# Hybrid retrieval tuning. Reciprocal Rank Fusion with the standard
# Cormack-Clarke k=60 blends the lexical and semantic rankings; the pool
# size caps how many top-cosine rows join the FTS list before fusion.
_log = logging.getLogger("jeeguru.retrieve")

HYBRID_RRF_K = 60
DEFAULT_HYBRID_POOL = 32
DEFAULT_PYQ_SEMANTIC_THRESHOLD = 0.55

HYBRID_RETRIEVAL_SOURCE = "hybrid"
SEMANTIC_RETRIEVAL_SOURCE = "semantic"

_TOKEN_RE = re.compile(
    r"[A-Za-z0-9_\-\u0080-\u024F]+(?:\.\d+)?"
)
_STOP_TERMS = frozenset({
    "what", "is", "the", "a", "an", "of", "in", "on", "how",
    "does", "do", "explain", "tell", "me", "and", "to", "for",
    "with", "why", "when", "find", "derive", "prove", "can", "you",
})

# Topic-name fallback rows are retrieval guesses, not FTS matches. Keep their
# score for backward compatibility with existing consumers, but identify them
# by source rather than relying on a magic score comparison.
TOPIC_GUESS_SCORE = -9.0
FTS_RETRIEVAL_SOURCE = "fts"
TOPIC_GUESS_RETRIEVAL_SOURCE = "topic_guess"

# The grading signals _strong_hit() reads. Search rows carry them; any
# intermediary that reshapes a hit (tool payloads, the agent's harvest)
# must carry them over or the relevance floor cannot grade the row.
PROVENANCE_FIELDS = ("score", "bm25_score", "semantic_score",
                     "retrieval_source", "retrieval_strategy",
                     "lexical_strategy")


def db_path():
    return Path(config.load()["data_dir"]) / "index.db"


def _query_terms(q: str) -> list[str]:
    """Return the unique terms sent to FTS, in query order.

    ``related_pyq`` reuses these exact terms for its lexical relevance gate,
    so the candidate gate and the FTS query cannot silently disagree about
    stop words or token boundaries.
    """
    raw = _TOKEN_RE.findall(q)
    terms = [
        term.casefold()
        for term in raw
        if term.casefold() not in _STOP_TERMS and len(term) > 1
    ]
    if not terms:
        terms = [term.casefold() for term in raw]
    return list(dict.fromkeys(terms))


def _lexical_terms(text: str) -> set[str]:
    """Token set for checking whether a retrieved row matches the query."""
    return {term.casefold() for term in _TOKEN_RE.findall(text or "")}


class IndexSchemaError(sqlite3.OperationalError):
    """The index lacks a table or column this module queries (P1)."""


class IndexQueryError(sqlite3.OperationalError):
    """A real database error during FTS search, not a malformed query (P2)."""


# Tables/columns this module queries. semantic_* are optional (an index built
# with hybrid retrieval off has none), but when present they must be whole.
_REQUIRED_SCHEMA = {
    "files": ("file", "chapter", "topic", "subject", "kind", "pages",
              "text_pages", "ocr_pages"),
    "chunks": ("text", "topic", "subject", "file", "page"),
    "pages": ("file", "page", "source", "text"),
    "diagrams": ("file", "page", "path"),
}
_OPTIONAL_SCHEMA = {
    "semantic_model": ("key", "value"),
    "semantic_vectors": ("rowid", "vec"),
}
# sqlite messages for a malformed FTS5 MATCH expression (public result: []).
_MALFORMED_FTS_MARKERS = ("fts5: syntax error", "unterminated string",
                          "unknown special query")


def _schema_problems(con) -> list[str]:
    """PRAGMA/sqlite_master only; never scans data."""
    sql = {r[0]: (r[1] or "") for r in con.execute(
        "SELECT name, sql FROM sqlite_master WHERE type='table'")}
    problems = []
    for table, cols in {**_REQUIRED_SCHEMA, **_OPTIONAL_SCHEMA}.items():
        if table not in sql:
            if table in _REQUIRED_SCHEMA:
                problems.append(f"missing table '{table}'")
            continue
        have = {r[1] for r in con.execute(f"PRAGMA table_info({table})")}
        missing = [c for c in cols if c not in have]
        if missing:
            problems.append(f"table '{table}' missing column(s) {', '.join(missing)}")
    if "chunks" in sql and "fts5" not in sql["chunks"].lower():
        problems.append("table 'chunks' is not an FTS5 virtual table")
    return problems


def connect():
    path = db_path()
    con = sqlite3.connect(path, timeout=30)
    con.row_factory = sqlite3.Row
    tables = {r[0] for r in con.execute(
        "SELECT name FROM sqlite_master WHERE type='table'")}
    if "files" in tables:
        # Migration: add kind column to existing files tables that lack it
        cols = {r[1] for r in con.execute("PRAGMA table_info(files)")}
        if "kind" not in cols:
            con.execute("ALTER TABLE files ADD COLUMN kind TEXT DEFAULT 'notes'")
            con.commit()
    problems = _schema_problems(con)
    if problems:
        con.close()
        raise IndexSchemaError(
            f"jeeguru index at {path} is not a usable index: "
            + "; ".join(problems) + ". Rebuild it with the indexer.")
    return con


def sanitize_query(q: str, operator: str = "AND") -> str:
    """Build a safe FTS5 query from student text.

    The primary retrieval pass requires every meaningful term. Callers may
    explicitly request ``OR`` for a recall fallback after the strict pass
    returns no rows. Keeping that fallback explicit prevents a broad OR query
    from silently becoming the normal ranking strategy.
    """
    operator = operator.upper()
    if operator not in {"AND", "OR"}:
        raise ValueError("operator must be AND or OR")
    return f" {operator} ".join(
        f'"{term.replace(chr(34), chr(34) * 2)}"'
        for term in _query_terms(q)
    )


# LaTeX command names and exam-framing words carry no topic signal. A
# pasted paper question ("Match List I with List II", $\oint \vec B...$,
# "Options: (A) A-IV, B-III...") must reduce to the concepts it is about
# before a notes search can match it; its literal token set is mostly
# typesetting (oint, varepsilon_o, frac) and option encodings.
_LATEX_NOISE = frozenset({
    "oint", "vec", "overrightarrow", "overline", "underline", "frac",
    "dfrac", "tfrac", "mu", "epsilon", "varepsilon", "phi", "theta",
    "vartheta", "alpha", "beta", "gamma", "delta", "lambda", "omega",
    "sigma", "rho", "eta", "zeta", "tau", "chi", "psi", "xi", "nu",
    "kappa", "infty", "partial", "nabla", "times", "cdot", "ldots",
    "cdots", "pm", "mp", "leq", "geq", "neq", "approx", "equiv",
    "propto", "rightarrow", "leftarrow", "leftrightarrow", "text",
    "mathrm", "mathbf", "mathit", "mathbb", "mathcal", "left", "right",
    "begin", "end", "quad", "qquad", "displaystyle", "limits", "sum",
    "int", "prod", "sqrt", "sin", "cos", "tan", "log", "ln", "exp",
    "min", "max", "det", "deg",
})
_FRAMING_TERMS = frozenset({
    "match", "list", "choose", "correct", "answer", "answers", "option",
    "options", "given",
    "below", "following", "statement", "statements", "column", "columns",
    "respectively", "assertion", "reason", "passage", "based", "mark",
    "marks",
})
_ROMAN_TERMS = frozenset({
    "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x",
})
_OPTION_CODE_RE = re.compile(r"^[a-d]-(?:i|ii|iii|iv|v)$")


def distilled_query(question: str) -> str:
    """The searchable topic terms inside a formula-heavy pasted question.

    Strips LaTeX commands and subscript tokens (``mu_o``, ``phi_e``),
    option encodings (A-IV, B-III) and exam framing, keeping the concept
    words a notes search can match. This is the RETRY query only: it is
    consulted when the literal question retrieved nothing the relevance
    floor would grade, so a "no matches" verdict is earned against the
    distilled terms too — never the primary query.
    """
    text = re.sub(r"\\[a-zA-Z]+", " ", question or "")
    terms = []
    for term in _query_terms(text):
        if ("_" in term or term.isdigit() or len(term) < 3
                or term in _LATEX_NOISE or term in _FRAMING_TERMS
                or term in _ROMAN_TERMS or _OPTION_CODE_RE.match(term)):
            continue
        terms.append(term)
    return " ".join(terms[:14])


def search(question: str, k: int | None = None, kind: str | None = None):
    cfg = config.load()
    k = k or cfg["top_k"]
    con = connect()
    hits = []
    kind_clause = " AND f.kind = ?" if kind else ""
    kind_params = ([kind] if kind else [])

    terms = _query_terms(question)
    if terms:
        def run_fts(operator: str):
            query = sanitize_query(question, operator=operator)
            return [dict(row) for row in con.execute(
                f"""SELECT c.rowid AS rowid, c.text, c.topic, c.subject,
                           c.file, c.page,
                           bm25(chunks) AS score,
                           '{FTS_RETRIEVAL_SOURCE}' AS retrieval_source,
                           '{operator.lower()}' AS retrieval_strategy,
                           '{operator.lower()}' AS lexical_strategy
                   FROM chunks c JOIN files f ON c.file = f.file
                   WHERE chunks MATCH ?{kind_clause}
                   ORDER BY score LIMIT ?""",
                (query, *kind_params, k),
            )]

        try:
            # Precision first: all meaningful terms must occur in the same
            # chunk. Only an empty strict result permits the broader recall
            # pass. A short strict list is still evidence, not a reason to
            # contaminate it with one-word matches.
            hits = run_fts("AND")
            if not hits and len(terms) > 1:
                hits = run_fts("OR")
        except sqlite3.OperationalError as e:
            # Malformed FTS input keeps its public behaviour: no matches.
            # Anything else (corrupt FTS index, missing table) is a real
            # database error and must not masquerade as an empty corpus.
            if not any(m in str(e) for m in _MALFORMED_FTS_MARKERS):
                con.close()
                _log.error("FTS search failed on %s: %s", db_path(), e)
                raise IndexQueryError(f"index search failed: {e}") from e
            hits = []

    # Hybrid retrieval. When the knob is on AND the index carries built
    # vectors AND the question embeds, blend the semantic ranking into
    # ``hits`` by reciprocal rank fusion. With the knob off, no vectors
    # present, or no vocabulary overlap, the lexical ``hits`` list is
    # returned untouched -- preserving the Round 1/2 behaviour exactly.
    if config.truthy(cfg.get("hybrid_retrieval")):
        hits = _blend_semantic(con, question, hits, k, kind, kind_clause,
                               kind_params, cfg)

    if len(hits) < 3:  # topic-name fallback
        first = (re.findall(r"[A-Za-z]{4,}", question) or [""])[0]
        if first:
            params = [f"%{first}%"] + kind_params + [k]
            extra = [dict(row) for row in con.execute(
                f"""SELECT c.rowid AS rowid, c.text, c.topic, c.subject,
                           c.file, c.page,
                           {TOPIC_GUESS_SCORE} AS score,
                           '{TOPIC_GUESS_RETRIEVAL_SOURCE}' AS retrieval_source,
                           'topic_like' AS retrieval_strategy
                   FROM chunks c JOIN files f ON c.file = f.file
                   WHERE f.topic LIKE ?{kind_clause} LIMIT ?""",
                tuple(params),
            )]
            seen = {(hit["file"], hit["page"]) for hit in hits}
            hits += [
                row for row in extra
                if (row["file"], row["page"]) not in seen
            ]

    con.close()
    return hits


def _blend_semantic(con, question, fts_hits, k, kind, kind_clause,
                    kind_params, cfg):
    """Fuse FTS ranking with LSA cosine ranking by RRF.

    Returns the lexical list unchanged when the index carries no vectors,
    when no query term is in the model vocabulary, or when a scan returns
    nothing. Semantic-only hits are tagged ``semantic`` (strategy
    ``cosine``); hits present in both rankings are tagged ``hybrid``
    (strategy ``fused``) and keep their lexical bm25 score so
    ``related_pyq`` can still apply its relative tail cut.
    """
    model = semantic.SemanticModel.load(con)
    if model is None:
        return fts_hits
    sem = semantic.semantic_scores(con, question, model=model)
    if not sem:
        return fts_hits

    if kind:
        kind_rowids = {
            row[0] for row in con.execute(
                "SELECT c.rowid FROM chunks c JOIN files f ON c.file = f.file"
                " WHERE f.kind = ?", (kind,))
        }
        sem = {rid: score for rid, score in sem.items()
               if rid in kind_rowids}
        if not sem:
            return fts_hits

    try:
        pool = int(cfg.get("hybrid_semantic_pool") or DEFAULT_HYBRID_POOL)
    except (TypeError, ValueError):
        pool = DEFAULT_HYBRID_POOL
    top_sem = sorted(sem.items(), key=lambda kv: -kv[1])[:max(pool, k)]
    sem_rank = {rid: idx for idx, (rid, _) in enumerate(top_sem)}
    sem_scores = {rid: score for rid, score in top_sem}

    by_rowid = {hit["rowid"]: dict(hit) for hit in fts_hits
                if hit.get("rowid") is not None}
    fts_rank = {rowid: idx for idx, rowid in enumerate(by_rowid)}

    missing = [rid for rid in sem_rank if rid not in by_rowid]
    if missing:
        marks = ",".join("?" * len(missing))
        rows = con.execute(
            f"""SELECT c.rowid AS rowid, c.text, c.topic, c.subject,
                       c.file, c.page
               FROM chunks c JOIN files f ON c.file = f.file
               WHERE c.rowid IN ({marks}){kind_clause}""",
            (*missing, *kind_params),
        ).fetchall()
        for row in rows:
            data = dict(row)
            data["score"] = None  # no bm25 for a semantic-only row
            data["retrieval_source"] = SEMANTIC_RETRIEVAL_SOURCE
            data["retrieval_strategy"] = "cosine"
            by_rowid[data["rowid"]] = data

    fused = []
    for rowid, hit in by_rowid.items():
        rrf = 0.0
        in_fts = rowid in fts_rank
        in_sem = rowid in sem_rank
        if in_fts:
            rrf += 1.0 / (HYBRID_RRF_K + fts_rank[rowid] + 1)
        if in_sem:
            rrf += 1.0 / (HYBRID_RRF_K + sem_rank[rowid] + 1)
        hit["rrf_score"] = rrf
        if in_sem:
            hit["semantic_score"] = sem_scores[rowid]
        if in_fts and in_sem:
            hit["retrieval_source"] = HYBRID_RETRIEVAL_SOURCE
            hit["retrieval_strategy"] = "fused"
        elif in_sem and hit.get("retrieval_source") not in (
                FTS_RETRIEVAL_SOURCE, HYBRID_RETRIEVAL_SOURCE):
            hit["retrieval_source"] = SEMANTIC_RETRIEVAL_SOURCE
            hit["retrieval_strategy"] = "cosine"
        # else: pure-FTS rows below the semantic pool keep their tags.
        fused.append(hit)

    fused.sort(key=lambda h: -h["rrf_score"])
    return fused[:k]



def _bm25_value(hit):
    # Browser evidence carries the FTS bm25 in ``score`` and may carry
    # ``bm25_score: None`` after sanitising; a present-but-None key must
    # not shadow the real score or every browser passage fails the
    # relevance floor (live "0 passages cited", 2026-12-11).
    score = hit.get("bm25_score")
    if not isinstance(score, (int, float)):
        score = hit.get("score")
    return score if isinstance(score, (int, float)) else None


# Ask-shape words, not topic words: "teach Coordination deep" has ONE
# topic term. Counting teach/deep/chapter as terms that must overlap the
# passage made overlap>=2 impossible for one-word chapters, so the floor
# threw away strong Coordination passages (live 2026-12-12: 0 cited,
# "beyond class notes"). Strip them for the VERDICT only; FTS query
# terms and ranking are untouched.
_INTENT_TERMS = frozenset({
    "teach", "teaching", "taught", "deep", "deeply", "revise",
    "revision", "revising", "learn", "study", "chapter", "whole",
    "full", "entire", "complete", "every", "all", "each", "concept",
    "concepts", "topic", "topics", "please", "summarise",
    "summarize", "continue", "remaining", "smallest", "depth",
})


def _topic_terms_for_verdict(question: str) -> set[str]:
    terms = {t for t in _query_terms(question) if t not in _INTENT_TERMS}
    return terms or set(_query_terms(question))


def _hit_terms(hit) -> set[str]:
    return _lexical_terms(f"{hit.get('text', '')} {hit.get('topic', '')}")


def _metadata_terms(hit) -> set[str]:
    return _lexical_terms(f"{hit.get('file', '')} {hit.get('topic', '')}")


def _min_term_span(text: str, terms: set[str],
                   need: int | None = None) -> int | None:
    """Smallest token window containing the query terms, or None.

    ``need`` (default: every term) asks instead for the smallest window
    covering at least that many DISTINCT terms. Topical contact is about
    a compact cluster of the query's terms occurring together, not about
    every overlapping term fitting inside one window: on a full page
    about Maxwell's equations the terms "maxwell", "equations" and
    "laws" are all present and on-topic yet sit ~40 tokens apart at
    their closest joint span, so the all-terms window graded the single
    best page in the corpus as no contact at all.
    """
    if not terms:
        return None
    if need is None or need >= len(terms):
        need = len(terms)
    positions = {term: [] for term in terms}
    tokens = [term.casefold() for term in _TOKEN_RE.findall(text or "")]
    for i, token in enumerate(tokens):
        if token in positions:
            positions[token].append(i)
    if sum(1 for found in positions.values() if found) < need:
        return None
    if need == len(terms):
        first_term = next(iter(terms))
        best = None
        for pos in positions[first_term]:
            lo = hi = pos
            for term_positions in positions.values():
                nearest = min(term_positions, key=lambda p: abs(p - pos))
                lo, hi = min(lo, nearest), max(hi, nearest)
            span = hi - lo + 1
            best = span if best is None else min(best, span)
        return best
    events = sorted(
        (pos, term) for term, found in positions.items() for pos in found)
    counts: dict[str, int] = {}
    best = None
    left = 0
    for right, (rpos, rterm) in enumerate(events):
        counts[rterm] = counts.get(rterm, 0) + 1
        while len(counts) >= need:
            span = rpos - events[left][0] + 1
            best = span if best is None else min(best, span)
            lterm = events[left][1]
            counts[lterm] -= 1
            if counts[lterm] == 0:
                del counts[lterm]
            left += 1
    return best


def _has_topical_contact(hit, query_terms: set[str], overlap_terms: set[str]) -> bool:
    """Reject passing mentions in unrelated chapters.

    Metadata contact covers chapter-level matches (wave optics notes). If the
    chapter does not name a multi-term topic, the overlapping query terms must
    appear as a compact phrase in the body (carbon dating, conical pendulum),
    not as isolated passing words in an unrelated section. For a single-term
    query, span is vacuous, so require the body to mention that term at least
    twice before calling it topical evidence.
    """
    required = min(2, len(query_terms))
    if len(query_terms & _metadata_terms(hit)) >= required:
        return True
    if len(overlap_terms) == 1:
        term = next(iter(overlap_terms))
        body_terms = _lexical_terms(hit.get("text", ""))
        if term not in body_terms:
            return False
        return sum(
            1 for token in _TOKEN_RE.findall(hit.get("text", ""))
            if token.casefold() == term
        ) >= 2
    # A compact PAIR of the overlapping terms is the contact signal (the
    # phrase-anchor search grades its own pairs the same way). Requiring
    # the whole overlap set inside one window made contact *harder* the
    # more on-topic vocabulary a page carried.
    span = _min_term_span(hit.get("text", ""), set(overlap_terms),
                          need=min(2, len(overlap_terms)))
    return span is not None and span <= 6


def _ungradable_hit(hit) -> bool:
    """True when a row carries none of the signals the verdict reads."""
    return (hit.get("retrieval_source") is None
            and hit.get("lexical_strategy") is None
            and _bm25_value(hit) is None
            and not isinstance(hit.get("semantic_score"), (int, float)))


def _strong_hit(hit, query_terms: set[str], min_bm25: float) -> bool:
    src = hit.get("retrieval_source")
    if src == TOPIC_GUESS_RETRIEVAL_SOURCE or hit.get("score") == TOPIC_GUESS_SCORE:
        return False
    bm25 = _bm25_value(hit)
    overlap_terms = query_terms & _hit_terms(hit)
    overlap = len(overlap_terms)
    topical = _has_topical_contact(hit, query_terms, overlap_terms)
    # ``lexical_strategy`` is stamped by the FTS pass and survives hybrid
    # fusion (which rewrites retrieval_strategy to "fused") and the advanced
    # layer's RRF (which copies the row). A strict-AND row contains every
    # meaningful query term in one chunk, but it still must be the row's topic:
    # compact phrase/body contact or chapter metadata contact distinguishes
    # real coverage from isolated passing mentions in unrelated notes.
    if (hit.get("lexical_strategy") == "and" and bm25 is not None
            and overlap >= min(2, len(query_terms)) and topical):
        return True
    # OR-fallback / legacy rows need a strong absolute bm25, two terms and the
    # same topical-contact guard.
    if (bm25 is not None and bm25 <= min_bm25
            and overlap >= min(2, len(query_terms)) and topical):
        return True
    # Semantic-only evidence is allowed only when it still shares enough topic
    # language with the original query. Cosine alone overlaps between covered
    # and uncovered probes on the real index, so it is never sufficient.
    # GuruRank Candidate-A rows carry score=None (deep OR + LSA pool,
    # reranked on device): the model score is their provenance. A
    # reranked row with real topical overlap is strong evidence —
    # without this every such passage died at the floor and fresh
    # answers cited 0 passages (preview fail, 2026-12-11).
    if isinstance(hit.get("gururank_score"), (int, float)) and topical \
            and overlap >= min(2, len(query_terms)):
        return True
    if src == SEMANTIC_RETRIEVAL_SOURCE and overlap >= max(2, min(len(query_terms), 2)):
        sem = hit.get("semantic_score")
        return isinstance(sem, (int, float)) and sem >= 0.62
    return False


def no_coverage_verdict(question: str, hits, cfg: dict | None = None) -> dict:
    """Explicit coverage verdict for final retrieval evidence.

    Calibrated on the shipped 5,727-chunk index: real covered JEE probes had
    strict AND/fused hits with best bm25 roughly <= -9.0, while uncovered probes
    had empty strict-AND and weak OR/fused lexical support around -3.5..-8.8;
    their cosine scores overlapped real hits, so cosine alone is not evidence.
    """
    cfg = cfg or config.load()
    terms = _topic_terms_for_verdict(question)
    evidence = evidence_hits(list(hits or []))
    if not terms or not evidence:
        return {"not_covered": True, "reason": "empty", "strong_hits": 0}
    # Rows with no provenance at all (no source tag, no lexical strategy, no
    # bm25, no cosine) cannot be graded. search() stamps every row it returns,
    # so these only come from older callers, cached payloads or test stubs.
    # Same backward-compatibility rule as evidence_hits(): keep them rather
    # than declare the notes silent on evidence we cannot measure.
    if any(_ungradable_hit(h) for h in evidence):
        return {"not_covered": False, "reason": "ungradable_legacy_rows",
                "strong_hits": 0}
    try:
        floor = float(cfg.get("retrieval_min_bm25_strong", -9.0))
    except (TypeError, ValueError):
        floor = -9.0
    strong = [h for h in evidence if _strong_hit(h, terms, floor)]
    return {
        "not_covered": not bool(strong),
        "reason": "strong_evidence" if strong else "below_relevance_floor",
        "strong_hits": len(strong),
        "min_bm25": floor,
    }

def evidence_hits(hits):
    """Return only rows that may ground an answer or citation.

    Topic-name fallback rows are navigation guesses. They can help a student
    discover a chapter in search UI, but they are not textual evidence and
    must never enter an LLM context, evidence strip, or citation list.

    Older callers or cached rows may not carry provenance. Those rows are
    retained for backward compatibility unless they use the historical
    topic-guess sentinel score.
    """
    return [
        hit for hit in hits
        if hit.get("retrieval_source") != TOPIC_GUESS_RETRIEVAL_SOURCE
        and hit.get("score") != TOPIC_GUESS_SCORE
    ]


def relevance_floor_hits(question: str, hits, cfg: dict | None = None):
    """Keep only passages strong enough to expose as answer evidence.

    ``no_coverage_verdict`` answers a set-level question: whether at least one
    retrieved row proves that the corpus covers the question. That is not
    enough for the Sources panel, because weak tail rows can sit beside one
    strong row and appear under "Also retrieved". Apply the same calibrated
    per-row floor here before passages reach the prompt or student UI.

    Rows from older callers that carry no score/provenance are retained: there
    is no honest signal with which to grade them. Topic guesses are always
    removed by ``evidence_hits`` first.
    """
    cfg = cfg or config.load()
    rows = evidence_hits(list(hits or []))
    terms = _topic_terms_for_verdict(question)
    if not terms:
        return rows
    try:
        floor = float(cfg.get("retrieval_min_bm25_strong", -9.0))
    except (TypeError, ValueError):
        floor = -9.0
    return [
        hit for hit in rows
        if _ungradable_hit(hit) or _strong_hit(hit, terms, floor)
    ]


def related_pyq(question: str, k: int = 12, limit: int = 3):
    """Return structured question-bank records related to ``question``.

    Practice questions are deliberately separate from the OCR/PDF ``chunks``
    corpus. Notes remain the teaching/evidence source; question cards always
    come from ``questions`` + ``questions_fts`` and therefore carry their real
    stem, options, answer and solution rather than an OCR page excerpt.
    The old relevance gate still applies, now over bank stems/solutions, so a
    single shared word does not become a practice card.
    """
    from . import pyq_bank

    query_terms = set(_query_terms(question))
    if not query_terms:
        return []
    rows = pyq_bank.search_questions(question, limit=max(k, limit, 12), db_path=db_path())
    if not rows:
        return []
    required_overlap = 2 if len(query_terms) >= 3 else 1
    lexical = []
    for row in rows:
        searchable = " ".join(str(row.get(key) or "") for key in (
            "stem_text", "solution_text", "subject", "chapter", "topic"))
        if len(query_terms & _lexical_terms(searchable)) >= required_overlap:
            lexical.append(row)
    if not lexical:
        return []
    lexical.sort(key=lambda row: row.get("score") if isinstance(row.get("score"), (int, float)) else 0)
    best = lexical[0].get("score")
    if isinstance(best, (int, float)) and best < 0:
        lexical = [row for row in lexical
                   if isinstance(row.get("score"), (int, float))
                   and row["score"] <= best * 0.35]
    return lexical[:max(1, limit)]

def build_context(hits, max_chars=None):
    """Build LLM context from genuine retrieval evidence only.

    Passages go in at FULL text (Suyash, 2026-12-09: no reading limits —
    the teacher's window is big; corpus chunks max out at 2,371 chars).
    ``max_chars=None`` means no total cap; an explicit value still caps
    for callers that ask for one.
    """
    parts = []
    used = 0
    for h in evidence_hits(hits):
        block = f"[{h['file']} | {h['topic']} | p.{h['page']}]\n{h['text']}"
        if max_chars is not None and used + len(block) > max_chars:
            break
        parts.append(block)
        used += len(block)
    return "\n\n---\n\n".join(parts)


def diagrams_for(hits, limit=None):
    """Find diagrams only for pages supported by genuine retrieval evidence.

    ``limit=None`` uses the configured ceiling (``diagram_limit``,
    default 300 — Suyash's reading ceiling; every diagram on the
    selected pages, up to the ceiling). An explicit caller limit is
    honoured but never exceeds the ceiling. The admitted set is
    further bounded by the active model's input budget in
    jeeguru.llm.limits.admit_evidence on the ask/walk paths.
    """
    ceiling = int(config.load().get("diagram_limit", 300))
    limit = ceiling if limit is None else max(0, min(int(limit), ceiling))
    con = connect()
    out = []
    for h in evidence_hits(hits):
        rows = con.execute(
            "SELECT path, page FROM diagrams WHERE file=? AND page=? LIMIT 3",
            (h["file"], h["page"] - 1)).fetchall()
        for r in rows:
            out.append({"file": h["file"], "page": r["page"] + 1,
                        "topic": h.get("topic") or "",
                        "path": r["path"],
                        "url": "/" + _rel(r["path"])})
        if len(out) >= limit:
            break
    con.close()
    return out[:limit]


def _rel(path):
    """Normalise a stored diagram path to one relative to data_dir.

    Indexes built before the fix store absolute paths; newer ones already
    store ``diagrams/...``.  Be idempotent so both work."""
    p = Path(path)
    if not p.is_absolute():
        return p.as_posix()
    data_dir = Path(config.load()["data_dir"]).resolve()
    try:
        return p.resolve().relative_to(data_dir).as_posix()
    except ValueError:
        # foreign absolute path: fall back to the part after .../data/
        parts = p.parts
        if "data" in parts:
            return "/".join(parts[parts.index("data") + 1:])
        return p.name


def page_text(file: str, page: int):
    con = connect()
    row = con.execute(
        "SELECT text, source FROM pages WHERE file=? AND page=?",
        (file, page - 1)).fetchone()
    diags = [dict(r) for r in con.execute(
        "SELECT path, page FROM diagrams WHERE file=? AND page=?",
        (file, page - 1))]
    con.close()
    if not row:
        return None
    return {"file": file, "page": page, "text": row["text"], "ocr_source": row["source"],
            "diagrams": [{"path": d["path"], "url": "/" + _rel(d["path"])} for d in diags]}


def topics(kind: str | None = None):
    con = connect()
    kind_clause = " WHERE kind = ?" if kind else ""
    params = (kind,) if kind else ()
    rows = [dict(r) for r in con.execute(
        f"SELECT file, chapter, topic, subject, kind, pages, text_pages, ocr_pages FROM files {kind_clause} "
        "ORDER BY CAST(chapter AS INT)", params)]
    con.close()
    return rows


def stats():
    con = connect()
    out = {
        "files": con.execute("SELECT COUNT(*) c FROM files").fetchone()["c"],
        "pages": con.execute("SELECT COUNT(*) c FROM pages").fetchone()["c"],
        "chunks": con.execute("SELECT COUNT(*) c FROM chunks").fetchone()["c"],
        "diagrams": con.execute("SELECT COUNT(*) c FROM diagrams").fetchone()["c"],
        "notes_dir": config.load()["notes_dir"],
        "by_kind": [dict(r) for r in con.execute(
            "SELECT kind, COUNT(*) c FROM files GROUP BY kind")],
    }
    con.close()
    return out
