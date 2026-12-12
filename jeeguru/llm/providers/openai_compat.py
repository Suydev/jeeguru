"""OpenAI-compatible LLM provider.

Covers: OpenAI API, opencode2api (OpenCode Zen), Groq, Together, local
llama.cpp servers, and any endpoint speaking
``POST /v1/chat/completions`` with SSE streaming.

No hardcoded credentials, models, or URLs — everything comes from config.
Uses the native /v1/chat/completions endpoint for every provider.
"""
from __future__ import annotations

import base64
import json
import time
from http.client import HTTPConnection, HTTPSConnection
from typing import Iterator
from urllib.parse import urlparse
from urllib.request import getproxies, proxy_bypass

from ..base import (LLMProvider, LLMProviderError, MAX_COMPLETION_BODY_BYTES,
                    read_capped)


# ---- timeouts (configurable per-request via manager config) ----------------
CONNECT_TIMEOUT = 10
READ_TIMEOUT = 60
FIRST_EVENT_TIMEOUT = 15  # upstreams that accept but send no SSE events


def _proxy_for(parsed) -> str:
    """Proxy URL for the target from the standard *_PROXY environment.

    Honours http_proxy/https_proxy in either case, the all_proxy
    fallback, and the no_proxy bypass list. Returns '' when the target
    should be reached directly — including when no proxy is configured.
    """
    try:
        if proxy_bypass(parsed.hostname or ""):
            return ""
    except Exception:
        pass
    proxies = getproxies()
    return proxies.get(parsed.scheme) or proxies.get("all") or ""


def _proxy_auth(p) -> dict:
    """Proxy-Authorization header for a credentialed proxy URL."""
    if p.username:
        cred = base64.b64encode(
            f"{p.username}:{p.password or ''}".encode()).decode()
        return {"Proxy-Authorization": f"Basic {cred}"}
    return {}


def _open_connection(url: str, timeout: int):
    """Open a connection to ``url``'s origin, via the env proxy if any.

    Returns ``(connection, request_target, extra_headers)``. HTTPS goes
    through a CONNECT tunnel, so its request target stays origin-form;
    plain HTTP through a proxy needs the absolute URI as the target and
    any proxy credentials as a header. With no proxy configured this is
    exactly the direct connection it replaces.
    """
    parsed = urlparse(url)
    scheme = parsed.scheme or "http"
    host = parsed.hostname
    port = parsed.port or (443 if scheme == "https" else 80)
    path = parsed.path + ("?" + parsed.query if parsed.query else "")
    proxy = _proxy_for(parsed)
    if not proxy:
        cls = HTTPSConnection if scheme == "https" else HTTPConnection
        return cls(host, port, timeout=timeout), path, {}
    p = urlparse(proxy if "://" in proxy else f"http://{proxy}")
    if scheme == "https":
        conn = HTTPSConnection(p.hostname, p.port or 3128, timeout=timeout)
        conn.set_tunnel(host, port, headers=_proxy_auth(p))
        return conn, path, {}
    conn = HTTPConnection(p.hostname, p.port or 3128, timeout=timeout)
    return conn, url, _proxy_auth(p)


def _set_read_timeout(resp, conn, read_timeout) -> None:
    """Apply read_timeout to the socket the response actually reads from.

    Keep-alive responses read through conn.sock; when the response will close,
    http.client detaches the socket (conn.sock is None) and it lives only at
    resp.fp.raw._sock. Until this helper, neither was set and every read ran on
    connect_timeout.
    """
    for sock in (getattr(conn, "sock", None),
                 getattr(getattr(resp.fp, "raw", None), "_sock", None)):
        if sock is not None:
            try:
                sock.settimeout(read_timeout)
            except Exception:  # noqa: BLE001
                pass


def _post_streaming(url: str, headers: dict, payload: dict,
                    connect_timeout: int, read_timeout: int,
                    first_event_timeout: int):
    """POST JSON; return (http.client response, connection). Sets per-read timeout."""
    body = json.dumps(payload).encode()
    headers = dict(headers)
    headers["Content-Length"] = str(len(body))

    conn, path, extra = _open_connection(url, connect_timeout)
    headers.update(extra)
    try:
        conn.request("POST", path, body=body, headers=headers)
        resp = conn.getresponse()
        if resp.status >= 400:
            # An error status (429 quota, 401 key, ...) arrives as a JSON
            # body, not SSE. Without this check the stream loop skipped
            # every non-data line and reported only "stream ended
            # without content" — the real reason never reached the
            # error log, and quota failures looked like lane deaths.
            try:
                detail = read_capped(resp, MAX_COMPLETION_BODY_BYTES).decode(
                    "utf-8", "replace")[:200]
            except Exception:
                detail = ""
            raise LLMProviderError(f"HTTP {resp.status}: {detail}")
        # Before the first SSE data event, use the shorter first-event budget.
        # After that, stream_chat switches the socket to read_timeout.
        _set_read_timeout(resp, conn, min(read_timeout, first_event_timeout))
        return resp, conn
    except Exception:
        try:
            conn.close()
        except Exception:
            pass
        raise


def _post_complete(url: str, headers: dict, payload: dict,
                   connect_timeout: int, read_timeout: int) -> tuple[int, str]:
    """Non-streaming POST; return (status, body_text)."""
    body = json.dumps(payload).encode()
    headers = dict(headers)
    headers["Content-Length"] = str(len(body))
    conn, path, extra = _open_connection(url, connect_timeout)
    headers.update(extra)
    try:
        conn.request("POST", path, body=body, headers=headers)
        resp = conn.getresponse()
        _set_read_timeout(resp, conn, read_timeout)
        data = read_capped(resp, MAX_COMPLETION_BODY_BYTES).decode(
            "utf-8", "replace")
        return resp.status, data
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _should_rotate(status: int) -> bool:
    return status in (401, 402, 403, 429)


def _retry_delay(attempt: int, base: float = 1.0, cap: float = 30.0) -> float:
    """Exponential backoff with jitter: base * 2^attempt + jitter."""
    import random
    delay = min(base * (2 ** attempt), cap)
    return delay + random.uniform(0, 0.5 * delay)


class OpenAICompatibleProvider(LLMProvider):
    """OpenAI-compatible provider: OpenAI, opencode2api, Groq, Together,
    local llama.cpp servers, anything speaking /v1/chat/completions + SSE."""

    name = "openai"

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
        self.top_p = self._num_cfg("top_p", "llm_top_p")
        self.default_max_tokens = self._num_cfg("max_tokens", "llm_max_tokens", int)
        self.timeout = int(
            self.cfg.get("timeout", self.cfg.get("llm_timeout", 120))
        )
        self.connect_timeout = int(
            self.cfg.get(
                "connect_timeout",
                self.cfg.get("llm_connect_timeout", CONNECT_TIMEOUT),
            )
        )
        self.read_timeout = int(
            self.cfg.get("read_timeout", self.cfg.get("llm_read_timeout", READ_TIMEOUT))
        )
        self.first_event_timeout = int(
            self.cfg.get(
                "first_event_timeout",
                self.cfg.get("llm_first_event_timeout", FIRST_EVENT_TIMEOUT),
            )
        )

        self.no_complete_fallback = bool(
            self.cfg.get('no_complete_fallback', self.cfg.get('llm_no_complete_fallback', False))
        )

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
        return bool(self.base_url and self.model)

    def health(self) -> dict:
        if not self.configured():
            return {
                "ok": False,
                "reason": "no base_url or model",
                "model": self.model,
            }
        t0 = time.time()
        try:
            for delta in self.stream_chat(
                [{"role": "user", "content": "OK"}], 0, 8
            ):
                if delta.strip():
                    return {
                        "ok": True,
                        "ms": int((time.time() - t0) * 1000),
                        "model": self.model,
                        "reply": delta[:40],
                    }
            return {"ok": False, "reason": "no content", "model": self.model}
        except LLMProviderError as e:
            return {"ok": False,
                    "reason": f"{type(e).__name__}: {e}"[:300],
                    "model": self.model}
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
        url = self.base_url
        if not url.endswith("/chat/completions"):
            url = url + "/chat/completions"
        payload = {
            "model": self.model,
            "messages": messages,
            "stream": True,
            "temperature": temperature,
        }
        if max_tokens:
            payload["max_tokens"] = int(max_tokens)
        elif self.default_max_tokens:
            payload["max_tokens"] = int(self.default_max_tokens)
        if self.top_p is not None:
            payload["top_p"] = self.top_p
        # Effort (Suyash, 2026-12-10): the student's chosen thinking
        # level rides the call in the provider's own field —
        # OpenRouter's reasoning.effort, OpenAI-style reasoning_effort
        # elsewhere. Absent/"auto" sends nothing (provider default).
        effort = str(self.cfg.get("llm_effort") or "").strip().lower()
        if effort in ("minimal", "low", "medium", "high", "xhigh", "max"):
            if "openrouter.ai" in (self.base_url or "").lower():
                payload["reasoning"] = {"effort": effort}
            else:
                # OpenAI-style field tops out at high on most models.
                payload["reasoning_effort"] = (
                    "high" if effort in ("xhigh", "max") else effort)
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if self.key:
            headers["Authorization"] = f"Bearer {self.key}"
        # OpenRouter attribution headers (harmless elsewhere)
        if "openrouter.ai" in (self.base_url or "").lower():
            headers["HTTP-Referer"] = "http://127.0.0.1:8613"
            headers["X-Title"] = "JEE Guru"

        last_err: LLMProviderError | None = None
        max_retries = int(self.cfg.get("llm_retries", 3))
        for attempt in range(max_retries + 1):
            try:
                resp, conn = _post_streaming(
                    url, headers, payload,
                    self.connect_timeout, self.read_timeout,
                    self.first_event_timeout,
                )
            except Exception as e:
                last_err = LLMProviderError(f"{type(e).__name__}: {e}")
                if attempt < max_retries:
                    delay = _retry_delay(attempt)
                    time.sleep(delay)
                    continue
                raise last_err

            first_event_time = None
            _total_deadline = None
            _tt = self.cfg.get('llm_total_timeout') or self.cfg.get('total_timeout')
            if _tt:
                try: _total_deadline = time.monotonic() + float(_tt)
                except (TypeError, ValueError): _total_deadline = None
            yielded_any = False
            clean_done = False
            try:
                with resp:
                    for raw in resp:
                        if _total_deadline is not None and time.monotonic() >= _total_deadline:
                            raise LLMProviderError('total stream timeout: generation exceeded its time budget')
                        line = raw.decode("utf-8", "replace").strip()
                        if not line:
                            continue
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if first_event_time is None:
                            first_event_time = time.time()
                            _set_read_timeout(resp, conn, self.read_timeout)
                        if data == "[DONE]":
                            clean_done = True
                            break
                        if data.startswith("{") and data.endswith("}"):
                            try:
                                obj = json.loads(data)
                            except json.JSONDecodeError:
                                continue
                            if isinstance(obj, dict) and obj.get("error"):
                                err = obj["error"]
                                msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
                                raise LLMProviderError(f"SSE error: {msg}")
                            for ch in obj.get("choices") or []:
                                delta = (ch.get("delta") or {}).get("content")
                                if delta:
                                    yielded_any = True
                                    yield delta
                        elif data:
                            # A non-JSON body is a provider fault (e.g. a
                            # gateway error page), never answer text: raise
                            # so the student gets the honest error state
                            # instead of raw fault text as the "answer".
                            raise LLMProviderError(
                                f"non-JSON response body: {data[:200]}")
                    if clean_done and yielded_any:
                        return
                    # Clean [DONE] with no content (2026-12-10 live:
                    # reasoning-heavy lane spent the turn thinking and
                    # emitted nothing, ~31 s, student saw failure then
                    # Retry worked). That is a retryable empty, never a
                    # finished answer: fall through to the silent retry.
                    last_err = last_err or LLMProviderError(
                        'stream ended without content')
            except LLMProviderError as e:
                if yielded_any:
                    raise
                last_err = e
            except Exception as e:  # noqa: BLE001
                last_err = LLMProviderError(
                    f"stream read error: {type(e).__name__}: {e}"
                )

            if yielded_any:
                return

            # Silent retry before the student sees failure: up to two
            # extra attempts when nothing was yielded (empty reasoning
            # turn, SSE error, dropped stream). The walk path sets
            # llm_retries=0, so its single-attempt budget is unchanged.
            if attempt < min(max_retries, 2):
                time.sleep(0.5)
                continue
            if self.no_complete_fallback:
                # One bounded streaming attempt per try (walk path): never
                # double the budget with a non-streaming re-POST.
                last_err = last_err or LLMProviderError('stream ended without content')
                if attempt < max_retries:
                    time.sleep(_retry_delay(attempt))
                    continue
                raise last_err

            # Non-streaming fallback with the same key.
            complete_payload = dict(payload)
            complete_payload["stream"] = False
            try:
                status, data = _post_complete(
                    url, headers, complete_payload,
                    self.connect_timeout, self.read_timeout
                )
            except Exception as e:
                last_err = LLMProviderError(f"{type(e).__name__}: {e}")
                if attempt < max_retries:
                    delay = _retry_delay(attempt)
                    time.sleep(delay)
                    continue
                raise last_err

            if status == 200:
                try:
                    obj = json.loads(data)
                except json.JSONDecodeError:
                    raise LLMProviderError(
                        f"non-JSON response body: {data.strip()[:200]}")
                got = False
                for ch in obj.get("choices") or []:
                    delta = (
                        (ch.get("delta") or {}).get("content")
                        or (ch.get("message") or {}).get("content")
                        or ""
                    )
                    if delta:
                        got = True
                        yield delta
                if got:
                    return
                last_err = LLMProviderError(
                    'empty completion (no content)')
                if attempt < min(max_retries, 2):
                    time.sleep(0.5)
                    continue
                raise last_err
            elif status in (401, 402, 403, 429):
                last_err = LLMProviderError(f"HTTP {status}: {data[:200]}")
                if attempt < max_retries:
                    delay = _retry_delay(attempt)
                    time.sleep(delay)
                    continue
                raise last_err
            else:
                last_err = LLMProviderError(f"HTTP {status}: {data[:200]}")
                if attempt < max_retries:
                    delay = _retry_delay(attempt)
                    time.sleep(delay)
                    continue
                raise last_err

        raise last_err or LLMProviderError("no provider produced output")
