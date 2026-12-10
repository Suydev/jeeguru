"""Abstract base classes for LLM providers.

Defines the provider-agnostic interface that every adapter implements:

    class ProviderAdapter:
        name: str                      # "openai", "anthropic", ...
        configured() -> bool
        health() -> dict               # {ok, reason, model, ms}
        stream_chat(messages, temperature, max_tokens) -> Iterator[str]
        complete(messages, temperature, max_tokens) -> str

Application code never imports a specific provider — it goes through
``LLMManager`` which routes by provider name / model string.
"""
from __future__ import annotations

from typing import Iterator


class LLMProviderError(RuntimeError):
    """Raised by a provider when a request fails."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


# Response-size caps: a completion is bounded by the model's own
# max_tokens, and a /models listing is a few KB of ids — so a body past
# these sizes can only come from a broken or hostile endpoint (a BYO
# base URL is student-controlled, so the server must never trust the
# size of what it answers). Every non-streaming provider read goes
# through read_capped(), so no call site can buffer an unbounded body.
MAX_MODELS_BODY_BYTES = 1_048_576
MAX_COMPLETION_BODY_BYTES = 4_194_304
MAX_ERROR_BODY_BYTES = 4_096


def read_capped(resp, limit: int) -> bytes:
    """Read at most limit+1 bytes; raise when the body is bigger.

    Reads in a loop (a single read() may return short), but never
    buffers more than limit+1 bytes: len(data) > limit proves oversize
    without consuming the rest.
    """
    buf = bytearray()
    while len(buf) <= limit:
        chunk = resp.read(limit + 1 - len(buf))
        if not chunk:
            break
        buf += chunk
    if len(buf) > limit:
        raise LLMProviderError(
            f"provider returned a response larger than {limit} bytes")
    return bytes(buf)


class LLMProvider:
    """Base class for an LLM provider adapter.

    Every provider uses its NATIVE API (OpenAI Responses/Chat Completions,
    Anthropic Messages, etc.) — never a lowest-common-denominator shim.
    """

    name: str = "base"

    # --- Configuration -------------------------------------------------

    def configured(self) -> bool:
        """Return True if this provider has the credentials/endpoint it needs."""
        raise NotImplementedError

    def health(self) -> dict:
        """Cheap liveness check. Returns {ok, reason, model, ms}."""
        raise NotImplementedError

    # --- Generation ----------------------------------------------------

    def stream_chat(
        self,
        messages: list[dict],
        temperature: float = 0.2,
        max_tokens: int | None = None,
    ) -> Iterator[str]:
        """Yield content deltas from a streaming endpoint."""
        raise NotImplementedError

    def complete(
        self,
        messages: list[dict],
        temperature: float = 0.1,
        max_tokens: int | None = None,
    ) -> str:
        """Non-streaming completion (default drains stream_chat).

        ``max_tokens=None`` sends no cap: the provider's own maximum
        applies (budgets are derived per call site, jeeguru.llm.limits).
        """
        return "".join(self.stream_chat(messages, temperature, max_tokens)).strip()
