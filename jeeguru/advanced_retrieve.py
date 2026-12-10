"""Advanced retrieval pipeline for jeeguru.

All techniques are dependency-free: they layer on top of the existing
BM25/FTS5 core (``jeeguru.retrieve``) and the LLM client (``jeeguru.llm``).
No torch, no embeddings, no vector DB — pure Python + BM25 + your LLM
endpoint.

Techniques implemented (researched from GitHub advanced-RAG repos)
------------------------------------------------------------------
1. **Query expansion (JEE domain)** — synonym/abbreviation table
   (IDEAS §5) plus LLM-generated paraphrases. Bridges the gap between
   how students ask ("cone of friction") and how the notes are OCR'd
   ("cone of static friction", "limiting friction angle").

2. **Multi-Query RAG (RAG-Fusion)** — the LLM rewrites the question into
   complementary phrasings; each is run through BM25; results are fused
   with Reciprocal Rank Fusion (RRF). Surfaces material a single
   phrasing misses.

3. **BM25-HyDE** — the LLM writes a hypothetical answer; that text is
   used as the BM25 query. Matches answer-shaped document language.

4. **Self-Corrective RAG (CRAG-lite)** — a relevance grader scores the
   top passages against the question; if all are weak, the pipeline
   retries with a broader / rephrased query (the follow-loop rethink step).

5. **Context distillation** — long retrieved passages are trimmed to the
   most relevant sentences before being sent to the LLM.

6. **Query routing** — detects PYQ-style questions and routes to
   ``kind='pyq'``; otherwise searches notes (falls back to pyq).

7. **Corrective retrieval loop** — ``AgentLoop`` checks evidence against
   the original question and retries weak or empty searches within a bounded
   budget. Deep mode combines multi-query recall and reranking in each round.

Usage::

    from jeeguru.advanced_retrieve import advanced_search, AgentLoop
    result = advanced_search("cone of static friction", k=8)
    # result: {"passages": [...], "diagrams": [...], "method": "rag_fusion",
    #          "query_variants": [...], "reranked": True, "loops": 1}

All functions return the same shapes as ``jeeguru.retrieve`` so they drop
in to the MCP server and webapp unchanged.
"""
from __future__ import annotations

import json
import re
import sqlite3
import time
from typing import Iterable

from . import config, retrieve, llm, contextual_retrieval
from . import rerank as reranker
from .rerank import convex_combination_fusion

RRF_K = 60  # RRF constant; higher = less influence from top rank
MAX_LOOPS = 3  # agentic follow-loop budget
CONVEX_ALPHA = 0.5  # convex combination: equal weight to BM25 + dense
MAX_FUSION_VARIANTS = 5  # searched sub-queries per fusion round (was up to 9)
ORIGINAL_QUERY_RESERVED_SLOTS = 2  # final slots kept for ungraded original-query hits

# Query-rewrite output is untrusted retrieval input.  These grammatical and
# request-framing words do not establish that a rewrite is still about the
# user's topic.  At least one remaining term must survive in every LLM-written
# search query before it is allowed to compete with the original query.
_TOPIC_STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "could",
    "define", "derive", "did", "do", "does", "explain", "find", "for",
    "from", "give", "how", "i", "if", "in", "is", "it", "me", "of",
    "on", "or", "please", "show", "solve", "tell", "that", "the", "their",
    "this", "to", "using", "was", "what", "when", "where", "which", "why",
    "will", "with", "would", "you", "your", "question", "answer",
}


def _topic_terms(text: str) -> frozenset[str]:
    """Return the retrieval core's normalized content terms."""
    return frozenset(retrieve._query_terms(text))


def _original_topic_terms(original: str) -> frozenset[str]:
    """Original terms plus terms from its curated domain expansions."""
    terms = set(_topic_terms(original))
    for variant in expand_query_domain(original)[1:]:
        terms.update(_topic_terms(variant))
    return frozenset(terms)


def _topic_admissible(original: str, candidate: str) -> bool:
    """Whether an LLM-written query retains an original/expansion topic term.

    The unchanged original is always admissible. Deterministic domain variants
    bypass this check at their call site; their terms are included here so an
    abbreviation such as SHM can admit "simple harmonic motion period".
    """
    if candidate.strip().casefold() == original.strip().casefold():
        return True
    original_terms = _original_topic_terms(original)
    return bool(original_terms and original_terms & _topic_terms(candidate))


def _passages_match_original(original: str, passages: list[dict]) -> bool:
    """Whether a top candidate passage still shares the original topic."""
    topic_terms = _original_topic_terms(original)
    return any(
        topic_terms & _topic_terms(f"{hit.get('text', '')} {hit.get('topic', '')}")
        for hit in passages[:3]
    )


# ---------------------------------------------------------------------------
# 1. JEE domain synonym / abbreviation expansion  (IDEAS §5)
# ---------------------------------------------------------------------------

SYNONYM_TABLE: dict[str, list[str]] = {
    "friction cone": [
        "static friction", "limiting friction", "angle of friction",
        "cone of static friction", "friction angle", "μN", "mu N",
    ],
    "static friction": [
        "friction cone", "limiting friction", "angle of friction",
        "limiting friction angle", "μN", "mu N",
    ],
    "limiting friction": ["static friction", "friction cone", "f_max", "fmax"],
    "aod": ["application of derivatives"],
    "application of derivatives": ["aod", "derivatives", "differentiation", "dy/dx"],
    "shm": ["simple harmonic motion"],
    "simple harmonic motion": ["shm", "harmonic motion", "oscillation", "simple harmonic"],
    "com": ["centre of mass", "center of mass", "centre-of-mass"],
    "centre of mass": ["com", "center of mass", "momentum", "centre"],
    "i": ["moment of inertia", "mo i"],
    "p&c": ["permutation and combination"],
    "lcd": ["least common divisor"],
    "auc": ["area under curve"],
    "de": ["differential equation"],
    "pyq": ["previous year question", "jee advanced", "jee main", "past paper"],
    "jee main": ["jee-main", "nta jee"],
    "jee advanced": ["jee-advanced", "iit jee"],
    "work energy": ["work power energy", "work-energy theorem"],
    "work power and energy": ["work energy", "power", "energy"],
    "rotational motion": ["rotation", "angular momentum", "moment of inertia"],
    "simple harmonic": ["simple harmonic motion", "shm", "oscillation"],
    "gravitation": ["gravity", "gravitational", "g"],
    "current electricity": ["current electric", "circuit", "ohm", "resistance"],
    "electromagnetic induction": ["emi", "induction", "faraday", "lenz"],
    "ray optics": ["optics", "refraction", "reflection", "lens", "mirror"],
    "wave optics": ["diffraction", "interference", "polarisation", "polarization"],
    "modern physics": ["photoelectric", "bohr", "radioactivity", "nuclear"],
    "semiconductor": ["diode", "transistor", "junction", "p-n"],
    "communication": ["modulation", "signal", "bandwidth"],
    "error analysis": ["least count", "zero error", "significant figures"],
    "vernier": ["vernier calipers", "vernier scale"],
    "screw gauge": ["micrometer", "screw gauge", "least count"],
    "elasticity": ["youngs modulus", "young modulus", "stress", "strain"],
    "surface tension": ["capillarity", "angle of contact", "excess pressure"],
    "viscosity": ["poiseuille", "stokes", "terminal velocity"],
    "fluid": ["fluid mechanics", "bernoulli", "continuity", "pressure"],
    "thermodynamics": ["heat", "entropy", "carnot", "first law", "second law"],
    "kinetic theory": ["gas laws", "rms speed", "maxwell"],
    "oscillation": ["shm", "damped", "forced", "resonance"],
    "waves": ["wave motion", "transverse", "longitudinal", "superposition"],
    "electrostatics": ["coulomb", "electric field", "gauss", "potential"],
    "capacitance": ["capacitor", "dielectric", "energy stored"],
    "current": ["current electricity", "drift", "mobility", "resistivity"],
    "magnetic field": ["biot savart", "ampere", "lorentz", "solenoid"],
    "magnetism": ["magnetic moment", "torque", "hysteresis"],
    "alternating current": ["ac", "rms", "impedance", "resonance"],
    "electromagnetic waves": ["em waves", "spectrum", "maxwell"],
    "dual nature": ["photoelectric", "de broglie", "compton", "matter wave"],
    "atomic physics": ["bohr", "spectrum", "hydrogen", "spectral"],
    "nuclear": ["radioactivity", "fission", "fusion", "half-life"],
    "semiconductors": ["diode", "transistor", "logic gate", "junction"],
    "communication systems": ["modulation", "bandwidth", "signal"],
}

NOISE_TERMS = {"jee", "notes", "physics", "maths", "question", "answer", "formula"}

# Words after which capital "I" is a pronoun, not moment of inertia.
_PRONOUN_I_CONTEXT = {
    "can", "could", "should", "would", "do", "does", "did", "if", "when",
    "where", "why", "how", "may", "might", "must", "will", "shall", "let",
    "help", "tell", "show", "explain", "give", "am", "was", "were",
}


def _synonym_key_matches(query: str, key: str) -> bool:
    """Match a synonym key as a whole word, with care for ambiguous abbreviations.

    Case-insensitive word-boundary matching is right for domain phrases, but
    "I" (moment of inertia) and "DE" (differential equation) collide with the
    pronoun and the name "de Broglie". Those need contextual/case-aware rules.
    """
    if key == "i":
        for m in re.finditer(r"(?<!\w)I(?!\w)", query):
            before = re.findall(r"[A-Za-z]+", query[:m.start()].lower())
            if not before or before[-1] not in _PRONOUN_I_CONTEXT:
                return True
        return False
    if key == "de":
        return re.search(r"(?<!\w)DE(?!\w)", query) is not None
    return re.search(r"(?<!\w)" + re.escape(key) + r"(?!\w)", query.lower()) is not None


def _synonym_terms(query: str) -> list[str]:
    extra: list[str] = []
    for key, syns in SYNONYM_TABLE.items():
        if _synonym_key_matches(query, key):
            for s in syns:
                if s not in NOISE_TERMS and s not in extra:
                    extra.append(s)
    return extra


def expand_query_domain(query: str) -> list[str]:
    """Return [original, +domain synonyms] as separate query strings."""
    variants = [query]
    extra = _synonym_terms(query)
    if extra:
        variants.append(query + " " + " ".join(extra))
    return variants


# ---------------------------------------------------------------------------
# 2. LLM-based query rewriting
# ---------------------------------------------------------------------------

MULTI_QUERY_PROMPT = """You are a query-rewriting assistant for a JEE (IIT-JEE) notes search index.
The index contains scanned IIT-JEE physics/maths notes (machine-OCR'd, formulas garbled)
and JEE Main/Advanced previous-year question papers.

Given the user's question, write {n} DIFFERENT search queries that would retrieve
relevant passages. Use different terminology, abbreviations, and phrasings that a
student or the notes might use. Include both broad and specific variants.

Rules:
- Output exactly {n} lines, one query per line.
- No numbering, no bullets, no preamble, no explanations.
- Each line must be a standalone search query (3–12 words).
- Prefer JEE terminology: "friction cone", "limiting friction", "angle of friction",
  "application of derivatives", "simple harmonic motion", "centre of mass",
  "work energy theorem", "conservation of momentum".

User question: {question}

Queries:"""


def _llm_chat(messages: list[dict], cfg: dict, temperature: float = 0.3) -> str:
    """Call the LLM and return concatenated text."""
    try:
        return "".join(llm.stream_chat(messages, cfg, temperature)).strip()
    except Exception:
        return ""


def generate_query_variants(query: str, cfg: dict, n: int = 3) -> list[str]:
    """Ask the LLM to produce {n} alternative search queries."""
    if not llm.configured(cfg):
        return []
    prompt = MULTI_QUERY_PROMPT.format(n=n, question=query)
    text = _llm_chat(
        [{"role": "user", "content": prompt}], cfg, temperature=0.3
    )
    variants = []
    for line in text.splitlines():
        line = line.strip()
        line = re.sub(r"^\d+[\.\)]\s*", "", line)
        line = line.strip("-• ").strip()
        if (3 <= len(line) <= 80 and line.lower() != query.lower()
                and _topic_admissible(query, line)):
            variants.append(line)
    seen = {query.lower()}
    uniq = []
    for v in variants:
        if v.lower() not in seen:
            seen.add(v.lower())
            uniq.append(v)
    return uniq[:n]


# ---------------------------------------------------------------------------
# 2b. Step-Back Prompting (research: RAG_Techniques §6, StackOps AI)
# ---------------------------------------------------------------------------

STEP_BACK_PROMPT = """You are a query-rewriting assistant for a JEE (IIT-JEE) notes search index.

Given the user's question, write a MORE ABSTRACT, GENERAL version of it that
captures the underlying concept. This "step-back" query helps retrieve
foundational passages when the original question is too specific for any
single chunk to contain the answer.

Rules:
- Output ONLY the step-back query, no preamble, no explanation.
- Keep it 4–12 words.
- Generalize: "What is the minimum force to push a block up a plane?" →
  "forces on an inclined plane"
- Preserve the core subject; drop specific numbers / scenario details.

User question: {question}

Step-back query:"""


def step_back_query(query: str, cfg: dict) -> str:
    """Generate a more abstract, general version of the query."""
    if not llm.configured(cfg):
        return query
    prompt = STEP_BACK_PROMPT.format(question=query)
    text = _llm_chat(
        [{"role": "user", "content": prompt}], cfg, temperature=0.2
    )
    text = text.strip()
    text = re.sub(r"^(step-back query|query):\s*", "", text, flags=re.I).strip()
    # A step-back that shares no topic term with the question is a topic
    # change, not an abstraction: fall back to the original query.
    if not text or not _topic_admissible(query, text):
        return query
    return text


# ---------------------------------------------------------------------------
# 2c. Query Decomposition (research: RAG_Techniques §6)
# ---------------------------------------------------------------------------

DECOMPOSE_PROMPT = """You are a query decomposition assistant for a JEE (IIT-JEE)
notes search index.

Given a complex question, break it into {n} simpler SUB-QUESTIONS that each
target one specific aspect. Each sub-question should be independently
answerable from a single passage.

Rules:
- Output exactly {n} lines, one sub-question per line.
- No numbering, no bullets, no preamble.
- Each sub-question must be self-contained (3–15 words).
- If the question is already simple, output it unchanged on one line.

User question: {question}

Sub-questions:"""


def decompose_query(query: str, cfg: dict, n: int = 3) -> list[str]:
    """Break a complex question into simpler sub-questions."""
    if not llm.configured(cfg):
        return []
    prompt = DECOMPOSE_PROMPT.format(n=n, question=query)
    text = _llm_chat(
        [{"role": "user", "content": prompt}], cfg, temperature=0.2
    )
    subs = []
    for line in text.splitlines():
        line = line.strip()
        line = re.sub(r"^\d+[\.\)]\s*", "", line)
        line = line.strip("-• ").strip()
        if 3 <= len(line) <= 80 and _topic_admissible(query, line):
            subs.append(line)
    return subs[:n]


# ---------------------------------------------------------------------------
# 3. Reciprocal Rank Fusion
# ---------------------------------------------------------------------------

def reciprocal_rank_fusion(
    lists: list[list[dict]], k: int = RRF_K, top_n: int = 8
) -> list[dict]:
    """Fuse multiple ranked result lists using RRF."""
    scores: dict[tuple[str, int], float] = {}
    best: dict[tuple[str, int], dict] = {}
    for lst in lists:
        seen = set()
        for rank, hit in enumerate(lst):
            key = (hit["file"], hit["page"])
            if key in seen:
                continue
            seen.add(key)
            scores[key] = scores.get(key, 0.0) + 1.0 / (k + rank + 1)
            if key not in best:
                best[key] = dict(hit)
    fused = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
    out = []
    for key, score in fused[:top_n]:
        hit = best[key]
        hit = dict(hit)
        hit["rrf_score"] = round(score, 4)
        hit.setdefault("bm25_score", hit.pop("score", None))
        hit["score"] = score
        out.append(hit)
    return out


# ---------------------------------------------------------------------------
# 4. BM25-HyDE
# ---------------------------------------------------------------------------

HYDE_PROMPT = """Write a concise hypothetical answer (2–4 sentences) to the following
JEE physics/maths question, as if it appeared in Ambarish Sir's notes. Use the
terminology and notation the notes would use (e.g. "limiting friction", "μN",
"angle of friction", "application of derivatives", "dy/dx"). Do NOT say you are
an AI; just write the answer content.

Question: {question}

Hypothetical answer:"""


def hyde_query(query: str, cfg: dict) -> str:
    """Generate a hypothetical answer to use as a BM25 query."""
    if not llm.configured(cfg):
        return query
    text = _llm_chat(
        [{"role": "user", "content": HYDE_PROMPT.format(question=query)}],
        cfg,
        temperature=0.2,
    )
    text = text.strip()
    text = re.sub(r"^(hypothetical answer|answer):\s*", "", text, flags=re.I)
    return text or query


# ---------------------------------------------------------------------------
# 5. Self-Corrective RAG (CRAG-lite) relevance grader
# ---------------------------------------------------------------------------

GRADER_PROMPT = """You are a relevance grader for a JEE notes search system.

Question: {question}

Retrieved passage (from the student's scanned notes):
{passage}

Rate relevance on a scale of 0–5:
- 5: The passage directly answers or strongly supports the question.
- 3: The passage is on the same topic and partially useful.
- 0: The passage is irrelevant, garbled beyond use, or off-topic.

Output ONLY a single integer 0–5, nothing else."""


def grade_relevance(question: str, passage: str, cfg: dict) -> int:
    """Return 0-5 relevance grade for one passage."""
    if not llm.configured(cfg):
        return 3
    text = _llm_chat(
        [{"role": "user", "content": GRADER_PROMPT.format(
            question=question, passage=passage[:1200]
        )}],
        cfg,
        temperature=0,
    )
    m = re.search(r"([0-5])", text)
    return int(m.group(1)) if m else 3


BATCH_GRADER_PROMPT = """You are a relevance grader for a JEE notes search system.

Question: {question}

Retrieved passages (from the student's scanned notes):
{documents}

Rate EACH passage's relevance on a scale of 0-5:
- 5: The passage directly answers or strongly supports the question.
- 3: The passage is on the same topic and partially useful.
- 0: The passage is irrelevant, garbled beyond use, or off-topic.

Respond with exactly one line per passage, in order, like:
1: 5
2: 0

Ratings:"""


def grade_relevance_batch(question: str, passages: list[str],
                            cfg: dict) -> list[int]:
    """Grade many passages in ONE LLM call (same 0-5 scale as grade_relevance).

    The per-passage loops this replaces cost one lane call per passage,
    sequentially — up to 8 calls in HyDE and 2k in fusion fill, which is
    what made /api/search take ~20 s in production. A passage whose line
    is missing or unparseable gets 3, the same default grade_relevance
    returns for a malformed reply, so keep/drop decisions are unchanged
    in kind, only made in a single round trip.
    """
    if not passages:
        return []
    if not llm.configured(cfg):
        return [3] * len(passages)
    documents = "\n\n".join(
        f"[{i + 1}] {p[:1200]}" for i, p in enumerate(passages))
    text = _llm_chat(
        [{"role": "user", "content": BATCH_GRADER_PROMPT.format(
            question=question, documents=documents)}],
        cfg,
        temperature=0,
    )
    grades = [3] * len(passages)
    for line in (text or "").splitlines():
        m = re.match(r"\s*(\d+)\s*[:.)-]\s*([0-5])\b", line)
        if m and 1 <= int(m.group(1)) <= len(passages):
            grades[int(m.group(1)) - 1] = int(m.group(2))
    return grades


# ---------------------------------------------------------------------------
# 5b. Enhanced CRAG: 3-class relevance grading (RELEVANT / AMBIGUOUS / IRRELEVANT)
# ---------------------------------------------------------------------------

CRAG_BATCH_PROMPT = """You are a relevance evaluator for a JEE notes search system.

Question: {question}

Retrieved documents:
{documents}

Classify EACH document's relevance to answering the question, using exactly one of:
- RELEVANT: The document contains information that directly helps answer the question.
- AMBIGUOUS: The document is partially relevant or tangentially related but may not fully answer.
- IRRELEVANT: The document does not contain useful information for answering the question.

Respond with exactly one line per document, in order, like:
1: RELEVANT
2: IRRELEVANT

Classifications:"""


CRAG_REWRITE_PROMPT = """The following question was used to search a notes corpus, but the retrieved results were not sufficiently relevant.

Original question: {question}

Rewrite this question to be more specific and likely to retrieve the correct notes. Focus on including specific terms, chapter names, or concepts that would appear in the target material.

Rewritten question:"""


_LABEL_RE = re.compile(r"\b(RELEVANT|AMBIGUOUS|IRRELEVANT)\b")


def _parse_batch_labels(text: str, n: int) -> list[str]:
    """Per-passage labels from one batched grader reply.

    Accepts numbered lines ("1: RELEVANT") or bare label lines in passage
    order; anything unparseable stays UNASSESSED, matching the old
    per-call grader's treatment of a malformed reply.
    """
    by_index: dict[int, str] = {}
    bare: list[str] = []
    for line in (text or "").splitlines():
        m = _LABEL_RE.search(line.upper())
        if not m:
            continue
        idx = re.match(r"\s*(\d+)\s*[:.)-]", line)
        if idx and 1 <= int(idx.group(1)) <= n:
            by_index.setdefault(int(idx.group(1)), m.group(1))
        else:
            bare.append(m.group(1))
    if len(by_index) == n:
        return [by_index[i] for i in range(1, n + 1)]
    if len(bare) == n:
        return bare
    if n == 1:
        found = _LABEL_RE.findall((text or "").upper())
        return [found[0]] if found else ["UNASSESSED"]
    return [by_index.get(i, "UNASSESSED") for i in range(1, n + 1)]


def crag_grade_passages(question: str, passages: list[dict], cfg: dict) -> dict:
    """CRAG-style 3-class grading of retrieved passages.

    All passages are graded in ONE evaluator call (numbered documents,
    one label line each). Grading used to spend one sequential LLM call
    per passage, which made it the slowest in-code stage of the ask path
    (measured 15-26 s of a 41-64 s time-to-first-token on 2026-12-08);
    the verdict aggregation below is unchanged.

    Returns {"label": "RELEVANT"/"AMBIGUOUS"/"IRRELEVANT",
             "grades": [...], "should_rewrite": bool}
    """
    if not passages:
        return {"label": "EMPTY", "grades": [], "should_rewrite": True}
    if not llm.configured(cfg):
        return {"label": "UNASSESSED", "grades": [], "should_rewrite": False}

    graded = passages[:5]
    documents = "\n\n".join(
        f"Document {i}:\n{h.get('text', '')[:1200]}"
        for i, h in enumerate(graded, 1))
    text = _llm_chat(
        [{"role": "user", "content": CRAG_BATCH_PROMPT.format(
            question=question, documents=documents)}],
        cfg, temperature=0)
    labels = _parse_batch_labels(text, len(graded))
    grades = [{"file": h.get("file"), "page": h.get("page"), "label": label}
              for h, label in zip(graded, labels)]

    relevant = sum(1 for g in grades if g["label"] == "RELEVANT")
    ambiguous = sum(1 for g in grades if g["label"] == "AMBIGUOUS")
    irrelevant = sum(1 for g in grades if g["label"] == "IRRELEVANT")

    if relevant > 0:
        label = "RELEVANT"
        should_rewrite = False
    elif ambiguous > 0:
        label = "AMBIGUOUS"
        should_rewrite = True
    elif irrelevant == len(grades):
        label = "IRRELEVANT"
        should_rewrite = True
    else:
        label = "UNASSESSED"
        should_rewrite = False

    return {"label": label, "grades": grades, "should_rewrite": should_rewrite,
            "counts": {"relevant": relevant, "ambiguous": ambiguous, "irrelevant": irrelevant}}


def crag_rewrite_query(question: str, cfg: dict) -> str:
    """Rewrite a question when CRAG marks retrieval as AMBIGUOUS/IRRELEVANT."""
    if not llm.configured(cfg):
        return question
    text = _llm_chat(
        [{"role": "user", "content": CRAG_REWRITE_PROMPT.format(question=question)}],
        cfg, temperature=0.5)
    text = text.strip()
    text = re.sub(r"^(rewritten question|question):\s*", "", text, flags=re.I).strip()
    # An off-topic rewrite would steer the next corrective round to unrelated
    # notes; keep the original question instead (AgentLoop then switches
    # strategy rather than query).
    if not text or not _topic_admissible(question, text):
        return question
    return text


# ---------------------------------------------------------------------------
# 6. Query routing (notes vs pyq)
# ---------------------------------------------------------------------------

PYQ_HINTS = [
    "shift", "paper", "previous year", "pyq", "january", "april",
    "session",
]


def _looks_like_pyq(query: str) -> bool:
    """True when the ask wants exam-paper/PYQ scope, not just exam style.

    A bare exam name ("JEE Advanced style problem") is a topic ask and must
    still search notes. Paper intent needs an explicit paper/PYQ/session/shift
    cue or a year-like token alongside the exam name.
    """
    low = query.lower()
    if any(h in low for h in PYQ_HINTS):
        return True
    mentions_exam = "jee main" in low or "jee advanced" in low
    return mentions_exam and any(str(y) in low for y in range(2000, 2031))


# ---------------------------------------------------------------------------
# 7. Context distillation
# ---------------------------------------------------------------------------

SENT_SPLIT = re.compile(r"(?<=[.!?])\s+")


def distill_passage(text: str, query: str, max_chars: int = 700) -> str:
    """Keep the most query-relevant sentences of a passage."""
    if len(text) <= max_chars:
        return text
    query_terms = {t.lower() for t in re.findall(r"[A-Za-z]{4,}", query)
                   if t.lower() not in {"what", "how", "why", "when", "where",
                                        "does", "do", "the", "and", "for",
                                        "with", "from", "that", "this", "have"}}
    sentences = [s.strip() for s in SENT_SPLIT.split(text) if s.strip()]
    if not sentences:
        return text[:max_chars]
    scored = []
    for i, s in enumerate(sentences):
        st = {t.lower() for t in re.findall(r"[A-Za-z]{4,}", s)}
        scored.append((len(query_terms & st), i, s))
    scored.sort(key=lambda x: x[0], reverse=True)
    kept = []
    used = 0
    for overlap, i, s in scored:
        if used + len(s) + 1 > max_chars:
            if not kept:
                kept.append((i, s[:max_chars]))
                break
            continue
        kept.append((i, s))
        used += len(s) + 1
    # Preserve derivation order, not relevance-score order.
    return " ".join(s for _, s in sorted(kept))


# ---------------------------------------------------------------------------
# 8. Agentic follow-loop
# ---------------------------------------------------------------------------

class AgentLoop:
    """Bounded corrective retrieval, not answer generation.

    Retrieve candidates, check relevance to the original question, and rewrite
    weak/empty searches. Return the best evidence set and a trace of all rounds.
    Failed graders are reported as unassessed, never as verified evidence.
    """

    def __init__(self, cfg: dict, max_loops: int = MAX_LOOPS,
                 crag_enabled: bool = True,
                 rerank: bool = False,
                 fusion: str = "rrf",
                 contextual: bool = False):
        self.cfg = cfg
        self.max_loops = max_loops
        self.loop_count = 0
        self.trace: list[dict] = []
        self.crag_enabled = crag_enabled
        self.rerank = rerank
        self.fusion = fusion
        self.contextual = contextual

    def run(self, query: str, k: int = 8, kind: str | None = None,
            mode: str = "auto", on_progress=None) -> dict:
        """Retrieve, check against the ORIGINAL question, and retry within budget."""
        best = None
        best_grade = -1
        self.loop_count = 0
        self.trace = []
        original_query = query
        current_kind, current_mode = kind, mode
        explored = []

        for _ in range(max(1, self.max_loops)):
            self.loop_count += 1
            loop_start = time.monotonic()
            result = advanced_search(
                query, k=k, kind=current_kind, mode=current_mode,
                cfg=self.cfg, use_loop=False,
                rerank=self.rerank, fusion=self.fusion,
                contextual=self.contextual, on_progress=on_progress)
            explored.extend(v for v in result.get("query_variants", []) if v not in explored)
            if on_progress and self.crag_enabled:
                on_progress("checking", f"Checking evidence · round {self.loop_count}")
            if self.crag_enabled:
                crag_info = crag_grade_passages(original_query, result["passages"], self.cfg)
                grade = {"RELEVANT": 5, "AMBIGUOUS": 3, "UNASSESSED": 1}.get(crag_info["label"], 0)
            else:
                grade = 1
                crag_info = {"label": "UNASSESSED" if result["passages"] else "EMPTY", "grades": []}
            result["evidence"] = crag_info
            self.trace.append({
                "loop": self.loop_count, "query": query,
                "method": result["method"], "kind": current_kind,
                "mode": current_mode, "grade": grade, "crag": crag_info,
                "elapsed": round(time.monotonic() - loop_start, 2),
                "n_passages": len(result["passages"]),
            })
            # Never discard useful original-query evidence for a speculative
            # rewrite. Empty best can still be rescued; otherwise a later round
            # needs a two-step grade jump and lexical contact with the original.
            if best is None:
                best_grade, best = grade, result
            elif result["passages"]:
                if not best["passages"]:
                    best_grade, best = grade, result
                elif (grade >= best_grade + 2 and
                      _passages_match_original(original_query, result["passages"])):
                    best_grade, best = grade, result
            if grade >= 4 or crag_info["label"] == "UNASSESSED" or not self.crag_enabled:
                break
            if self.loop_count >= self.max_loops:
                break
            if on_progress:
                on_progress("retrying", "Evidence is limited · refining the search")
            rewritten = crag_rewrite_query(original_query, self.cfg)
            if rewritten != query:
                query = rewritten
                current_mode = "deep" if mode == "deep" else "direct"
            else:
                current_kind, current_mode = self._choose_next_strategy(
                    query, result, current_kind, current_mode)

        best["loops"] = self.loop_count
        best["trace"] = self.trace
        best["query_variants"] = explored
        best["crag_enabled"] = self.crag_enabled
        return best

    def _choose_next_strategy(
        self, query: str, result: dict,
        current_kind: str | None, current_mode: str
    ) -> tuple[str | None, str]:
        """Creativity step: pick a different strategy for the next loop."""
        # Switch strategy based on what failed.
        if current_mode == "direct":
            # Try HyDE next (answer-shaped matching).
            return current_kind, "hyde"
        if current_mode == "hyde":
            # Try RAG-Fusion next (multi-query + RRF).
            return current_kind, "rag_fusion"
        # Respect an explicitly selected corpus, including on retries.
        return current_kind, "direct"


# ---------------------------------------------------------------------------
# 9. Main advanced search entry point (with optional follow-loop)
# ---------------------------------------------------------------------------

def advanced_search(
    query: str,
    k: int = 8,
    kind: str | None = None,
    mode: str = "auto",
    cfg: dict | None = None,
    use_loop: bool = True,
    rerank: bool | None = None,
    fusion: str | None = None,
    contextual: bool | None = None,
    on_progress=None,
) -> dict:
    """Advanced retrieval: query expansion + multi-query RAG + RRF (+ HyDE + CRAG).

    Research-backed improvements (arxiv:2604.01733):
      - Cross-encoder reranking (two-stage: BM25 recall pool → LLM rerank)
        is the single most impactful component (+17pp MRR@3).
      - Convex Combination fusion as alternative to RRF.
      - Contextual retrieval: LLM context prepended to chunks at query time.
      - Enhanced CRAG with 3-class relevance grading (RELEVANT/AMBIGUOUS/IRRELEVANT).

    Parameters
    ----------
    query : str
        User's question.
    k : int
        Final number of passages to return.
    kind : str | None
        Force ``"notes"`` or ``"pyq"``; None = auto-route.
    mode : str
        - ``"auto"``: choose technique by query characteristics.
        - ``"rag_fusion"``: always multi-query + RRF.
        - ``"hyde"``: always BM25-HyDE.
        - ``"direct"``: plain BM25 with domain expansion only.
        - ``"rerank"``: two-stage BM25 recall → LLM cross-encoder rerank.
        - ``"deep"``: multi-query RRF recall → bounded rerank → up to two
          corrective rounds (if ``use_loop`` and CRAG are enabled).
    cfg : dict | None
        Runtime config.
    use_loop : bool
        If True, wrap in the agentic follow-loop (rethink/creativity/patch).
    rerank : bool | None
        Override config ``rerank_enabled``. Force two-stage reranking on/off.
    fusion : str | None
        Override config ``fusion_method``: "rrf" or "convex_combination".
    contextual : bool | None
        Override config ``contextual_retrieval``. Use context-augmented search.
    on_progress : callable | None
        Optional callback ``(stage, message)`` for retrieval diagnostics.

    Returns
    -------
    dict with keys: ``passages``, ``diagrams``, ``method``, ``query_variants``,
    ``reranked``, ``loops``, ``trace``.
    """
    cfg = dict(config.load() if cfg is None else cfg)

    # Resolve overrides against config defaults
    do_rerank = cfg.get("rerank_enabled", False) if rerank is None else rerank
    do_fusion = cfg.get("fusion_method", "rrf") if fusion is None else fusion
    do_contextual = cfg.get("contextual_retrieval", False) if contextual is None else contextual
    do_crag = cfg.get("crag_enabled", True)

    # Enter the loop BEFORE doing any work: each round retrieves exactly once.
    if use_loop and llm.configured(cfg):
        loop = AgentLoop(cfg, max_loops=2 if mode == "deep" else MAX_LOOPS,
                         crag_enabled=do_crag, rerank=do_rerank,
                         fusion=do_fusion, contextual=do_contextual)
        return loop.run(query, k=k, kind=kind, mode=mode, on_progress=on_progress)

    if on_progress:
        on_progress("searching", "Expanding queries and searching the index" if mode == "deep"
                    else "Searching the local index")
    # --- Step 1: domain expansion (always, cheap) ---
    domain_variants = expand_query_domain(query)

    # --- Step 2: route kind if not forced ---
    auto_routed_pyq = False
    if kind is None:
        if _looks_like_pyq(query):
            kind = "pyq"
            auto_routed_pyq = True

    # --- Step 3: choose technique ---
    def run_selected(selected_kind: str | None) -> dict:
        if mode == "deep":
            # Fuse complementary searches BEFORE reranking, rather than replacing
            # multi-query recall with a single BM25 query. Bound expensive LLM work.
            pool_size = min(max(k * 2, 12), 24)
            selected = _rag_fusion_search(query, pool_size, selected_kind, cfg, domain_variants,
                                          fusion="rrf", grade=False)
            if on_progress:
                on_progress("reranking", f"Ranking {len(selected['passages'])} candidate passages")
            selected["recall_pool"] = len(selected["passages"])
            selected["passages"] = reranker.rerank_passages(
                query, selected["passages"], cfg, top_n=k, on_progress=on_progress)
            selected["diagrams"] = retrieve.diagrams_for(selected["passages"], limit=k)
            selected["method"] = "deep_fusion_rerank"
            selected["reranked"] = bool(selected["passages"])
            return selected
        if mode == "rerank" or do_rerank:
            # Two-stage: BM25 recall pool → LLM cross-encoder rerank
            try:
                selected = reranker.two_stage_retrieve(
                    query, k=k, kind=selected_kind, cfg=cfg,
                    recall_pool=cfg.get("rerank_recall_pool", 50))
            except Exception:
                # Rerank must never kill retrieval — fall back to domain BM25.
                selected = _direct_search(query, k, selected_kind, cfg)
                selected["method"] += "_rerank_degraded"
            selected["query_variants"] = domain_variants
            return selected
        if mode == "direct":
            return _direct_search(query, k, selected_kind, cfg)
        if mode == "hyde":
            return _hyde_search(query, k, selected_kind, cfg)
        if mode == "rag_fusion":
            return _rag_fusion_search(query, k, selected_kind, cfg, domain_variants, fusion=do_fusion)
        # auto
        if len(query.split()) <= 4 or any(
            t in query.lower() for t in
            ["formula", "derive", "what is", "define"]
        ):
            return _hyde_search(query, k, selected_kind, cfg)
        return _rag_fusion_search(query, k, selected_kind, cfg, domain_variants, fusion=do_fusion)

    result = run_selected(kind)
    if auto_routed_pyq and not result.get("passages"):
        # An inferred paper/PYQ scope is a hint, not a hard failure mode. On
        # purged indexes the pyq chunks may be absent; fall back to unscoped
        # notes search rather than telling the student the topic is uncovered.
        kind = None
        result = run_selected(None)
        result["kind_fallback"] = "pyq_empty_to_unscoped"

    # --- Step 3b: contextual retrieval augmentation (prepend context to chunks) ---
    if do_contextual:
        try:
            ctx_hits = contextual_retrieval.search_with_context(
                query, k=k, kind=kind, cfg=cfg)
        except Exception:
            ctx_hits = []  # degrade: contextual is an augmentation, never fatal
        if ctx_hits:
            # Merge: contextual hits take priority, fill remaining with BM25
            seen = {(h["file"], h["page"]) for h in ctx_hits}
            for h in result["passages"]:
                if (h["file"], h["page"]) not in seen:
                    ctx_hits.append(h)
                    seen.add((h["file"], h["page"]))
            result["passages"] = ctx_hits[:k]
            result["diagrams"] = retrieve.diagrams_for(result["passages"], limit=k)
            result["method"] += "_contextual"
            result["contextual"] = True

    result.setdefault("evidence", {"label": "UNASSESSED" if result["passages"] else "EMPTY",
                                   "grades": []})
    result.setdefault("loops", 1)
    result.setdefault("trace", [])
    result["crag"] = do_crag
    return result


# ---------------------------------------------------------------------------
# Internal per-technique search implementations
# ---------------------------------------------------------------------------

def _search_variant(q: str, k: int, kind: str | None, cfg: dict) -> list[dict]:
    return retrieve.search(q, k=k, kind=kind)


def _direct_search(query: str, k: int, kind: str | None, cfg: dict) -> dict:
    variants = expand_query_domain(query)
    anchors = _phrase_anchor_hits(query, k, kind, cfg)
    all_hits: list[dict] = []
    seen = {_hit_key(h) for h in anchors}
    for v in variants:
        for h in _search_variant(v, k, kind, cfg):
            key = (h["file"], h["page"])
            if key not in seen:
                seen.add(key)
                all_hits.append(h)
    # Semantic-only rows carry score=None; sort them after bm25-scored rows
    # (lower bm25 first), deterministically by file/page within each group.
    all_hits.sort(key=_score_sort_key)
    hits = (anchors + all_hits)[:k]
    diags = retrieve.diagrams_for(hits, limit=k)
    return {
        "passages": hits,
        "diagrams": diags,
        "method": "direct_bm25_domain",
        "query_variants": variants,
        "reranked": False,
    }


def _hyde_search(query: str, k: int, kind: str | None, cfg: dict) -> dict:
    hypothetical = hyde_query(query, cfg)
    anchors = _phrase_anchor_hits(query, k, kind, cfg)
    hits = list(anchors)
    seen = {_hit_key(h) for h in hits}
    for h in _search_variant(query, k, kind, cfg):
        key = _hit_key(h)
        if key not in seen:
            seen.add(key)
            hits.append(h)
    if hypothetical != query:
        h2 = _search_variant(hypothetical, k, kind, cfg)
        for h in h2:
            key = _hit_key(h)
            if key not in seen:
                seen.add(key)
                hits.append(h)
    hits = hits[:k]
    if llm.configured(cfg) and len(hits) > 2:
        grades = grade_relevance_batch(
            query, [h.get("text", "") for h in hits], cfg)
        graded = []
        for h, grade in zip(hits, grades):
            if grade >= 2 or len(graded) < 2:
                graded.append(h)
        hits = graded[:k]
    diags = retrieve.diagrams_for(hits, limit=k)
    return {
        "passages": hits,
        "diagrams": diags,
        "method": "hyde_bm25",
        "query_variants": [query, hypothetical],
        "reranked": llm.configured(cfg),
    }


def _variant_tokens(text: str) -> frozenset:
    return frozenset(re.sub(r"[^\w\s]", " ", text.lower()).split())


def _hit_key(hit: dict) -> tuple:
    return (hit["file"], hit["page"])


def _score_sort_key(hit: dict) -> tuple:
    """Deterministic, None-safe ascending sort key for BM25 scores."""
    score = hit.get("score")
    missing = score is None
    return (missing, score if not missing else 0.0,
            str(hit.get("file", "")), hit.get("page", 0))


def _phrase_anchor_hits(query: str, k: int, kind: str | None, cfg: dict) -> list[dict]:
    """Find compact adjacent-term topic phrases for long asks.

    A long student ask often contains generic words (time, period, derivation)
    that force an OR fallback and bury the actual section. Adjacent content
    phrases such as "conical pendulum" are searched separately and admitted
    only when the phrase terms occur close together or in the metadata, so a
    short ask (< 4 content terms, already strict-AND covered) is never touched.
    """
    terms = retrieve._query_terms(query)
    if len(terms) < 4:
        return []
    # Collect admissible candidates per adjacent pair first, then let the
    # most discriminating pair spend the budget first. A generic early pair
    # ("time period") admits many compact hits and used to exhaust the shared
    # budget before a later, specific pair ("conical pendulum") was reached.
    # BM25 magnitude is the structural proxy for specificity: rare phrase
    # terms score far stronger (more negative) than common ones, so pairs are
    # ordered by their best admitted bm25, query order breaking ties.
    per_pair: list[tuple[float, int, list[dict]]] = []
    for idx, (a, b) in enumerate(zip(terms, terms[1:])):
        admitted: list[dict] = []
        for h in _search_variant(f"{a} {b}", max(k, 8), kind, cfg):
            meta_terms = retrieve._lexical_terms(
                f"{h.get('file', '')} {h.get('topic', '')}")
            span = retrieve._min_term_span(h.get("text", ""), {a, b})
            if ({a, b} <= meta_terms) or (span is not None and span <= 4):
                admitted.append(dict(h))
        if admitted:
            scores = [h["score"] for h in admitted
                      if isinstance(h.get("score"), (int, float))]
            best = min(scores) if scores else 0.0  # semantic-only pairs last
            per_pair.append((best, idx, admitted))
    per_pair.sort(key=lambda item: (item[0], item[1]))

    anchors: list[dict] = []
    seen: set[tuple] = set()
    budget = min(4, k)
    for _best, _idx, admitted in per_pair:
        for h in admitted:
            key = _hit_key(h)
            if key in seen:
                continue
            seen.add(key)
            anchors.append(h)
            if len(anchors) >= budget:
                return anchors
    return anchors


def dedupe_variants(variants: list[str], cap: int = MAX_FUSION_VARIANTS) -> list[str]:
    """Drop near-identical sub-queries and cap the searched set.

    Fusion used to search every generated variant: domain expansion, LLM
    paraphrases, step-back and decomposition stacked up to ~9 BM25
    searches per round (7 observed live), several of them token-identical
    or one word apart. A variant is dropped when its token set overlaps a
    kept variant with Jaccard >= 0.85; survivors are capped, order (and
    therefore the original query, first) preserved.
    """
    kept: list[str] = []
    kept_tokens: list[frozenset] = []
    for v in variants:
        toks = _variant_tokens(v)
        if not toks:
            continue
        if any(len(toks & kt) / len(toks | kt) >= 0.85 for kt in kept_tokens):
            continue
        kept.append(v)
        kept_tokens.append(toks)
        if len(kept) >= cap:
            break
    return kept


def _rag_fusion_search(query: str, k: int, kind: str | None, cfg: dict,
                       domain_variants: list[str], fusion: str = "rrf",
                       grade: bool = True) -> dict:
    """Multi-query RAG + RRF fusion.

    Query variants come from:
      1. domain synonym expansion (cheap, always)
      2. LLM paraphrases (multi-query)
      3. step-back abstraction (for multi-hop / too-specific questions)
      4. query decomposition (for complex multi-part questions)

    Fusion method:
      - ``rrf``: Reciprocal Rank Fusion (default, research-proven)
      - ``convex_combination``: weighted score combination (α=0.5, can outperform RRF)
    """
    variants = list(domain_variants)
    llm_variants = generate_query_variants(query, cfg, n=3)
    variants.extend(v for v in llm_variants if v not in variants)

    # Step-back: only for longer / multi-hop questions
    if len(query.split()) >= 6:
        sb = step_back_query(query, cfg)
        if sb and sb.lower() != query.lower() and sb not in variants:
            variants.append(sb)

    # Decomposition: only for complex questions with multiple parts
    if len(query.split()) >= 8 or " and " in query.lower() or " or " in query.lower():
        subs = decompose_query(query, cfg, n=3)
        for s in subs:
            if s.lower() != query.lower() and s not in variants:
                variants.append(s)

    # Cost cap: search only the deduplicated survivors (<= MAX_FUSION_VARIANTS).
    variants = dedupe_variants(variants)

    per_query: list[list[dict]] = []
    for v in variants:
        per_query.append(_search_variant(v, max(k * 2, 12), kind, cfg))

    # The original query is variants[0]; its own top hits keep guaranteed
    # slots (at least half of k, minimum ORIGINAL_QUERY_RESERVED_SLOTS) in
    # its own ranked order, so LLM variants can only fill the remainder.
    reserve_n = max(ORIGINAL_QUERY_RESERVED_SLOTS, (k + 1) // 2)
    original_hits = per_query[0] if per_query else []
    reserved: list[dict] = []
    reserved_keys: set = set()
    for h in _phrase_anchor_hits(query, reserve_n, kind, cfg):
        key = _hit_key(h)
        if key not in reserved_keys:
            reserved_keys.add(key)
            reserved.append(dict(h))
    for h in original_hits:
        if len(reserved) >= reserve_n:
            break
        key = _hit_key(h)
        if key not in reserved_keys:
            reserved_keys.add(key)
            reserved.append(dict(h))

    if fusion == "convex_combination":
        # Convex Combination: need BM25 + dense, but we only have BM25.
        # Use domain-expanded variants as the "dense" proxy (different phrasings).
        bm25_hits = per_query[0] if per_query else []
        proxy_hits = per_query[1] if len(per_query) > 1 else []
        fused = convex_combination_fusion(bm25_hits, proxy_hits,
                                          alpha=CONVEX_ALPHA, top_n=k * 2)
    else:
        fused = reciprocal_rank_fusion(per_query, k=RRF_K, top_n=k * 2)

    # Reserved original-query rows are placed first and never offered to the
    # optional LLM grader. Grade only the variant-fusion candidates that may
    # fill the remaining slots, excluding duplicates of reserved pages.
    fillers = [h for h in fused if _hit_key(h) not in reserved_keys]
    remaining = max(0, k - len(reserved))
    if grade and llm.configured(cfg):
        grades = grade_relevance_batch(
            query, [h.get("text", "") for h in fillers], cfg)
        kept = []
        for h, relevance in zip(fillers, grades):
            if relevance >= 3 or len(kept) < min(3, remaining):
                kept.append(h)
            if len(kept) >= remaining:
                break
        fillers = kept
    fused = (reserved + fillers[:remaining])[:k]

    # Keep original OCR for source inspection; distill only when building context.
    diags = retrieve.diagrams_for(fused, limit=k)
    return {
        "passages": fused,
        "diagrams": diags,
        "method": f"rag_fusion_{fusion}",
        "query_variants": variants,
        "reranked": llm.configured(cfg),
        "fusion": fusion,
    }


# ---------------------------------------------------------------------------
# 9b. Convenience context builder for webapp / MCP
# ---------------------------------------------------------------------------

def build_advanced_context(query: str, k: int = 8, kind: str | None = None,
                           cfg: dict | None = None) -> tuple[str, list[dict]]:
    """Build ``(context_string, diagrams)`` for the LLM chat prompt."""
    cfg = cfg or config.load()
    result = advanced_search(query, k=k, kind=kind, cfg=cfg)
    passages = result["passages"]
    parts = []
    for h in passages:
        cite = f"[{h['file']} | {h.get('topic', '')} | p.{h['page']}]"
        # Full passage text — no trim (reading limits lifted 2026-12-09).
        parts.append(f"{cite}\n{h.get('text', '')}")
    context = "\n\n---\n\n".join(parts)
    return context, result["diagrams"]
