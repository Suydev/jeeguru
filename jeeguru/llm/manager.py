"""LLM manager — builds providers from config, handles key rotation & fallback.

Config (config.json / env ``JEEGURU_*``)::

    # Single provider (one key or many)
    llm_provider   : "openai" | "anthropic" | "opencode2api" | ...
    llm_base_url   : endpoint base URL
    llm_model      : model id
    llm_api_key    : single key or comma-separated list
    llm_keys       : list of keys rotated round-robin on auth errors
    temperature    : default 0.2
    timeout        : 120
    connect_timeout: 10
    read_timeout   : 60
    first_event_timeout: 15

    # Multi-LLM ensemble ("RAG of LLMs")
    llm_providers  : list of {provider, base_url, model, key, temperature}

Usage::

    from jeeguru.llm.manager import llm_manager
    mgr = llm_manager()                 # builds from config.json
    answer = mgr.complete([...])
    for delta in mgr.stream_chat([...], 0.2):
        print(delta, end="")
    health = mgr.health()
"""
from __future__ import annotations

import time
from typing import Iterator

from .base import LLMProvider, LLMProviderError
from .config import _keys
from .providers import get, register


class LLMManagerError(RuntimeError):
    pass


class LLMManager:
    """Manages one or more LLM providers with key rotation.

    With a single provider: rotates through ``llm_keys`` on auth errors.
    With multiple providers (ensemble): tries each provider in order on
    failure; ``chat`` returns the first successful answer.
    """

    def __init__(self, providers: list[LLMProvider]):
        self.providers = providers
        self._cursor = 0  # round-robin cursor for key rotation

    @classmethod
    def from_config(cls, cfg: dict | None = None) -> "LLMManager":
        from .. import config as _config

        cfg = cfg or _config.load()

        providers: list[LLMProvider] = []

        # Multi-provider ensemble ("RAG of LLMs")
        raw_providers = cfg.get("llm_providers")
        if raw_providers:
            for p in raw_providers:
                prov_name = p.get("provider") or "openai"
                cls = get(prov_name)
                providers.append(cls({**p, "llm_effort": p.get(
                    "llm_effort", cfg.get("llm_effort"))}))
        else:
            # Single provider — one entry per key for clean rotation
            prov_name = cfg.get("llm_provider") or "openai"
            base_url = cfg.get("llm_base_url") or ""
            model = cfg.get("llm_model") or ""
            key_list = _keys(cfg) or [""]

            cls = get(prov_name)
            for key in key_list:
                providers.append(cls({
                    "provider": prov_name,
                    "base_url": base_url,
                    "model": model,
                    "key": key,
                    "temperature": float(cfg.get("llm_temperature", 0.2)),
                    "top_p": cfg.get("llm_top_p"),
                    # No provider-level default cap: every call site
                    # derives its budget from the model's own limits
                    # (jeeguru.llm.limits); a call that passes None
                    # omits max_tokens and the provider's own maximum
                    # applies.
                    "max_tokens": None,
                    "timeout": int(cfg.get("llm_timeout", 120)),
                    "connect_timeout": int(
                        cfg.get("llm_connect_timeout", 10)
                    ),
                    "read_timeout": int(
                        cfg.get("llm_read_timeout", 60)
                    ),
                    "first_event_timeout": int(
                        cfg.get("llm_first_event_timeout", 15)
                    ),
                    # Retry budget rides along too: the walk path sets
                    # llm_retries=0 + no non-streaming fallback to bound
                    # one generation attempt, and dropping these keys
                    # here silently gave every walk call the chat path's
                    # 3 retries + fallback — attempts multiplied across
                    # walk strategies until the platform/client timeout
                    # killed the generation ("Teacher unavailable").
                    "llm_retries": int(cfg.get("llm_retries", 3)),
                    "llm_no_complete_fallback": bool(
                        cfg.get("llm_no_complete_fallback", False)
                    ),
                    # Effort rides along too (same dropped-key trap).
                    "llm_effort": cfg.get("llm_effort"),
                    # Total stream deadline (walk silent-vanish fix):
                    # same dropped-key trap as retries above.
                    "llm_total_timeout": cfg.get("llm_total_timeout"),
                }))

        if not providers:
            cls = get("openai")
            providers.append(cls({}))

        return LLMManager(providers)

    def configured(self) -> bool:
        return any(p.configured() for p in self.providers)

    def health(self) -> dict:
        """Aggregate health across all providers."""
        results = []
        any_ok = False
        for p in self.providers:
            try:
                h = p.health()
            except Exception as e:  # noqa: BLE001
                h = {"ok": False,
                     "reason": f"{type(e).__name__}: {e}",
                     "model": getattr(p, "model", "?")}
            results.append({"provider": p.name, **h})
            if h.get("ok"):
                any_ok = True
        return {"ok": any_ok, "providers": results}

    def chat(
        self,
        messages: list[dict],
        temperature: float | None = None,
        max_tokens: int | None = None,
        prefer_provider: str | None = None,
    ) -> Iterator[str]:
        """Stream chat, rotating providers on failure.

        Multiple providers: tries each in turn until one yields content.
        Single provider + multiple keys: rotates keys via manager cursor.
        """
        last_err: LLMManagerError | None = None
        order = list(range(len(self.providers)))
        if prefer_provider:
            order.sort(key=lambda i: 0 if self.providers[i].name == prefer_provider else 1)

        for idx in order:
            p = self.providers[idx]
            yielded = False
            try:
                temp = temperature if temperature is not None else float(
                    getattr(p, "temperature", 0.2) or 0.2
                )
                for delta in p.stream_chat(messages, temp, max_tokens):
                    yielded = True
                    yield delta
                if yielded:
                    return  # success — stop trying other providers
            except LLMProviderError as e:
                last_err = LLMManagerError(f"provider {p.name}: {e}")
                if yielded:
                    # Part of this provider's answer already reached the
                    # caller: rotating now would stitch the next
                    # provider's whole answer onto the fragment. Raise
                    # instead — the caller reports the failure honestly
                    # rather than serving a two-headed answer.
                    raise last_err
                continue
            except Exception as e:  # noqa: BLE001
                last_err = LLMManagerError(
                    f"provider {p.name}: {type(e).__name__}: {e}"
                )
                if yielded:
                    raise last_err
                continue

        raise last_err or LLMManagerError("no provider produced output")

    def complete(
        self,
        messages: list[dict],
        temperature: float | None = None,
        max_tokens: int | None = None,
    ) -> str:
        return "".join(self.chat(messages, temperature, max_tokens)).strip()

    # legacy name used by the llm/__init__ shim and older call sites
    stream_chat = chat


# ---------------------------------------------------------------------------
# Module-level singleton (built lazily from config)
_manager: LLMManager | None = None


def llm_manager(cfg: dict | None = None) -> LLMManager:
    global _manager
    if cfg is not None and cfg.get("_byo"):
        # A student's own (BYO) provider rides the request cfg (the ask
        # routes merge it after byo.parse). Build that student's manager
        # fresh and NEVER cache it as the shared singleton — the next
        # request may be another student's, or the server lane's. This
        # one branch routes every generic call site that receives a
        # request cfg onto the student's model: advanced retrieval's
        # sub-calls (query variants, HyDE, CRAG grading/rewrites), the
        # LLM reranker, the agent teacher's CRAG grader and concept-card
        # generation previously built a provider from the merged cfg's
        # placeholder key ("<browser-only>") and silently degraded.
        from . import byo
        return byo.manager(cfg["_byo"], cfg)
    if _manager is None or cfg is not None:
        _manager = LLMManager.from_config(cfg)
    return _manager


def reset_manager() -> None:
    """Clear the cached singleton (mostly for tests)."""
    global _manager
    _manager = None
