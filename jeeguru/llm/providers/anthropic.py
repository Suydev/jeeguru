"""Anthropic LLM provider (Claude models).

Uses the Anthropic Messages API: POST /v1/messages
Supports streaming via text/event-stream SSE.

No hardcoded credentials, models, or URLs — everything from config.
"""
from __future__ import annotations

import json
import re
import time
from http.client import HTTPConnection, HTTPSConnection
from typing import Iterator
from urllib.parse import urlparse

from ..base import (LLMProvider, LLMProviderError,
                    MAX_COMPLETION_BODY_BYTES, MAX_ERROR_BODY_BYTES,
                    read_capped)
from .openai_compat import _set_read_timeout


_DATA_URL_RE = re.compile(r"^data:(image/[\w.+-]+);base64,(.+)$", re.S)


def _convert_content(content):
    """Internal content -> Anthropic content.

    Plain strings pass through untouched. Content-part lists (the
    internal shape the ask path builds when a student attaches images)
    translate part by part: text parts stay text; ``image_url`` parts
    become Anthropic image blocks — base64 source for data URLs, url
    source for http(s) URLs.
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        blocks: list[dict] = []
        for part in content:
            if not isinstance(part, dict):
                continue
            ptype = part.get("type")
            if ptype == "text":
                blocks.append({"type": "text",
                               "text": str(part.get("text", ""))})
            elif ptype == "image_url":
                url = str((part.get("image_url") or {}).get("url", ""))
                m = _DATA_URL_RE.match(url)
                if m:
                    blocks.append({
                        "type": "image",
                        "source": {"type": "base64",
                                   "media_type": m.group(1),
                                   "data": m.group(2)},
                    })
                elif url:
                    blocks.append({
                        "type": "image",
                        "source": {"type": "url", "url": url},
                    })
        return blocks
    return "" if content is None else str(content)


def _split_system(messages: list[dict]) -> tuple[str, list[dict]]:
    system: list[str] = []
    out: list[dict] = []
    for m in messages or []:
        role = m.get("role") or "user"
        text = m.get("content", "")
        if role == "system":
            if text:
                system.append(str(text))
        else:
            out.append({"role": role, "content": _convert_content(text)})
    return "\n\n".join(system).strip(), out


class AnthropicProvider(LLMProvider):
    name = "anthropic"

    def __init__(self, cfg: dict):
        self.cfg = dict(cfg)
        self.base_url = (
            self.cfg.get("base_url")
            or self.cfg.get("llm_base_url")
            or "https://api.anthropic.com"
        ).rstrip("/")
        self.model = (
            self.cfg.get("model")
            or self.cfg.get("llm_model")
            or "claude-3-haiku-20240307"
        )
        self.key = self.cfg.get("key") or self.cfg.get("llm_api_key") or ""
        self.temperature = float(
            self.cfg.get("temperature", self.cfg.get("llm_temperature", 0.2))
        )
        self.top_p = self._num_cfg("top_p", "llm_top_p")
        self.default_max_tokens = self._num_cfg("max_tokens", "llm_max_tokens", int)
        self.timeout = int(self.cfg.get("timeout", self.cfg.get("llm_timeout", 120)))
        self.connect_timeout = int(
            self.cfg.get("connect_timeout", self.cfg.get("llm_connect_timeout", 10))
        )
        self.read_timeout = int(
            self.cfg.get("read_timeout", self.cfg.get("llm_read_timeout", 60))
        )
        self.first_event_timeout = int(
            self.cfg.get(
                "first_event_timeout",
                self.cfg.get("llm_first_event_timeout", 15),
            )
        )
        # Default configured Anthropic uses the public API root and /v1/messages.
        # BYO settings pass a provider base URL whose API style is already the
        # selected one, so they use {base}/messages instead.
        self.byo_paths = bool(self.cfg.get("byo_paths", False))

    def _num_cfg(self, key: str, alt_key: str, cast=float):
        """Read a numeric config value (float/int or None) from either key."""
        raw = self.cfg.get(key, self.cfg.get(alt_key))
        if raw is None or raw == "":
            return None
        try:
            return cast(raw)
        except (TypeError, ValueError):
            return None

    def configured(self) -> bool:
        return bool(self.base_url and self.key and self.model)

    def health(self) -> dict:
        if not self.configured():
            return {
                "ok": False,
                "reason": "no base_url, model, or api_key",
                "model": self.model,
            }
        t0 = time.time()
        try:
            payload = {
                "model": self.model,
                "max_tokens": 8,
                "messages": [{"role": "user", "content": "OK"}],
                "system": "Reply with exactly the word OK.",
            }
            status, data = self._post(payload)
            if status == 200:
                try:
                    obj = json.loads(data)
                    text = (
                        obj.get("content", [{}])[0].get("text", "")
                        if isinstance(obj.get("content"), list)
                        else obj.get("content", "")
                    )
                    return {
                        "ok": True,
                        "ms": int((time.time() - t0) * 1000),
                        "model": self.model,
                        "reply": text[:40],
                    }
                except Exception:
                    return {"ok": True, "ms": int((time.time() - t0) * 1000),
                            "model": self.model}
            return {
                "ok": False,
                "reason": f"HTTP {status}: {data[:200]}",
                "model": self.model,
            }
        except Exception as e:  # noqa: BLE001
            return {"ok": False,
                    "reason": f"{type(e).__name__}: {e}"[:300],
                    "model": self.model}

    def _headers(self) -> dict:
        return {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "x-api-key": self.key,
            "anthropic-version": "2023-06-01",
        }

    def _connect(self, parsed, timeout: int):
        """HTTP or HTTPS connection to the endpoint (supports local gateways)."""
        if parsed.scheme == "http":
            return HTTPConnection(parsed.hostname, parsed.port or 80, timeout=timeout)
        return HTTPSConnection(
            parsed.hostname, parsed.port or 443, timeout=timeout)

    def _messages_path(self) -> str:
        if self.byo_paths:
            parsed_path = urlparse(self.base_url).path.rstrip("/")
            return (parsed_path or "") + "/messages"
        return "/v1/messages"

    def _post(self, payload: dict, timeout: int | None = None) -> tuple[int, str]:
        parsed = urlparse(self.base_url)
        path = self._messages_path()
        body = json.dumps(payload).encode()
        headers = self._headers()
        headers["Content-Length"] = str(len(body))
        conn = self._connect(parsed, self.connect_timeout)
        try:
            conn.request("POST", path, body=body, headers=headers)
            resp = conn.getresponse()
            try:
                resp.fp.sock.settimeout(self.read_timeout)
            except Exception:
                pass
            data = read_capped(resp, MAX_COMPLETION_BODY_BYTES).decode(
                "utf-8", "replace")
            return resp.status, data
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def stream_chat(
        self,
        messages: list[dict],
        temperature: float = 0.2,
        max_tokens: int | None = None,
    ) -> Iterator[str]:
        system, anthropic_messages = _split_system(messages)
        payload = {
            "model": self.model,
            "messages": anthropic_messages,
            "max_tokens": int(max_tokens or self.default_max_tokens or 1024),
            "temperature": temperature,
            "stream": True,
        }
        if system:
            payload["system"] = system
        if self.top_p is not None:
            payload["top_p"] = self.top_p
        # Effort maps to Anthropic's thinking budget; thinking
        # requires temperature 1 and max_tokens above the budget.
        effort = str(self.cfg.get("llm_effort") or "").strip().lower()
        budgets = {"minimal": 1024, "low": 2048, "medium": 8192, "high": 16384, "xhigh": 24576, "max": 32768}
        if effort in budgets:
            budget = budgets[effort]
            payload["thinking"] = {"type": "enabled",
                                   "budget_tokens": budget}
            payload["temperature"] = 1
            payload.pop("top_p", None)
            if payload["max_tokens"] <= budget:
                payload["max_tokens"] = budget + 4096
        headers = self._headers()
        headers["Content-Type"] = "application/json"
        headers["Accept"] = "text/event-stream"

        parsed = urlparse(self.base_url)
        path = self._messages_path()
        body = json.dumps(payload).encode()
        headers["Content-Length"] = str(len(body))

        conn = self._connect(parsed, self.connect_timeout)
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
            yielded_any = False
            with resp:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line:
                        continue
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if first:
                        # First event arrived: the wait is over — from
                        # here each read gets the full read_timeout,
                        # like the sibling providers. (The old code
                        # kept a wall clock from the first event and
                        # killed any stream lasting longer than
                        # first_event_timeout, even while events flowed.)
                        first = False
                        _set_read_timeout(resp, conn, self.read_timeout)
                    if data == "[DONE]":
                        return
                    try:
                        obj = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(obj, dict) and obj.get("type") == "error":
                        err = obj.get("error", {})
                        msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
                        raise LLMProviderError(f"SSE error: {msg}")
                    if obj.get("type") == "content_block_delta":
                        delta = obj.get("delta", {})
                        if delta.get("type") == "text_delta":
                            text = delta.get("text", "")
                            if text:
                                yielded_any = True
                                yield text
                    elif obj.get("type") == "message_delta":
                        pass  # usage info, no content
        except LLMProviderError:
            raise
        except Exception as e:  # noqa: BLE001
            raise LLMProviderError(
                f"stream read error: {type(e).__name__}: {e}"
            ) from e
        finally:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass

        if yielded_any:
            return

        # Fall back to non-streaming with the same key.
        try:
            status, data = self._post({**payload, "stream": False}, self.timeout)
        except Exception as e:  # noqa: BLE001
            raise LLMProviderError(f"{type(e).__name__}: {e}") from e

        if status == 200:
            try:
                obj = json.loads(data)
            except json.JSONDecodeError:
                raise LLMProviderError(
                    f"non-JSON response body: {data.strip()[:200]}")
            content = obj.get("content", [])
            if isinstance(content, list):
                for block in content:
                    if block.get("type") == "text":
                        yield block.get("text", "")
            elif isinstance(content, str):
                yield content
            return
        elif status in (401, 402, 403, 429):
            raise LLMProviderError(f"HTTP {status}: {data[:200]}")
        else:
            raise LLMProviderError(f"HTTP {status}: {data[:200]}")
