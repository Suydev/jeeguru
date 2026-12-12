"""Bring Your Own Model: per-request provider config + /models listing.

The browser holds the user's base URL, API key, format and model. The key
never reaches Supabase, never reaches a log, and is never cached here.
Each ask request carries that config; this module turns it into a provider
from the existing ``jeeguru.llm`` layer:

    openai-chat       POST {base}/chat/completions   (providers/openai_compat)
    openai-responses  POST {base}/responses          (providers/openai_responses)
    anthropic         POST {base}/messages           (providers/anthropic, byo_paths)

No silent fallback: a complete BYO config yields a manager holding exactly
that one provider, so a 401, a missing model or a bad base URL surfaces as
an honest provider error instead of quietly answering from the default lane.
"""
from __future__ import annotations

import ipaddress
import json
import os
import re
import socket
from urllib.parse import urlparse

from .base import LLMProviderError, MAX_MODELS_BODY_BYTES, read_capped
from .providers import get

FORMATS = ("openai-chat", "openai-responses", "anthropic")
_PROVIDER_FOR = {
    "openai-chat": "openai",
    "openai-responses": "openai-responses",
    "anthropic": "anthropic",
}


class BYOConfigError(ValueError):
    """The client sent a provider config that cannot be used."""


def parse(raw) -> dict | None:
    """Validate a client provider config; ``None`` when absent/incomplete."""
    if not isinstance(raw, dict):
        return None
    base_url = str(raw.get("baseUrl") or "").strip()
    api_key = str(raw.get("apiKey") or "").strip()
    fmt = str(raw.get("format") or "").strip()
    model = str(raw.get("model") or "").strip()
    if not (base_url and api_key and fmt and model):
        return None
    return _checked(base_url, api_key, fmt, model)


def _allow_private_providers() -> bool:
    """Opt-in for installs that are only reachable by their owner: a
    local model server (Ollama & friends) lives on a private address by
    design. Never set on the hosted build — there, a private address in
    a client-supplied URL can only mean the server itself or its
    network, which is exactly the SSRF this check exists to stop."""
    return os.environ.get("JEEGURU_BYO_ALLOW_PRIVATE", "").strip() in (
        "1", "true", "yes")


def _host_ips(host: str) -> list:
    """Every address a hostname can mean right now (literal or DNS)."""
    try:
        return [ipaddress.ip_address(host)]
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError):
        raise BYOConfigError(
            f"provider host {host!r} could not be resolved") from None
    ips = []
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            continue
        if ip not in ips:
            ips.append(ip)
    if not ips:
        raise BYOConfigError(f"provider host {host!r} could not be resolved")
    return ips


def _check_url_safety(parsed) -> None:
    """Refuse base URLs whose fetch would land somewhere a server-side
    request must never go. Shared by the ask path (parse) and the
    /models listing (fetch_models) so the two cannot drift apart."""
    ips = _host_ips(parsed.hostname)
    for ip in ips:
        if (ip.is_link_local or ip.is_multicast or ip.is_reserved
                or ip.is_unspecified):
            raise BYOConfigError(
                "provider base URL points at a blocked address "
                "(link-local, multicast or reserved range)")
    local = all(ip.is_loopback or ip.is_private for ip in ips)
    if not local and parsed.scheme != "https":
        raise BYOConfigError(
            "provider base URL must use https:// — plain http is only "
            "accepted for a provider on your own network")
    if not _allow_private_providers() and any(
            ip.is_loopback or ip.is_private for ip in ips):
        raise BYOConfigError(
            "provider base URL points at a private or loopback address, "
            "which the server will not fetch")


def _checked(base_url: str, api_key: str, fmt: str, model: str = "") -> dict:
    if fmt not in FORMATS:
        raise BYOConfigError(
            f"unknown provider format {fmt!r}; expected one of "
            + ", ".join(FORMATS))
    parsed = urlparse(base_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise BYOConfigError(
            "provider base URL must be an http(s) URL, "
            "e.g. https://api.example.com/v1")
    _check_url_safety(parsed)
    return {"base_url": base_url.rstrip("/"), "api_key": api_key,
            "format": fmt, "model": model}


def label(cfg: dict) -> str:
    """'Which model answered' label. Never includes the key."""
    host = urlparse(cfg["base_url"]).hostname or cfg["base_url"]
    return f"{cfg['model']} ({host})"


def manager(cfg: dict, base_cfg: dict | None = None):
    """An ``LLMManager`` holding ONLY the user's provider (no fallback)."""
    from .manager import LLMManager

    base_cfg = base_cfg or {}
    provider = get(_PROVIDER_FOR[cfg["format"]])({
        "base_url": cfg["base_url"],
        "model": cfg["model"],
        "key": cfg["api_key"],
        "temperature": float(base_cfg.get("llm_temperature", 0.2)),
        # No provider-level default cap: call sites derive the budget
        # from the student's model's own limits (jeeguru.llm.limits).
        "max_tokens": None,
        "connect_timeout": int(base_cfg.get("llm_connect_timeout", 10)),
        "read_timeout": int(base_cfg.get("llm_read_timeout", 60)),
        "first_event_timeout": int(base_cfg.get("llm_first_event_timeout", 15)),
        # One provider, one key: a failure reaches the user, not a retry loop.
        "llm_retries": 0,
        # Only the walk path sets this in its bounded cfg (one streaming
        # attempt, never a second non-streaming POST inside the budget);
        # ask-path cfgs never carry it, so their fallback is unchanged.
        "llm_no_complete_fallback": bool(
            base_cfg.get("llm_no_complete_fallback")),
        "llm_effort": base_cfg.get("llm_effort"),
        "llm_total_timeout": base_cfg.get("llm_total_timeout"),
        "byo_paths": True,
    })
    return LLMManager([provider])


def provider_error(exc: Exception, cfg: dict) -> str:
    """Honest, key-free error naming the provider problem."""
    msg = str(exc).replace(cfg.get("api_key") or "\0", "***")
    low = msg.lower()
    if "401" in msg or "403" in msg or "unauthor" in low or "invalid api key" in low:
        why = "the provider rejected your API key"
    elif "404" in msg or "model" in low and ("not found" in low or "does not exist" in low):
        why = f"the provider does not have model '{cfg['model']}' (or the base URL path is wrong)"
    elif any(s in msg for s in ("ConnectionRefused", "gaierror", "timed out",
                                "Name or service", "OSError", "ConnectionError")):
        why = "the provider base URL could not be reached"
    else:
        why = "the provider returned an error"
    out = f"Your model ({label(cfg)}) failed: {why}. Details: {msg[:240]}"
    if _NON_CHAT_RE.search(cfg.get("model") or ""):
        out += "" if out.endswith(".") else "."
        out += (" Note: this model ID looks like an image, audio or video "
                "model — those cannot answer chat questions. Pick a chat "
                "model in Settings → Model.")
    return out


# Same id patterns the Settings picker hides (web/src/lib/api.ts): a model
# whose ID names a non-chat modality can only fail at ask time.
_NON_CHAT_RE = re.compile(
    r"(image|imagen|dall-e|diffusion|banana|video|sora|veo|kling|audio|"
    r"tts|whisper|music|embed)", re.IGNORECASE)


# --- /models listing --------------------------------------------------------

def models_url(base_url: str) -> str:
    base = base_url.rstrip("/")
    return base if base.endswith("/models") else base + "/models"


def models_headers(fmt: str, api_key: str) -> dict:
    if fmt == "anthropic":
        return {"Accept": "application/json", "x-api-key": api_key,
                "anthropic-version": "2023-06-01"}
    return {"Accept": "application/json",
            "Authorization": f"Bearer {api_key}"}


def parse_models(body) -> list[str]:
    """Model ids from an OpenAI-style ({data:[{id}]}) or Anthropic-style
    ({data:[{id, display_name, type:'model'}], has_more}) listing."""
    if isinstance(body, (str, bytes)):
        try:
            body = json.loads(body)
        except (json.JSONDecodeError, TypeError):
            raise BYOConfigError("provider did not return a JSON model list")
    rows = body.get("data", body.get("models")) if isinstance(body, dict) else body
    if not isinstance(rows, list):
        raise BYOConfigError("provider model list has no 'data' array")
    ids: list[str] = []
    for row in rows:
        mid = row if isinstance(row, str) else (
            (row.get("id") or row.get("name") or "") if isinstance(row, dict) else "")
        mid = str(mid).strip()
        if mid and mid not in ids:
            ids.append(mid)
    return ids


def fetch_models(raw: dict, opener=None) -> list[str]:
    """GET {base}/models with the user's key. No logging, no cache."""
    from .providers.openai_compat import _open_connection

    if not isinstance(raw, dict):
        raise BYOConfigError("JSON object required")
    base_url = str(raw.get("baseUrl") or "").strip()
    api_key = str(raw.get("apiKey") or "").strip()
    if not base_url or not api_key:
        raise BYOConfigError("base URL and API key are required")
    cfg = _checked(base_url, api_key, str(raw.get("format") or "openai-chat"))
    url = models_url(cfg["base_url"])
    conn, path, extra = (opener or _open_connection)(url, 30)
    try:
        conn.request("GET", path,
                     headers={**models_headers(cfg["format"], api_key), **extra})
        resp = conn.getresponse()
        status = resp.status
        data = read_capped(resp, MAX_MODELS_BODY_BYTES).decode("utf-8", "replace")
    except LLMProviderError:
        raise
    except Exception as e:  # noqa: BLE001
        raise LLMProviderError(
            f"could not reach {url}: {type(e).__name__}") from None
    finally:
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass
    if status != 200:
        # No response-body snippet: the body is attacker-controlled text
        # from an arbitrary URL, and quoting it back turns this endpoint
        # into a read-back oracle for whatever the server fetched.
        raise LLMProviderError(
            f"provider returned HTTP {status} for {url}", status)
    return parse_models(data)
