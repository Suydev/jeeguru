"""Live free-model list from OpenRouter, ranked for teaching.

Suyash, 2026-12-10: free models change over time, so NOTHING here
hardcodes a model name. Every list is fetched live from
OpenRouter's public /models API (short in-memory cache), filtered
to genuinely free chat models (prompt AND completion price zero),
and ranked from the live fields themselves: tool calling first
(the teacher uses tools), then context size, image input, and
reasoning support. A small curated preference only breaks ties by
family name pattern and degrades gracefully — when a family
disappears, the ranking simply falls through to the live fields.

If a student's selected free model vanishes from the list, the
caller falls back to the current top recommendation with a
plain-words notice — never a dead end.
"""
from __future__ import annotations

import json
import logging
import threading
import time
import urllib.request

log = logging.getLogger("jeeguru.openrouter_free")

MODELS_URL = "https://openrouter.ai/api/v1/models"
KEYS_URL = "https://openrouter.ai/keys"
BASE_URL = "https://openrouter.ai/api/v1"

_CACHE_TTL = 600.0        # 10 minutes: live, but not hammering
_CACHE_TTL_FAIL = 60.0
_FETCH_TIMEOUT = 10.0
_MAX_BODY = 8 * 1024 * 1024

_cache: dict = {}
_lock = threading.Lock()

# Tie-break only, by family pattern — never a required name. Order
# reflects teaching/agent strength as observed; absence is fine.
_FAMILY_PREFERENCE = (
    "muse", "gemini", "deepseek", "qwen", "llama", "glm",
    "mistral", "kimi", "minimax", "gpt-oss", "phi",
)

_NON_CHAT = ("image", "imagen", "dall-e", "diffusion", "banana",
             "video", "sora", "veo", "kling", "audio", "tts",
             "whisper", "music", "embed", "rerank", "guard")


def _is_free(entry: dict) -> bool:
    pricing = entry.get("pricing")
    if not isinstance(pricing, dict) or "prompt" not in pricing:
        return False
    try:
        return (float(pricing.get("prompt") or 0) == 0
                and float(pricing.get("completion") or 0) == 0)
    except (TypeError, ValueError):
        return False


def _modalities(entry: dict) -> list:
    arch = entry.get("architecture") or {}
    mods = arch.get("input_modalities") or entry.get("input_modalities")
    return [str(m).lower() for m in mods] if isinstance(mods, list) else []


def _score(entry: dict) -> tuple:
    params = entry.get("supported_parameters") or []
    tools = 1 if "tools" in params else 0
    reasoning = 1 if ("reasoning" in params
                      or "include_reasoning" in params) else 0
    image = 1 if "image" in _modalities(entry) else 0
    context = int(entry.get("context_length") or 0)
    model_id = str(entry.get("id") or "").lower()
    family = next((len(_FAMILY_PREFERENCE) - i
                   for i, name in enumerate(_FAMILY_PREFERENCE)
                   if name in model_id), 0)
    # Newer listings first within equal capability (fresh free tiers
    # tend to be the ones actually served well).
    created = int(entry.get("created") or 0)
    return (tools, min(context, 2_000_000), image, reasoning,
            family, created)


def _why(entry: dict, rank: int) -> str:
    bits = []
    params = entry.get("supported_parameters") or []
    if "tools" in params:
        bits.append("uses teacher tools")
    context = int(entry.get("context_length") or 0)
    if context >= 500_000:
        bits.append("very long memory")
    elif context >= 128_000:
        bits.append("long memory")
    if "image" in _modalities(entry):
        bits.append("sees photos of questions")
    if "reasoning" in params or "include_reasoning" in params:
        bits.append("thinks step by step")
    if not bits:
        bits.append("free chat model")
    lead = "Recommended — " if rank == 0 else ""
    return lead + ", ".join(bits[:3]) + "."


def rank_free_models(entries: list) -> list:
    """Pure: raw /models entries -> ranked free chat models."""
    free = []
    for entry in entries or []:
        if not isinstance(entry, dict):
            continue
        model_id = str(entry.get("id") or "")
        if not model_id or not _is_free(entry):
            continue
        if any(word in model_id.lower() for word in _NON_CHAT):
            continue
        out_mods = (entry.get("architecture") or {}).get(
            "output_modalities")
        if isinstance(out_mods, list) and "text" not in [
                str(m).lower() for m in out_mods]:
            continue
        free.append(entry)
    free.sort(key=_score, reverse=True)
    ranked = []
    for i, entry in enumerate(free):
        ranked.append({
            "id": str(entry["id"]),
            "name": str(entry.get("name") or entry["id"]),
            "context_length": int(entry.get("context_length") or 0),
            "tools": "tools" in (entry.get("supported_parameters") or []),
            "image": "image" in _modalities(entry),
            "recommended": i < 3,
            "why": _why(entry, i),
        })
    return ranked


def fallback_for(selected: str | None, ranked: list) -> dict | None:
    """When the student's model vanished: the current top pick.
    Returns None when the selection is still live (or none made)."""
    if not selected or not ranked:
        return None
    if any(m["id"] == selected for m in ranked):
        return None
    return ranked[0]


def fetch_free_models(force: bool = False) -> dict:
    """Live list, short-cached. Never raises: on failure returns
    the last good list if there is one, else an honest empty."""
    now = time.monotonic()
    with _lock:
        hit = _cache.get("free")
    if hit and not force and now - hit[0] < hit[1]:
        return hit[2]
    try:
        req = urllib.request.Request(
            MODELS_URL, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=_FETCH_TIMEOUT) as resp:
            body = resp.read(_MAX_BODY + 1)
        if len(body) > _MAX_BODY:
            raise ValueError("models response too large")
        entries = json.loads(body.decode("utf-8", "replace")).get("data")
        ranked = rank_free_models(entries or [])
        result = {"models": ranked, "source": "openrouter-live",
                  "keys_url": KEYS_URL, "base_url": BASE_URL}
        ttl = _CACHE_TTL
    except Exception as e:  # noqa: BLE001 — honest empty, logged
        log.warning("openrouter free models fetch failed (%s: %s)",
                    type(e).__name__, e)
        if hit:
            return hit[2]
        result = {"models": [], "source": "unavailable",
                  "keys_url": KEYS_URL, "base_url": BASE_URL,
                  "error": "Could not reach OpenRouter just now. "
                           "Try again in a minute."}
        ttl = _CACHE_TTL_FAIL
    with _lock:
        _cache["free"] = (now, ttl, result)
    return result


def _clear_cache():
    with _lock:
        _cache.clear()
