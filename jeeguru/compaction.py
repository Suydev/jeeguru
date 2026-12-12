"""Chat-history compaction — context side only.

The stored chat is ALWAYS full text (Supabase / the on-device store);
nothing here reads or writes it. Compaction only decides what a single
ask SENDS to the teacher model:

    brief (older turns, structured) + pinned facts (verbatim)
    + newest turns (verbatim) + the new question.

Ownership (anti-double-compaction rule): exactly one writer per
request. The browser owns the brief — it folds older turns into a
structured brief at idle time, stores it on-device (IndexedDB), and
sends it with a marker (``history_brief_upto`` = how many leading
history messages the brief covers). When that marker is present the
server NEVER re-squeezes those turns; it may only trim the newer tail
if the total is still over budget. When no marker arrives (old client,
fresh device, evicted storage), the server compactor owns the whole
history for that request: over-budget histories get their older turns
folded into a brief here (one lane call, hash-cached, rebuilt if the
cache is gone), and any lane failure falls back to the most recent
turns that fit — an ask is never blocked on compaction.

Brief shape (fixed sections, so a dropped fact is visible, not silent):

    ## Topics covered
    ## Formulas and results established
    ## What the student got wrong
    ## What was assigned or practised
    ## Open threads
    ## Pinned (verbatim)   — formulas/facts copied word-for-word

The pinned list lives OUTSIDE the brief's prose: it is carried across
folds by union in code (never re-summarised), so a formula the student
was taught cannot be slowly squeezed away by repeated folding.

Walk memory (walk_records.py) needs no protection from compaction:
the records live outside the history entirely — kept server-side and
woven into each ask fresh — so no fold can ever squeeze them away.
What the fold DOES have to preserve is the trace a walk leaves in the
turns themselves: once the teacher has used a walk's facts in an
answer, that answer is a normal turn and will one day be folded. The
fold prompt below therefore names walk outcomes explicitly — which
question was walked, the choices the student got wrong in it, where
they got stuck — and makes a walk's stuck point eligible for the
pinned list.
"""
from __future__ import annotations

import hashlib
import json
from collections import OrderedDict

BRIEF_VERSION = 1

SECTIONS = ("Topics covered", "Formulas and results established",
            "What the student got wrong", "What was assigned or practised",
            "Open threads")
PINNED_HEADER = "Pinned (verbatim)"

_FOLD_PROMPT = """You are compacting a tutoring chat between a JEE student \
and their teacher. You are NOT answering anything. Fold the NEW TURNS below \
into the brief, keeping the exact section structure. Be specific and dense: \
keep chapter/topic names, every formula and result that was established, \
the student's actual mistakes, and anything that was assigned. If the \
turns mention a guided walk (the interactive step-by-step solution), \
keep which question was walked, the choices the student got wrong in \
it, and where they got stuck — under "What the student got wrong" or \
"What was assigned or practised", as fits. If a revision or split \
answer is unfinished, keep its exact Remaining topic list and next \
topic under "Open threads" and as a pinned line, so Continue can \
resume it after compaction. Drop \
greetings, repetition and worked detail that the brief's sections already \
imply. Write at most {max_chars} characters of brief (not counting the \
pinned list).

The PINNED list is copied word-for-word: carry every existing pinned item \
into the new list unchanged, and add a line only when a NEW TURNS turn \
establishes a formula, result or fact the student must not lose, or a \
guided-walk stuck point they must not lose. One fact \
per line, exactly as established (keep symbols and values).

CURRENT BRIEF:
{old_brief}

CURRENT PINNED LIST:
{old_pinned}

NEW TURNS:
{turns}

Reply with ONLY the updated brief in exactly this shape:

## Topics covered
...
## Formulas and results established
...
## What the student got wrong
...
## What was assigned or practised
...
## Open threads
...
## Pinned (verbatim)
- ...
"""

_BRIEF_INTRO = (
    "EARLIER IN THIS CHAT — a compacted brief of the older turns "
    "follows. The full chat is saved and unchanged; this brief is only "
    "your memory of it. Teach with continuity: do not re-teach what it "
    "says is established, and remember the student's mistakes and what "
    "was assigned.\n\n")

_PINNED_INTRO = (
    "PINNED FACTS from earlier in this chat — established formulas and "
    "results, copied word-for-word. Treat them as settled:\n")


def _cfg_int(cfg: dict, key: str, default: int) -> int:
    try:
        return int((cfg or {}).get(key, default))
    except (TypeError, ValueError):
        return default


def turns_chars(turns) -> int:
    return sum(len(str(t.get("content", ""))) for t in turns or [])


def _format_turns(turns) -> str:
    out = []
    for t in turns or []:
        role = t.get("role")
        if role not in ("user", "assistant"):
            continue
        who = "STUDENT" if role == "user" else "TEACHER"
        out.append(f"{who}: {t.get('content', '')}")
    return "\n\n".join(out)


def parse_brief(raw: str) -> tuple[str, list[str]]:
    """Split a fold reply into (brief text, pinned items).

    The pinned section is delimited by its header; bullet lines under
    it are the items. A reply without the header yields an empty pinned
    list and the whole text as the brief — degraded, never invented.
    """
    text = (raw or "").strip()
    if not text:
        return "", []
    marker = f"## {PINNED_HEADER}"
    idx = text.find(marker)
    if idx < 0:
        return text, []
    brief = text[:idx].rstrip()
    pinned = []
    for line in text[idx + len(marker):].splitlines():
        line = line.strip()
        if line.startswith(("-", "*")):
            item = line[1:].strip()
            if item:
                pinned.append(item)
    return brief, pinned


def _union_pinned(old: list[str], new: list[str], cap: int = 40) -> list[str]:
    """Old pinned items always survive (code-level guarantee, not a
    prompt hope); new ones append in order, de-duplicated."""
    out = list(old or [])
    seen = {p.strip().lower() for p in out}
    for item in new or []:
        key = item.strip().lower()
        if key and key not in seen:
            seen.add(key)
            out.append(item)
    return out[:cap]


def fold_brief(old_brief: str, old_pinned: list[str], turns, chat,
               cfg: dict | None = None) -> tuple[str, list[str]]:
    """One lane call: fold ``turns`` into the brief. Returns (brief, pinned).

    ``chat(messages, temperature, max_tokens) -> str`` is injected (the
    same pattern as agent_teacher.run_agent) so this is testable without
    the lane. Raises whatever the lane raises — callers own the fallback.
    """
    cfg = cfg or {}
    max_chars = _cfg_int(cfg, "history_brief_max_chars", 2400)
    prompt = _FOLD_PROMPT.format(
        max_chars=max_chars,
        old_brief=(old_brief or "").strip() or "(empty — this is the first fold)",
        old_pinned="\n".join(f"- {p}" for p in old_pinned or []) or "(none)",
        turns=_format_turns(turns))
    raw = chat([{"role": "user", "content": prompt}], 0.0, 1100)
    brief, pinned = parse_brief(raw or "")
    if not brief:
        raise ValueError("brief fold returned no brief text")
    if len(brief) > max_chars * 2:  # model ignored the budget: hard cap
        brief = brief[:max_chars * 2].rstrip()
    pinned = _union_pinned(old_pinned, pinned)
    if pinned and f"## {PINNED_HEADER}" not in brief:
        # The stored brief stays self-contained (the research's fixed
        # shape includes the pinned section) even when the model drops
        # the section — the pinned list itself travels separately too.
        brief = (brief.rstrip() + f"\n\n## {PINNED_HEADER}\n"
                 + "\n".join(f"- {p}" for p in pinned))
    return brief, pinned


def make_brief(turns, chat, cfg: dict | None = None) -> tuple[str, list[str]]:
    """First fold: a brief from turns alone (no previous brief)."""
    return fold_brief("", [], turns, chat, cfg)


# --- server-side brief cache (derived, disposable) -------------------------
# Keyed by a hash of the covered turns: the same history always folds to
# the same cache entry, a changed history misses and rebuilds. In-memory
# only — an instance restart just means the next over-budget ask re-folds
# once. The stored chat is never involved.
_brief_cache: "OrderedDict[str, tuple[str, list[str]]]" = OrderedDict()
_BRIEF_CACHE_MAX = 64


def _cache_key(turns) -> str:
    payload = json.dumps(
        [[t.get("role"), str(t.get("content", ""))] for t in turns],
        ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _cached_fold(turns, chat, cfg) -> tuple[str, list[str]]:
    key = _cache_key(turns)
    hit = _brief_cache.get(key)
    if hit is not None:
        _brief_cache.move_to_end(key)
        return hit
    result = fold_brief("", [], turns, chat, cfg)
    _brief_cache[key] = result
    while len(_brief_cache) > _BRIEF_CACHE_MAX:
        _brief_cache.popitem(last=False)
    return result


def split_history(history, recent_messages: int):
    """(older turns, recent tail) — the tail stays verbatim, always."""
    rows = [h for h in history or []
            if isinstance(h, dict) and h.get("role") in ("user", "assistant")]
    if recent_messages <= 0:
        return rows, []
    return rows[:-recent_messages], rows[-recent_messages:]


def _tail_within_budget(tail, budget: int):
    """Newest tail messages that fit ``budget`` chars (walked backwards,
    returned in chat order). At least the last two messages always stay —
    the immediate exchange is the live thread of the lesson."""
    picked = []
    used = 0
    for msg in reversed(tail):
        size = len(str(msg.get("content", "")))
        if picked and used + size > budget and len(picked) >= 2:
            break
        picked.append(msg)
        used += size
    picked.reverse()
    return [{"role": m["role"], "content": str(m.get("content", ""))}
            for m in picked]


def assemble_history(history, cfg: dict, brief: str = "",
                     pinned: list[str] | None = None,
                     chat=None) -> tuple[list[dict], dict]:
    """Build the history messages one ask sends to the teacher.

    Returns (messages, meta). Three cases:

    - Browser brief present (``brief`` non-empty): the covered turns
      are NOT in ``history`` (the client sent only the uncovered tail)
      and are never re-squeezed here — the brief + pinned go in as
      system blocks and the tail is only trimmed, oldest first, if the
      total still exceeds the sent ceiling.
    - No brief, history within the ceiling: the recent window verbatim
      (today's behaviour, minus the old per-message trim).
    - No brief, history over the ceiling: the server compactor folds
      the older turns into a brief (cached) and sends brief + recent;
      if the lane call fails, it falls back to the recent turns that
      fit. The ask is never blocked.
    """
    cfg = cfg or {}
    recent_n = _cfg_int(cfg, "history_recent_messages", 6)
    ceiling = _cfg_int(cfg, "history_sent_max_chars", 30000)
    pinned = [str(p) for p in pinned or [] if str(p).strip()]
    meta = {"compacted": False, "owner": "none"}

    if brief:
        head = [{"role": "system", "content": _BRIEF_INTRO + brief.strip()}]
        if pinned:
            head.append({"role": "system", "content": _PINNED_INTRO
                         + "\n".join(f"- {p}" for p in pinned)})
        head_chars = sum(len(m["content"]) for m in head)
        tail = _tail_within_budget(list(history or []),
                                   max(0, ceiling - head_chars))
        meta.update({"compacted": True, "owner": "browser",
                     "tail_messages": len(tail)})
        return head + tail, meta

    older, recent = split_history(history, recent_n)
    total = turns_chars(history)
    if total <= ceiling or not older:
        tail = _tail_within_budget(recent, ceiling)
        meta.update({"tail_messages": len(tail)})
        return tail, meta

    # Server-owned compaction for this request.
    if chat is not None:
        try:
            sbrief, spinned = _cached_fold(older, chat, cfg)
            head = [{"role": "system",
                     "content": _BRIEF_INTRO + sbrief.strip()}]
            if spinned:
                head.append({"role": "system", "content": _PINNED_INTRO
                             + "\n".join(f"- {p}" for p in spinned)})
            head_chars = sum(len(m["content"]) for m in head)
            tail = _tail_within_budget(recent, max(0, ceiling - head_chars))
            meta.update({"compacted": True, "owner": "server",
                         "tail_messages": len(tail)})
            return head + tail, meta
        except Exception:
            pass  # lane down: fall through to the fitting-recent fallback
    tail = _tail_within_budget(recent, ceiling)
    meta.update({"owner": "fallback", "tail_messages": len(tail)})
    return tail, meta
