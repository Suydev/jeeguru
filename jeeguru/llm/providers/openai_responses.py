"""OpenAI *Responses* API provider — ``POST {base}/responses``.

The third BYO format, alongside ``openai_compat`` (chat completions) and
``anthropic`` (messages). It lives behind the same provider layer and
reuses openai_compat's connection helpers, so there is no parallel
provider stack.

Translation (the risky part, covered by tests/test_byo_adapters.py):

* internal chat messages -> Responses ``input`` items; ``system`` turns
  become the top-level ``instructions`` string, user turns carry
  ``input_text`` content parts and assistant turns ``output_text``.
* streamed ``response.output_text.delta`` events -> plain text deltas,
  the same internal event shape every other provider yields, so the ask
  path and the text marker protocol ride it unchanged.
"""
from __future__ import annotations

import json
from typing import Iterator

from ..base import (LLMProvider, LLMProviderError, MAX_ERROR_BODY_BYTES,
                    read_capped)
from .openai_compat import (
    CONNECT_TIMEOUT,
    FIRST_EVENT_TIMEOUT,
    READ_TIMEOUT,
    _open_connection,
    _post_complete,
    _set_read_timeout,
)


def _as_text(content) -> str:
    """Internal message content as a plain string."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for p in content:
            if isinstance(p, dict):
                parts.append(str(p.get("text", "")))
            else:
                parts.append(str(p))
        return "".join(parts)
    return "" if content is None else str(content)


def _user_parts(content) -> list[dict]:
    """User-turn content -> Responses input parts.

    Plain text becomes one ``input_text`` part. Content-part lists (the
    internal shape the ask path builds when a student attaches images)
    translate part by part: text stays text, ``image_url`` parts become
    ``input_image`` parts carrying the same URL (data URLs included).
    """
    if isinstance(content, list):
        parts: list[dict] = []
        for p in content:
            if not isinstance(p, dict):
                continue
            ptype = p.get("type")
            if ptype == "text":
                parts.append({"type": "input_text",
                              "text": str(p.get("text", ""))})
            elif ptype == "image_url":
                url = str((p.get("image_url") or {}).get("url", ""))
                if url:
                    parts.append({"type": "input_image", "image_url": url})
        if parts:
            return parts
    return [{"type": "input_text", "text": _as_text(content)}]


def to_input_items(messages: list[dict]) -> tuple[str, list[dict]]:
    """Chat messages -> ``(instructions, input items)`` for /responses."""
    instructions: list[str] = []
    items: list[dict] = []
    for m in messages or []:
        role = m.get("role") or "user"
        if role == "system":
            text = _as_text(m.get("content"))
            if text:
                instructions.append(text)
            continue
        if role == "assistant":
            # Assistant turns are text-only in this app; any parts are
            # flattened to their text, as before.
            items.append({"role": role,
                          "content": [{"type": "output_text",
                                       "text": _as_text(m.get("content"))}]})
        else:
            items.append({"role": role,
                          "content": _user_parts(m.get("content"))})
    return "\n\n".join(instructions).strip(), items


def texts_from_output(obj: dict) -> list[str]:
    """Text pieces from a non-streamed Responses body (output items)."""
    out: list[str] = []
    direct = obj.get("output_text")
    if isinstance(direct, str) and direct:
        return [direct]
    if isinstance(direct, list):
        return [str(t) for t in direct if t]
    for item in obj.get("output") or []:
        if not isinstance(item, dict):
            continue
        for block in item.get("content") or []:
            if isinstance(block, dict) and block.get("type") == "output_text":
                text = block.get("text") or ""
                if text:
                    out.append(text)
    return out


class OpenAIResponsesProvider(LLMProvider):
    """OpenAI Responses API (``/responses``) behind the jeeguru provider layer."""

    name = "openai-responses"

    def __init__(self, cfg: dict):
        self.cfg = dict(cfg)
        self.base_url = (
            self.cfg.get("base_url") or self.cfg.get("llm_base_url") or ""
        ).rstrip("/")
        self.model = self.cfg.get("model") or self.cfg.get("llm_model") or ""
        self.key = self.cfg.get("key") or self.cfg.get("llm_api_key") or ""
        self.temperature = float(
            self.cfg.get("temperature", self.cfg.get("llm_temperature", 0.2))
        )
        self.default_max_tokens = self._num_cfg(
            "max_tokens", "llm_max_tokens", int)
        self.timeout = int(
            self.cfg.get("timeout", self.cfg.get("llm_timeout", 120)))
        self.connect_timeout = int(self.cfg.get(
            "connect_timeout",
            self.cfg.get("llm_connect_timeout", CONNECT_TIMEOUT)))
        self.read_timeout = int(self.cfg.get(
            "read_timeout", self.cfg.get("llm_read_timeout", READ_TIMEOUT)))
        self.first_event_timeout = int(self.cfg.get(
            "first_event_timeout",
            self.cfg.get("llm_first_event_timeout", FIRST_EVENT_TIMEOUT)))

    def _num_cfg(self, key: str, alt_key: str, cast=float):
        raw = self.cfg.get(key, self.cfg.get(alt_key))
        if raw is None or raw == "":
            return None
        try:
            return cast(raw)
        except (TypeError, ValueError):
            return None

    # --- wire shape ----------------------------------------------------

    def url(self) -> str:
        base = self.base_url
        return base if base.endswith("/responses") else base + "/responses"

    def headers(self, stream: bool) -> dict:
        h = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream" if stream else "application/json",
        }
        if self.key:
            h["Authorization"] = f"Bearer {self.key}"
        return h

    def payload(self, messages: list[dict], temperature: float,
                max_tokens: int | None, stream: bool) -> dict:
        instructions, items = to_input_items(messages)
        body: dict = {
            "model": self.model,
            "input": items,
            "stream": stream,
            "temperature": temperature,
        }
        if instructions:
            body["instructions"] = instructions
        limit = max_tokens or self.default_max_tokens
        if limit:
            body["max_output_tokens"] = int(limit)
        effort = str(self.cfg.get("llm_effort") or "").strip().lower()
        if effort in ("minimal", "low", "medium", "high", "xhigh", "max"):
            body["reasoning"] = {"effort": "xhigh" if effort == "max" else effort}
        return body

    # --- LLMProvider ---------------------------------------------------

    def configured(self) -> bool:
        return bool(self.base_url and self.model)

    def health(self) -> dict:
        if not self.configured():
            return {"ok": False, "reason": "no base_url or model",
                    "model": self.model}
        try:
            for delta in self.stream_chat(
                    [{"role": "user", "content": "OK"}], 0, 8):
                if delta.strip():
                    return {"ok": True, "model": self.model,
                            "reply": delta[:40]}
            return {"ok": False, "reason": "no content", "model": self.model}
        except Exception as e:  # noqa: BLE001
            return {"ok": False,
                    "reason": f"{type(e).__name__}: {e}"[:300],
                    "model": self.model}

    def stream_chat(
        self,
        messages: list[dict],
        temperature: float = 0.2,
        max_tokens: int | None = None,
    ) -> Iterator[str]:
        url = self.url()
        payload = self.payload(messages, temperature, max_tokens, True)
        headers = dict(self.headers(True))
        body = json.dumps(payload).encode()
        headers["Content-Length"] = str(len(body))

        conn, path, extra = _open_connection(url, self.connect_timeout)
        headers.update(extra)
        yielded_any = False
        try:
            conn.request("POST", path, body=body, headers=headers)
            resp = conn.getresponse()
            _set_read_timeout(
                resp, conn, min(self.read_timeout, self.first_event_timeout))
            status = getattr(resp, "status", 200)
            if status != 200:
                detail = read_capped(
                    resp, MAX_ERROR_BODY_BYTES).decode(
                        "utf-8", "replace")[:200]
                raise LLMProviderError(f"HTTP {status}: {detail}", status)
            first = True
            with resp:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line or not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if first:
                        first = False
                        _set_read_timeout(resp, conn, self.read_timeout)
                    if data == "[DONE]":
                        return
                    try:
                        obj = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(obj, dict):
                        continue
                    etype = obj.get("type") or ""
                    if etype in ("error", "response.failed",
                                 "response.incomplete"):
                        err = obj.get("error") or obj.get("response") or {}
                        msg = (err.get("message") if isinstance(err, dict)
                               else None) or str(err)
                        raise LLMProviderError(f"SSE error: {msg}")
                    if etype == "response.output_text.delta":
                        delta = obj.get("delta") or ""
                        if delta:
                            yielded_any = True
                            yield delta
                    elif etype == "response.completed":
                        if not yielded_any:
                            for text in texts_from_output(
                                    obj.get("response") or {}):
                                yielded_any = True
                                yield text
                        return
        except LLMProviderError:
            raise
        except Exception as e:  # noqa: BLE001
            raise LLMProviderError(
                f"stream read error: {type(e).__name__}: {e}") from e
        finally:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass

        if yielded_any:
            return

        # Upstream accepted the request but streamed nothing: one
        # non-streaming retry with the same key, then an honest error.
        try:
            status, data = _post_complete(
                url, self.headers(False),
                self.payload(messages, temperature, max_tokens, False),
                self.connect_timeout, self.read_timeout)
        except Exception as e:  # noqa: BLE001
            raise LLMProviderError(f"{type(e).__name__}: {e}") from e
        if status != 200:
            raise LLMProviderError(f"HTTP {status}: {data[:200]}", status)
        try:
            obj = json.loads(data)
        except json.JSONDecodeError:
            raise LLMProviderError(
                f"non-JSON response body: {data.strip()[:200]}")
        for text in texts_from_output(obj):
            yield text
