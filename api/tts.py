"""Lightweight /api/tts — the Listen voice as its own Vercel function.

Why this exists (the voice study's L1+L2): /api/tts used to be served by
the monolith (app.py -> jeeguru.webapp), so every Listen press paid the
monolith's cold start — copy/download the ~22 MB search index, import the
whole search stack, run a warm-up search — and then paid a brand-new
Supabase Postgres connection to check the login cookie, on EVERY request
(measured floor: ~2.5 s before any synthesis, twice before first sound).
This function imports only jeeguru.speech (pure text work) plus the cloud
store for the session check: no index, no search stack, no warm-up.

The session cookie is an opaque id in the sessions table (it is not a
signed token, so it cannot be verified purely in-process). Instead of a
database trip per request, a session id that checked out is remembered
in-process for _SESSION_TTL seconds (keyed by the id's hash — the id
itself is never stored or logged). A Listen press makes many requests
inside a minute, so they all ride the first check. The check itself is a
read-only expiry lookup; the monolith's routes keep doing the full
current_account check (including its last_seen_at touch) exactly as
before. Worst case of the TTL: a session revoked elsewhere stays good
for THIS read-only voice endpoint for under a minute.

Response contract is identical to webapp.tts_route (same modes, same
JSON, same audio), plus two headers: X-Jeeguru-Tts: lite1 marks that this
function served the request, and audio responses carry X-Tts-Key — the
unit's speech.unit_key, so the browser can file the clip in its
IndexedDB cache under the very key the units payload announced.
"""
import asyncio
import collections
import hashlib
import json
import os
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from jeeguru import speech  # noqa: E402  (pure: re/hashlib only)

VOICE = os.environ.get("JEEGURU_TTS_VOICE", "en-IN-NeerjaNeural")
_SESSION_COOKIE = "jeeguru_session"
_LEGACY_SESSION_COOKIE = "jeerag_session"  # pre-rename, read fallback
_SESSION_TTL = 60.0  # seconds a checked session id is trusted in-process

_session_ok: dict[str, float] = {}  # sha256(session id) -> trust-until
_session_lock = threading.Lock()

# --- audio cache (same discipline as webapp.tts_audio: memory + /tmp) ---
_CACHE_MAX = 24
_cache: collections.OrderedDict[str, bytes] = collections.OrderedDict()
_cache_lock = threading.Lock()


def _cache_dir() -> Path:
    d = Path(tempfile.gettempdir()) / "jeeguru-tts"
    d.mkdir(parents=True, exist_ok=True)
    return d


async def _synth(spoken: str, voice: str, rate: str, pitch: str) -> bytes:
    import edge_tts
    kwargs: dict = {}
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        try:
            import inspect
            if "proxy" in inspect.signature(edge_tts.Communicate).parameters:
                kwargs["proxy"] = proxy
        except Exception:
            pass
    if rate != "+0%":
        kwargs["rate"] = rate
    if pitch != "+0%":
        kwargs["pitch"] = pitch

    async def _one(chunk: str) -> bytes:
        comm = edge_tts.Communicate(chunk, voice, **kwargs)
        buf = bytearray()
        async for piece in comm.stream():
            if piece.get("type") == "audio":
                buf += piece["data"]
        return bytes(buf)

    import re
    parts = re.split(r"(?<=[.!?])\s+", spoken)
    chunks, cur = [], ""
    for part in parts:
        if len(cur) + len(part) + 1 > 900 and cur:
            chunks.append(cur)
            cur = part
        else:
            cur = f"{cur} {part}".strip()
    if cur:
        chunks.append(cur)
    out = b"".join(await asyncio.gather(*(_one(c) for c in chunks)))
    if not out:
        raise RuntimeError("TTS produced no audio")
    return out


def _audio(spoken: str, voice: str, rate: str, pitch: str) -> bytes:
    key = speech.unit_key(voice, rate, pitch, spoken)
    with _cache_lock:
        hit = _cache.get(key)
        if hit:
            _cache.move_to_end(key)
            return hit
    fpath = _cache_dir() / f"{key}.mp3"
    try:
        if fpath.exists() and fpath.stat().st_size > 0:
            data = fpath.read_bytes()
            with _cache_lock:
                _cache[key] = data
            return data
    except Exception:
        pass
    data = asyncio.run(_synth(spoken, voice, rate, pitch))
    with _cache_lock:
        _cache[key] = data
        while len(_cache) > _CACHE_MAX:
            _cache.popitem(last=False)
    try:
        fpath.write_bytes(data)
    except Exception:
        pass
    return data


# --- session gate -----------------------------------------------------------

def _session_state(cookies: dict) -> str:
    """'ok' | 'no' | 'down' | 'local' for the request's session cookie."""
    try:
        import cloud_store
    except Exception:
        return "down"
    try:
        if not cloud_store.configured():
            return "local"  # local install: no accounts, gate stands down
    except Exception:
        return "down"
    sid = cookies.get(_SESSION_COOKIE) or cookies.get(_LEGACY_SESSION_COOKIE)
    if not sid:
        return "no"
    digest = hashlib.sha256(sid.encode()).hexdigest()
    now = time.monotonic()
    with _session_lock:
        until = _session_ok.get(digest, 0.0)
        if until > now:
            return "ok"
        # opportunistic prune so the dict cannot grow unbounded
        for k in [k for k, v in _session_ok.items() if v <= now]:
            _session_ok.pop(k, None)
    try:
        with cloud_store.connect() as con:
            row = con.execute(
                "SELECT 1 AS ok FROM sessions "
                "WHERE id = %s AND expires_at > now()", (sid,)).fetchone()
    except Exception:
        return "down"
    if not row:
        return "no"
    with _session_lock:
        _session_ok[digest] = now + _SESSION_TTL
    return "ok"


# --- WSGI plumbing ------------------------------------------------------------

# Per-instance voice rate limit (audit B): same honest serverless
# shape as jeeguru.ratelimit, kept inline so this function stays lite.
# 180/minute per student — a Listen press fires many unit requests,
# a script gets cut.
_rl_lock = threading.Lock()
_rl_buckets: dict[str, list] = {}


def _rate_ok(identity: str) -> tuple[bool, int]:
    now = time.monotonic()
    with _rl_lock:
        if len(_rl_buckets) > 20000:
            for k in [k for k, v in _rl_buckets.items()
                      if now - v[1] > 3600]:
                del _rl_buckets[k]
        tokens, seen = _rl_buckets.get(identity, (180.0, now))
        tokens = min(180.0, tokens + (now - seen) * 3.0)
        if tokens >= 1.0:
            _rl_buckets[identity] = [tokens - 1.0, now]
            return True, 0
        _rl_buckets[identity] = [tokens, now]
        return False, max(1, int((1.0 - tokens) / 3.0) + 1)


def _respond(start_response, status, body: bytes, ctype: str,
             extra: list | None = None):
    headers = [("Content-Type", ctype),
               ("Content-Length", str(len(body))),
               ("Strict-Transport-Security",
                "max-age=31536000; includeSubDomains"),
               ("X-Content-Type-Options", "nosniff"),
               ("X-Frame-Options", "DENY"),
               ("Referrer-Policy", "strict-origin-when-cross-origin"),
               ("X-Jeeguru-Tts", "lite1")]
    if extra:
        headers.extend(extra)
    start_response(status, headers)
    return [body]


def _json(start_response, status, obj, extra: list | None = None):
    return _respond(start_response, status,
                    json.dumps(obj).encode(), "application/json", extra)


def app(environ, start_response):
    """WSGI entrypoint Vercel loads from api/tts.py (POST /api/tts)."""
    if environ.get("REQUEST_METHOD", "GET") != "POST":
        return _json(start_response, "405 Method Not Allowed",
                     {"error": "POST only"})
    try:
        length = int(environ.get("CONTENT_LENGTH") or 0)
    except (TypeError, ValueError):
        length = 0
    if length > 262_144:
        return _json(start_response, "413 Request Entity Too Large",
                     {"error": "That was too large to send. "
                               "Try a smaller one."})
    raw_body = environ["wsgi.input"].read(length) if length else b""
    try:
        body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
    except Exception:
        return _json(start_response, "400 Bad Request",
                     {"error": "JSON body required"})

    cookies: dict[str, str] = {}
    for part in (environ.get("HTTP_COOKIE") or "").split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            cookies[k.strip()] = v.strip()
    state = _session_state(cookies)
    if state == "down":
        return _json(start_response, "503 Service Unavailable",
                     {"message": "Cloud accounts are not configured "
                                 "on this server."})
    if state == "no":
        return _json(start_response, "401 Unauthorized",
                     {"message": "Sign in first."})

    sid = cookies.get(_SESSION_COOKIE) or cookies.get(_LEGACY_SESSION_COOKIE)
    identity = ("s:" + hashlib.sha256(sid.encode()).hexdigest()[:24]
                if sid else "ip:" + (environ.get("HTTP_X_REAL_IP")
                                     or environ.get("REMOTE_ADDR")
                                     or "0.0.0.0"))
    ok, retry = _rate_ok(identity)
    if not ok:
        msg = ("You're going a little fast — wait a few seconds "
               "and try again.")
        return _json(start_response, "429 Too Many Requests",
                     {"error": msg, "message": msg},
                     extra=[("Retry-After", str(retry))])
    raw = str(body.get("text", ""))
    if not raw.strip():
        return _json(start_response, "400 Bad Request",
                     {"error": "text required"})
    if len(raw) > 30000:
        return _json(start_response, "413 Request Entity Too Large",
                     {"error": "That is too much text to read aloud "
                               "at once."})
    voice = VOICE
    spoken = speech.linearise(raw)
    if not spoken:
        return _json(start_response, "400 Bad Request",
                     {"error": "nothing speakable in that text"})
    mode = str(body.get("mode", "")).lower()
    if mode == "text":
        return _json(start_response, "200 OK",
                     {"ok": True, "text": spoken, "voice": voice})
    if mode == "units":
        units = []
        for u in speech.spoken_units(raw):
            u = dict(u)
            u["key"] = speech.unit_key(voice, u["rate"], u["pitch"],
                                       u["text"])
            units.append(u)
        return _json(start_response, "200 OK",
                     {"ok": True, "voice": voice, "units": units,
                      "texts": [u["text"] for u in units]})
    prosody = speech.UNIT_PROSODY.get(str(body.get("kind", "")), {})
    rate = prosody.get("rate", "+0%")
    pitch = prosody.get("pitch", "+0%")
    try:
        data = _audio(spoken, voice, rate, pitch)
    except Exception as e:
        return _json(start_response, "502 Bad Gateway",
                     {"ok": False,
                      "error": "Voice is unavailable right now. "
                               "Try again in a moment."})
    return _respond(start_response, "200 OK", data, "audio/mpeg",
                    [("Cache-Control", "private, max-age=86400"),
                     ("X-Tts-Key",
                      speech.unit_key(voice, rate, pitch, spoken))])
