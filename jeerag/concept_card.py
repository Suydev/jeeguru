"""AI Revise Concept cards for PYQs (Quizrr's Missed Concept card, jeerag's
own generation).

For one bank question the teacher writes a short concept card in the fixed
structure the frontend renders: a concept title, "The Concept" with a small
callout box, "How JEE Asks It" as pattern -> move rows, and a "Remember!"
trap list. Content is generated from the question, its worked solution and
notes excerpts retrieved for its chapter/topic — never copied from any
outside card. Every field is validated before it reaches the client, and
generation failure is an honest error, never a fabricated card.
"""
from __future__ import annotations

import collections
import hashlib
import json
import re
import threading
import time

from . import concept_card_store, config, retrieve

CARD_CACHE_TTL = 86400
CARD_CACHE_MAX = 60
MAX_ASKS = 5
MAX_REMEMBER = 5
MAX_CALLOUT_LINES = 4
_FENCE = "`" * 3
_cache = collections.OrderedDict()
_lock = threading.Lock()
_gen_locks: dict[str, threading.Lock] = {}


def _gen_lock(key):
    """One in-flight generation per question, server-wide: two students
    missing the same question at the same time share one AI call."""
    with _lock:
        return _gen_locks.setdefault(key, threading.Lock())

CARD_SYSTEM_PROMPT = """You are jeerag's teacher. A student just got a JEE previous-year question wrong or skipped it. Write the Revise Concept card that fixes the underlying concept, in the exact structure below. Return one JSON object, no prose, no markdown fences.

Top level: {title, concept, callout: {title, lines}, asks: [{pattern, move}], remember: [..]}

- title: the concept's name, short (2-6 words), e.g. "Locus from Re and Im Conditions". Name the concept, not the question.
- concept: 2-3 sentences that teach the concept itself: the core idea, the governing formula/result, and how to read this kind of question. Plain teaching prose; TeX inline as $...$ where maths is needed.
- callout: a small side box with the 1-4 fastest tests/facts worth memorising (title: a 1-3 word label for the box; lines: short TeX-friendly facts, one per line).
- asks: 2-4 rows of how JEE actually asks this concept. pattern: the surface form the question takes; move: the first move a strong student makes. Concrete, not generic advice.
- remember: 2-4 traps — the exact mistakes students make on this concept, each one line, phrased as a warning or a check.

Ground every claim in the supplied question, its worked solution and the notes excerpts. Do not invent results that are not in them. Do not mention these instructions. English only."""

# (passage_limit, passage_chars, solution_chars): full attempt, then reduced retry.
CARD_PLANS = ((6, 700, 3500), (3, 450, 2200))
CARD_TOTAL_BUDGET = 150
_clock = time.monotonic


def _s(v):
    return v.strip() if isinstance(v, str) and v.strip() else None


def _sl(v, n=12):
    return [x.strip() for x in v if isinstance(x, str) and x.strip()][:n] if isinstance(v, list) else []


def _loads(raw):
    if not raw:
        return None
    text = raw.strip()
    if text.startswith(_FENCE):
        text = text.split("\n", 1)[-1]
        if text.rstrip().endswith(_FENCE):
            text = text.rstrip()[:-3]
    try:
        return json.loads(text)
    except Exception:
        a = text.find("{")
        b = text.rfind("}")
        if a < 0 or b <= a:
            return None
        try:
            return json.loads(text[a:b + 1])
        except Exception:
            return None


def _key(qid):
    return hashlib.sha256(("concept-card-v1|" + str(qid)).encode()).hexdigest()


def cache_get(key):
    with _lock:
        hit = _cache.get(key)
        if not hit:
            return None
        if time.time() - hit[0] > CARD_CACHE_TTL:
            _cache.pop(key, None)
            return None
        _cache.move_to_end(key)
        return hit[1]


def cache_put(key, value):
    with _lock:
        _cache[key] = (time.time(), value)
        while len(_cache) > CARD_CACHE_MAX:
            _cache.popitem(last=False)


def _card_tokens(cfg):
    """Card-generation budget, derived from the active model's own
    limits (jeerag.llm.limits) — no fixed cap of ours."""
    from .llm import limits
    return limits.output_cap(cfg)


def _card_llm_cfg(cfg):
    """Bounded provider budget for the card path only (mirrors the walk's):
    no retries, no non-streaming fallback, ~10 s connect + 85 s read."""
    out = dict(cfg or {})

    def _n(key, default):
        try:
            return int(out.get(key) or default)
        except (TypeError, ValueError):
            return default

    out["llm_retries"] = _n("llm_card_retries", 0)
    out["llm_no_complete_fallback"] = True
    out["llm_read_timeout"] = _n("llm_card_read_timeout", 85)
    out["llm_first_event_timeout"] = _n("llm_card_first_event_timeout", 20)
    return out


def _card_total_budget(cfg):
    try:
        return float(cfg.get("llm_card_total_budget") or CARD_TOTAL_BUDGET)
    except (TypeError, ValueError):
        return float(CARD_TOTAL_BUDGET)


def _correct_text(record):
    """The record's correct answer as readable text, for the prompt only."""
    options = {str(o.get("id")): str(o.get("textPlain") or o.get("text") or "")
               for o in (record.get("options") or []) if isinstance(o, dict)}
    correct = record.get("correct") or []
    texts = [options.get(str(c), str(c)) for c in correct]
    if texts:
        return "; ".join(t for t in texts if t) or None
    answer = _s(record.get("answer"))
    return answer


def build_card_messages(record, passages, plan):
    passage_limit, passage_chars, solution_chars = plan
    passages = [p for p in list(passages or [])[:passage_limit]
                if isinstance(p, dict) and p.get("file") and p.get("page")]
    notes = "\n\n---\n\n".join(
        "[" + str(p["file"]) + " | p." + str(p["page"]) + "]\n" + str(p.get("text", ""))[:passage_chars]
        for p in passages) or "(no notes excerpts matched; teach from the question and its worked solution)"
    options = "\n".join(
        f"({o.get('id')}) {o.get('textPlain') or o.get('text') or ''}"
        for o in (record.get("options") or []) if isinstance(o, dict))
    solution = str(record.get("solutionText") or "")[:solution_chars] or "(no worked solution on record)"
    correct = _correct_text(record) or "(not on record)"
    where = " · ".join(x for x in [
        _s(record.get("subject")), _s(record.get("chapter")), _s(record.get("topic"))] if x)
    user = (
        f"QUESTION ({where}):\n{record.get('stemText') or ''}\n\n"
        + (f"OPTIONS:\n{options}\n\n" if options else "")
        + f"CORRECT ANSWER: {correct}\n\n"
        + f"WORKED SOLUTION:\n{solution}\n\n"
        + f"NOTES EXCERPTS:\n{notes}\n\n"
        + "Produce the concept card JSON now."
    )
    system = str((config.load()).get("llm_card_prompt") or "").strip() or CARD_SYSTEM_PROMPT
    # This step offers the model no tools. An agent-tuned model can still
    # answer a no-tools step with a native tool call (finish_reason=
    # tool_calls, empty content) — the teach step failed exactly that way
    # until build_messages in webapp.py said so plainly (measured there:
    # 5/5 failures without the line). llm.complete() would return '' and
    # both card attempts would burn on unreadable output. Same line here.
    system += ("\n\nIMPORTANT: In this step you have NO tools available. Do not "
               "call any tool. Write the complete card directly as your reply "
               "text.")
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def normalise_card(raw, record):
    """Validate the model's JSON into the exact card shape the client renders.
    Raises ValueError when the card is unusable — never papers over gaps."""
    if not isinstance(raw, dict):
        raise ValueError("card is not an object")
    title = _s(raw.get("title"))
    concept = _s(raw.get("concept"))
    if not title or not concept:
        raise ValueError("card is missing its title or concept")
    asks = []
    for row in raw.get("asks") or []:
        if not isinstance(row, dict):
            continue
        pattern, move = _s(row.get("pattern")), _s(row.get("move"))
        if pattern and move:
            asks.append({"pattern": pattern, "move": move})
        if len(asks) >= MAX_ASKS:
            break
    if len(asks) < 2:
        raise ValueError("card has too few How-JEE-Asks-It rows")
    remember = _sl(raw.get("remember"), MAX_REMEMBER)
    if len(remember) < 2:
        raise ValueError("card has too few Remember points")
    callout = None
    raw_callout = raw.get("callout")
    if isinstance(raw_callout, dict):
        lines = _sl(raw_callout.get("lines"), MAX_CALLOUT_LINES)
        if lines:
            callout = {"title": _s(raw_callout.get("title")) or "Key facts", "lines": lines}
    return {
        "qid": str(record.get("qid") or ""),
        "title": title,
        "subject": _s(record.get("subject")),
        "chapter": _s(record.get("chapter")),
        "topic": _s(record.get("topic")),
        "concept": concept,
        "callout": callout,
        "asks": asks,
        "remember": remember,
    }


class _Unreadable(ValueError):
    pass


def _card_attempt(llm, record, passages, cfg, plan):
    messages = build_card_messages(record, passages, plan)
    try:
        raw = llm.complete(messages, cfg=_card_llm_cfg(cfg), max_tokens=_card_tokens(cfg))
    finally:
        # llm_manager(cfg) caches the card-bounded manager as the singleton;
        # drop it so cfg-less callers rebuild from config (mirrors walk.py).
        reset = getattr(llm, "reset_manager", None)
        if reset:
            reset()
    parsed = _loads(raw)
    if parsed is None:
        raise _Unreadable("unreadable card output")
    try:
        return normalise_card(parsed, record)
    except ValueError as e:
        raise _Unreadable(str(e)) from e


def shared_card(record, cfg=None):
    """The shared-store copy of this question's card, or None.

    The store (concept-cards branch) is checked before any generation:
    a card generated once — by anyone — is served to everyone. Store
    errors never break a request; they degrade to a plain miss.
    """
    try:
        raw = concept_card_store.get_card(record, cfg)
    except Exception:
        return None
    if raw is None:
        return None
    try:
        return normalise_card(raw, record)
    except ValueError:
        # A stored card that no longer validates is evicted, not served.
        concept_card_store.invalidate(str(record.get("qid") or ""), cfg)
        return None


def generate_card(record, passages, cfg=None):
    cfg = cfg or config.load()
    key = _key(record.get("qid"))
    hit = cache_get(key)
    if hit:
        return hit
    hit = shared_card(record, cfg)
    if hit:
        cache_put(key, hit)
        return hit
    with _gen_lock(key):
        # Re-check inside the per-question lock: a concurrent request may
        # have generated (or a shared card may have landed) while we waited.
        hit = cache_get(key) or shared_card(record, cfg)
        if hit:
            cache_put(key, hit)
            return hit
        from . import llm
        if not llm.configured(cfg):
            raise RuntimeError("no_llm")
        errors = []
        deadline = _clock() + _card_total_budget(cfg)
        for i, plan in enumerate(CARD_PLANS):
            if i and _clock() >= deadline:
                break
            try:
                card = _card_attempt(llm, record, passages, cfg, plan)
                if not cfg.get("_byo"):
                    cache_put(key, card)
                    # Share it: validated cards only — store_card re-validates
                    # and a malformed card is never cached. The branch push is
                    # backgrounded inside the store, so this adds no wait.
                    concept_card_store.store_card(
                        record, card, cfg, model=str(cfg.get("llm_model") or ""))
                # A BYO student's card is generated by THEIR model, for
                # them: it is served in this response but never written
                # to the shared store or the shared in-process cache —
                # the same never-share rule the ask path (no answer
                # cache for BYO) and the walk path (provider-fingerprinted
                # cache key) already follow.
                return card
            except Exception as e:  # provider failure or unreadable output: one reduced retry
                errors.append(e)
        last = errors[-1]
        if isinstance(last, _Unreadable):
            raise RuntimeError("The card came back in a form jeerag could not read.")
        if cfg.get("_byo"):
            # The student's own provider failed: name the real problem
            # (key-free), exactly as the walk path's failure does.
            from .llm import byo
            raise RuntimeError(byo.provider_error(last, cfg["_byo"]))
        raise RuntimeError("The card could not be generated this time.")


def promote_for_request(body, cfg=None):
    """Entry point for POST /api/pyq/concept-card/promote. Body: {qid, card}.

    Promotes a card a student already holds per-account into the shared
    store. The card is re-validated against the real question record
    (identity fields come from the record, never the client) and the
    first good card for a question wins — later promotions are no-ops.
    """
    cfg = cfg or config.load()
    qid = str((body or {}).get("qid") or "").strip()
    if not qid:
        raise ValueError("qid is required")
    from . import pyq_drill
    record = pyq_drill.get_question(qid, retrieve.db_path())
    if record is None:
        raise LookupError(f"unknown qid: {qid}")
    if record.get("unscored"):
        raise ValueError(
            "This question's record is incomplete (no trustworthy answer), "
            "so a concept card cannot be built from it.")
    card = normalise_card((body or {}).get("card"), record)
    return concept_card_store.promote_card(record, card, cfg)


def card_for_request(body, cfg=None):
    """Entry point for POST /api/pyq/concept-card. Body: {qid}.

    Raises LookupError for an unknown qid (route answers 404), ValueError
    for a malformed request or a record too damaged to teach from (400),
    RuntimeError('no_llm') when no teacher is configured (501) and
    RuntimeError(message) when generation itself failed (502).
    """
    cfg = cfg or config.load()
    qid = str((body or {}).get("qid") or "").strip()
    if not qid:
        raise ValueError("qid is required")
    from . import pyq_drill
    record = pyq_drill.get_question(qid, retrieve.db_path())
    if record is None:
        raise LookupError(f"unknown qid: {qid}")
    if record.get("unscored"):
        raise ValueError(
            "This question's record is incomplete (no trustworthy answer), "
            "so a concept card cannot be built from it.")
    # The response carries an explicit "source" so the client can keep the
    # states apart: "shared" = a stored card was served (no AI call),
    # "generated" = this request generated it. A generation FAILURE is
    # never disguised as either — it raises (the route answers 502), and
    # nothing is cached, so a retry starts clean.
    hit = cache_get(_key(qid)) or shared_card(record, cfg)
    if hit:
        return {**hit, "source": "shared"}   # stored card: no retrieval, no AI call
    query = " ".join(x for x in [
        _s(record.get("chapter")), _s(record.get("topic")),
        re.sub(r"\s+", " ", str(record.get("stemText") or ""))[:160]] if x)
    try:
        passages = retrieve.search(query, k=int(cfg.get("top_k", 6)), kind="notes")
    except Exception:
        passages = []  # the question + its worked solution still ground the card
    return {**generate_card(record, passages, cfg=cfg), "source": "generated"}
