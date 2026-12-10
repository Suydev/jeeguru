"""Model-derived limits — every token budget and reading ceiling in
jeeguru derives from the ACTIVE model's own limits, never from a fixed
cap of ours (Suyash, 2026-12-09: "no cap on tokens — when you get the
model you also get its context window, so as per the context window
it's treated").

Why this module exists: the tracked ``config.json`` carried
``llm_max_tokens: 512``, and the teach path read it verbatim. On a
reasoning-heavy model 512 tokens are spent entirely on hidden thinking
and the provider returns NOTHING — the silent-empty failure the caps
fix (planner/walk constants at 8000–16384) patched call-site by
call-site. Fixed numbers are the disease; this resolver is the cure.

Derivation order, per field (first hit wins):

1. **Provider metadata** — ``GET {base_url}/models`` for the active
   model: ``context_length`` (or ``top_provider.context_length``) and
   the maximum completion tokens (``top_provider.max_completion_tokens``
   / ``max_completion_tokens`` / ``max_output_tokens``). OpenRouter
   states both; the opencode2api gateway states the context length.
2. **Env/config override** — ``llm_context_tokens`` /
   ``llm_max_output_tokens`` (``JEEGURU_LLM_CONTEXT_TOKENS`` /
   ``JEEGURU_LLM_MAX_OUTPUT_TOKENS``). Fills ONLY the fields metadata
   did not provide.
3. **Stated defaults** — ``DEFAULT_CONTEXT_TOKENS`` when nothing else
   is known; max output then derives from the window (below).

``config.json``'s ``llm_max_tokens`` is deliberately NOT in this path.

Generation: the ``max_tokens`` sent is the model's own maximum output —
the metadata value when the provider states one; otherwise the window
minus this call's estimated input minus the safety margin, i.e. the
only cap left is the window itself.

Reading: evidence is admitted in rank order up to Suyash's ceilings
(``MAX_PASSAGES`` passages, ``MAX_DIAGRAMS`` diagrams) until the input
budget fills: ``budget = context − reserved output − safety margin``.
The margin covers the system prompt, the compaction brief + history
cap, the question and walk memory (their own machinery is unchanged).
A small-window model admits fewer; nothing ever overflows the window.

Fallbacks are VISIBLE, never silent: a metadata miss is logged at
WARNING with the reason, and :func:`model_limits` reports
``source``/``detail`` so callers and tests can see which rung decided.
"""
from __future__ import annotations

import json
import logging
import math
import threading
import time
import urllib.request

from .base import MAX_MODELS_BODY_BYTES, read_capped

log = logging.getLogger("jeeguru.llm.limits")

# Rung-3 default when no provider metadata and no override exist.
DEFAULT_CONTEXT_TOKENS = 131_072
# System prompt + brief/history + question + walk memory headroom.
SAFETY_MARGIN_TOKENS = 16_384
# When the provider states no maximum output, this much of the window
# is held back for the answer while admitting evidence.
DEFAULT_OUTPUT_RESERVE = 32_768
# Floor for a derived output cap: even a nearly-full window leaves the
# model room to start answering (the provider enforces the true edge).
MIN_OUTPUT_TOKENS = 1_024
# Suyash's reading ceilings (2026-12-09): "keep 200 paragraphs and 300
# diagrams at a time" — ceilings, admitted until the budget fills.
MAX_PASSAGES = 200
MAX_DIAGRAMS = 300

_CACHE_TTL = 600.0        # seconds a successful metadata read is kept
_CACHE_TTL_FAIL = 60.0    # seconds a failed read is kept (no hammering)
_FETCH_TIMEOUT = 10.0     # a cold serverless /models can take seconds

_cache: dict = {}
_cache_lock = threading.Lock()


def estimate_tokens(text) -> int:
    """The codebase's own yardstick: ~4 chars per token
    (index.py: "~1500 chars (≈ 375 tokens)")."""
    if not text:
        return 0
    return math.ceil(len(str(text)) / 4)


def messages_tokens(messages) -> int:
    total = 0
    for m in messages or []:
        content = m.get("content") if isinstance(m, dict) else ""
        if isinstance(content, list):  # content parts (text + images)
            for part in content:
                if isinstance(part, dict) and part.get("type") == "text":
                    total += estimate_tokens(part.get("text", ""))
                else:
                    total += 1_024  # an image part, rough provider cost
        else:
            total += estimate_tokens(content)
    return total


def _cfg_int(cfg: dict, key: str):
    try:
        value = int(cfg.get(key) or 0)
    except (TypeError, ValueError):
        return None
    return value or None


def _lane(cfg: dict):
    """(base_url, model, key) for the active lane — a browser-supplied
    BYO config wins, exactly as on the ask/walk paths."""
    byo = cfg.get("_byo") if isinstance(cfg, dict) else None
    if isinstance(byo, dict) and byo.get("base_url"):
        return (str(byo["base_url"]).rstrip("/"), str(byo.get("model") or ""),
                str(byo.get("api_key") or ""))
    base = str(cfg.get("llm_base_url") or "").rstrip("/")
    model = str(cfg.get("llm_model") or "")
    key = ""
    try:
        from .config import _keys
        keys = _keys(cfg)
        key = keys[0] if keys else ""
    except Exception:
        key = str(cfg.get("llm_api_key") or "")
    return base, model, key


def _entry_modalities(entry: dict):
    """Input modalities the provider states for this model, if any.

    Shapes seen in the wild: a top-level ``input_modalities`` list
    (opencode2api), ``architecture.input_modalities`` (OpenRouter),
    ``metadata.input_modalities`` (opencode2api's nested copy). None
    when the provider says nothing — callers fall back to their own
    guess, they must never treat silence as text-only.
    """
    for src in (entry, entry.get("architecture") or {},
                entry.get("metadata") or {}):
        mods = src.get("input_modalities")
        if isinstance(mods, list):
            return [str(m).lower() for m in mods]
    return None


def _fetch_metadata(base: str, model: str, key: str):
    """GET {base}/models and pick the active model's entry.

    Returns ``(context_tokens, max_output_tokens, detail,
    input_modalities)`` with the token fields and the modalities
    possibly None; raises on transport/parse failure.
    """
    req = urllib.request.Request(base + "/models", method="GET")
    if key:
        req.add_header("Authorization", "Bearer " + key)
    with urllib.request.urlopen(req, timeout=_FETCH_TIMEOUT) as resp:
        body = json.loads(
            read_capped(resp, MAX_MODELS_BODY_BYTES).decode("utf-8", "replace"))
    entries = body.get("data") or []
    entry = next((e for e in entries if e.get("id") == model), None)
    if entry is None and len(entries) == 1:
        entry = entries[0]
    if entry is None:
        return None, None, f"model {model!r} not in /models ({len(entries)} listed)", None
    top = entry.get("top_provider") or {}
    context = entry.get("context_length") or top.get("context_length")
    max_out = (top.get("max_completion_tokens")
               or entry.get("max_completion_tokens")
               or entry.get("max_output_tokens"))
    return (int(context) if context else None,
            int(max_out) if max_out else None,
            "provider /models metadata",
            _entry_modalities(entry))


def model_limits(cfg: dict | None) -> dict:
    """The active model's limits, derived in the documented order.

    Never raises. ``source`` is ``"metadata"`` when rung 1 decided the
    context, ``"env"`` when the override did, ``"default"`` when the
    stated default did; ``detail`` says what happened, in plain words.
    ``input_modalities`` is the provider's own statement of what the
    model takes (``["text", "image"]`` when it can see images), or
    None when the provider says nothing — callers must fall back to
    their own guess then, never treat silence as text-only.
    """
    cfg = cfg or {}
    base, model, key = _lane(cfg)
    context = max_out = None
    detail = ""
    modalities = None
    if base and model:
        cache_key = (base, model)
        now = time.monotonic()
        with _cache_lock:
            hit = _cache.get(cache_key)
        if hit and now - hit[0] < hit[1]:
            context, max_out, detail, modalities = hit[2], hit[3], hit[4], hit[5]
        else:
            try:
                fetched = _fetch_metadata(base, model, key)
                # The fourth value (input modalities) is optional: older
                # stubs return the 3-tuple, which simply means unknown.
                context, max_out, detail = fetched[:3]
                modalities = fetched[3] if len(fetched) > 3 else None
                ttl = _CACHE_TTL
            except Exception as e:  # noqa: BLE001 — fallback is the design
                detail = f"metadata fetch failed ({type(e).__name__}: {e})"
                log.warning("model limits: %s for %s at %s — falling back",
                            detail, model, base)
                ttl = _CACHE_TTL_FAIL
            with _cache_lock:
                _cache[cache_key] = (now, ttl, context, max_out, detail,
                                     modalities)
    else:
        detail = "no lane configured (no base_url/model)"
    source = "metadata" if context else None
    if not context:
        context = _cfg_int(cfg, "llm_context_tokens")
        if context:
            source = "env"
            detail = (detail + "; " if detail else "") + "context from override"
    if not max_out:
        max_out = _cfg_int(cfg, "llm_max_output_tokens")
    if not context:
        context = DEFAULT_CONTEXT_TOKENS
        source = "default"
        detail = (detail + "; " if detail else "") + "stated default context"
        if base or model:
            log.warning("model limits: no metadata or override for %r — "
                        "using the stated default context of %d tokens",
                        model or "?", context)
    return {"context_tokens": context, "max_output_tokens": max_out,
            "source": source, "model": model, "detail": detail,
            "input_modalities": modalities}


def output_cap(cfg: dict | None, messages=None) -> int:
    """The ``max_tokens`` to send: the model's own maximum output.

    The metadata value when the provider states one; otherwise the
    window minus this call's estimated input minus the safety margin —
    the only cap left is the window itself.
    """
    lim = model_limits(cfg)
    if lim["max_output_tokens"]:
        return lim["max_output_tokens"]
    used = messages_tokens(messages) if messages else 0
    return max(MIN_OUTPUT_TOKENS,
               lim["context_tokens"] - used - SAFETY_MARGIN_TOKENS)


def input_budget(cfg: dict | None) -> int:
    """Tokens of evidence a teach call may admit: the window minus the
    reserved output minus the safety margin."""
    lim = model_limits(cfg)
    reserve = lim["max_output_tokens"] or min(
        DEFAULT_OUTPUT_RESERVE, lim["context_tokens"] // 4)
    return max(0, lim["context_tokens"] - reserve - SAFETY_MARGIN_TOKENS)


def _passage_cost(hit: dict) -> int:
    header = (f"[{hit.get('file', '')} | {hit.get('topic', '')} | "
              f"p.{hit.get('page', '')}]\n")
    return estimate_tokens(header + str(hit.get("text", "")))


def admit_evidence(passages, diagrams, cfg: dict | None):
    """Admit evidence in rank order until the input budget fills.

    Ceilings: ``MAX_PASSAGES`` passages and ``MAX_DIAGRAMS`` diagrams
    (diagrams only for admitted pages). Returns ``(passages, diagrams,
    meta)``; meta records what was admitted, the estimated tokens, the
    budget and which derivation rung set it — visible in the answer
    payload, never silent. If not even one passage fits the budget but
    the first physically fits the window with the output reserve held,
    it is admitted anyway (the margin is a buffer, not a wall).
    """
    lim = model_limits(cfg)
    budget = input_budget(cfg)
    kept, used = [], 0
    for hit in passages or []:
        if len(kept) >= MAX_PASSAGES:
            break
        cost = _passage_cost(hit)
        if kept and used + cost > budget:
            break
        if not kept and cost > budget:
            reserve = lim["max_output_tokens"] or min(
                DEFAULT_OUTPUT_RESERVE, lim["context_tokens"] // 4)
            if cost > lim["context_tokens"] - reserve:
                break
        kept.append(hit)
        used += cost
    pages = {(h.get("file"), h.get("page")) for h in kept}
    kept_diagrams = []
    for d in diagrams or []:
        if len(kept_diagrams) >= MAX_DIAGRAMS:
            break
        if (d.get("file"), d.get("page")) not in pages:
            continue
        cost = estimate_tokens(
            f"diagram for p.{d.get('page')} of {d.get('file')}: {d.get('url', '')}\n")
        if kept and used + cost > budget:
            break
        kept_diagrams.append(d)
        used += cost
    meta = {"passages": len(kept), "diagrams": len(kept_diagrams),
            "est_tokens": used, "budget_tokens": budget,
            "context_tokens": lim["context_tokens"],
            "limits_source": lim["source"]}
    if len(kept) < len(passages or []) or len(kept_diagrams) < len(diagrams or []):
        log.info("evidence admission: kept %s of %s passages, %s of %s "
                 "diagrams (est %d of %d budget tokens, context %d, %s)",
                 meta["passages"], len(passages or []), meta["diagrams"],
                 len(diagrams or []), used, budget, lim["context_tokens"],
                 lim["source"])
    return kept, kept_diagrams, meta


def _clear_cache():
    with _cache_lock:
        _cache.clear()
