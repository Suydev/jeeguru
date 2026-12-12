"""Localhost web chat UI over the notes RAG. Run: python -m jeeguru.webapp"""
import asyncio
import base64
import collections
import hashlib
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

from . import __version__
from . import config, retrieve, advanced_retrieve, speech
from . import guardrail, ratelimit

STATIC = Path(__file__).parent / "static"
DATA_DIR = Path(config.load()["data_dir"])
mimetypes.add_type("application/manifest+json", ".webmanifest")

_STARTED = time.time()

# --- rendered PDF pages: bounded in-memory LRU (never touches disk) ----------
PAGE_DPI = 120
PAGE_CACHE_MAX = 50
_page_cache = collections.OrderedDict()
_page_lock = threading.Lock()

# --- query result cache (exact-match layer, TTL 24h) ------------------------
# Research (RAG-Cache, GPTCache): multi-layer cache with exact match first,
# then semantic match. We implement the exact-match layer (no embeddings).
# Hit rates for internal-doc QA: 15-30%. TTL 24h for factual content.
QUERY_CACHE_TTL = 86400  # 24 hours
QUERY_CACHE_MAX = 500
_query_cache = collections.OrderedDict()  # key -> (timestamp, result)
_query_cache_lock = threading.Lock()


def _query_cache_key(question: str, kind: str | None) -> str:
    """Normalized cache key for a query."""
    import re as _re
    norm = _re.sub(r"\s+", " ", question.strip().lower())
    norm = _re.sub(r"[^\w\s]", "", norm)
    return f"{kind or 'all'}:{norm}"


def _query_cache_get(key: str) -> dict | None:
    """Return cached result if present and not expired."""
    with _query_cache_lock:
        entry = _query_cache.get(key)
        if entry is None:
            return None
        ts, result = entry
        if time.time() - ts > QUERY_CACHE_TTL:
            _query_cache.pop(key, None)
            return None
        _query_cache.move_to_end(key)
        return result


def _query_cache_put(key: str, result: dict) -> None:
    """Store a query result in the cache."""
    with _query_cache_lock:
        _query_cache[key] = (time.time(), result)
        while len(_query_cache) > QUERY_CACHE_MAX:
            _query_cache.popitem(last=False)


# --- full-answer cache (exact match, TTL 24h, disk-persisted) --------------
# A repeated identical first-turn question (same normalised wording, mode
# and scope) skips BOTH retrieval and generation: the stored retrieval
# payload and the finished answer text are replayed verbatim. Only
# successful generations with no conversation history are cached —
# history-shaped answers depend on the thread and are never reused.
# Entries persist as one JSON file per key under the data dir — which on
# the hosted deployment lives in /tmp, so a warm serverless instance
# hits them too, and test rigs with their own data dir stay isolated.
ANSWER_CACHE_TTL = QUERY_CACHE_TTL  # 24h, same horizon as the retrieval layer
ANSWER_CACHE_MAX = 60                # in-memory entries
ANSWER_CACHE_FILES_MAX = 200         # on-disk entries
_answer_cache = collections.OrderedDict()  # key -> (timestamp, payload)
_answer_cache_lock = threading.Lock()


def _answer_cache_dir() -> Path:
    d = DATA_DIR / "answer-cache"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _answer_cache_clear() -> None:
    """Drop every cached answer (memory + disk). Used by tests."""
    with _answer_cache_lock:
        _answer_cache.clear()
    try:
        for f in _answer_cache_dir().glob("*.json"):
            f.unlink(missing_ok=True)
    except Exception:
        pass


def answer_cache_key(question: str, mode: str | None, kind: str | None, effort: str | None = None) -> str:
    """Normalised (question, mode, scope) key: wording variants that
    normalise identically (case / spacing / punctuation) share an entry."""
    norm = re.sub(r"\s+", " ", str(question).strip().lower())
    norm = re.sub(r"[^\w\s]", "", norm)
    raw = f"{mode or 'auto'}\x00{kind or ''}\x00{effort or 'auto'}\x00{norm}"
    return hashlib.sha256(raw.encode()).hexdigest()


def _answer_cache_get(key: str) -> dict | None:
    """Return the cached {ctx, answer} payload, or None on miss/expiry."""
    now = time.time()
    with _answer_cache_lock:
        entry = _answer_cache.get(key)
        if entry is not None:
            ts, payload = entry
            if now - ts <= ANSWER_CACHE_TTL:
                _answer_cache.move_to_end(key)
                _metrics_inc("cache_hits")
                return payload
            _answer_cache.pop(key, None)
    # cold memory (fresh instance) — fall back to the disk copy
    try:
        fpath = _answer_cache_dir() / f"{key}.json"
        if fpath.exists():
            doc = json.loads(fpath.read_text())
            if now - float(doc.get("ts", 0)) <= ANSWER_CACHE_TTL:
                payload = doc["payload"]
                with _answer_cache_lock:
                    _answer_cache[key] = (float(doc["ts"]), payload)
                _metrics_inc("cache_hits")
                return payload
            fpath.unlink(missing_ok=True)
    except Exception:
        pass
    _metrics_inc("cache_misses")
    return None


def _answer_cache_put(key: str, payload: dict) -> None:
    """Store {ctx, answer} in memory and (best-effort) under /tmp."""
    ts = time.time()
    with _answer_cache_lock:
        _answer_cache[key] = (ts, payload)
        while len(_answer_cache) > ANSWER_CACHE_MAX:
            _answer_cache.popitem(last=False)
    try:
        d = _answer_cache_dir()
        (d / f"{key}.json").write_text(
            json.dumps({"ts": ts, "payload": payload}, default=str))
        files = sorted(d.glob("*.json"), key=lambda p: p.stat().st_mtime)
        for old in files[: max(0, len(files) - ANSWER_CACHE_FILES_MAX)]:
            old.unlink(missing_ok=True)
    except Exception:
        pass


def _cached_ctx(hit: dict) -> dict:
    """The stored retrieval payload, adjusted for replay: the lookup was
    ~free, and the method line says the answer came from the cache."""
    ctx = dict(hit["ctx"])
    ctx["elapsed_ms"] = 0
    if ctx.get("method") and "(cached)" not in str(ctx["method"]):
        ctx["method"] = f"{ctx['method']} (cached)"
    return ctx


# --- Metrics / observability ------------------------------------------------
# Counters and timers for observability. These are in-memory only and reset
# on restart; for production they should be pushed to Prometheus/Promscale.
_METRICS = {
    "requests_total": 0,
    "requests_errors": 0,
    "llm_requests_total": 0,
    "llm_requests_errors": 0,
    "llm_latency_ms": [],
    "retrieval_latency_ms": [],
    "cache_hits": 0,
    "cache_misses": 0,
}
_metrics_lock = threading.Lock()


def _apply_effort(cfg: dict, body: dict) -> dict:
    """Student-chosen thinking level (composer effort chip) into the
    per-request llm config. Only the provider's real levels pass;
    anything else (incl. "auto") leaves the provider default."""
    effort = str(body.get("effort") or "").strip().lower()
    if effort in ("minimal", "low", "medium", "high", "xhigh", "max"):
        return {**cfg, "llm_effort": effort}
    return cfg

def _metrics_inc(key: str, value: float = 1.0) -> None:
    with _metrics_lock:
        if key in ("requests_total", "requests_errors", "llm_requests_total", "llm_requests_errors",
                   "cache_hits", "cache_misses"):
            _METRICS[key] += value
        elif key in ("llm_latency_ms", "retrieval_latency_ms"):
            _METRICS[key].append(value)
            # keep only last 1000 samples
            if len(_METRICS[key]) > 1000:
                _METRICS[key] = _METRICS[key][-1000:]


def metrics_snapshot() -> dict:
    with _metrics_lock:
        llm_lat = _METRICS["llm_latency_ms"]
        ret_lat = _METRICS["retrieval_latency_ms"]
        def pct(vals, p):
            if not vals:
                return 0
            s = sorted(vals)
            idx = int(p * (len(s) - 1))
            return s[idx]
        total_req = _METRICS["requests_total"]
        err_req = _METRICS["requests_errors"]
        total_llm = _METRICS["llm_requests_total"]
        err_llm = _METRICS["llm_requests_errors"]
        cache_hits = _METRICS["cache_hits"]
        cache_misses = _METRICS["cache_misses"]
        cache_total = cache_hits + cache_misses
        return {
            "requests_total": total_req,
            "requests_errors": err_req,
            "error_rate": round(err_req / total_req, 4) if total_req else 0.0,
            "llm_requests_total": total_llm,
            "llm_requests_errors": err_llm,
            "llm_error_rate": round(err_llm / total_llm, 4) if total_llm else 0.0,
            "llm_latency_ms": {
                "p50": pct(llm_lat, 0.5),
                "p95": pct(llm_lat, 0.95),
                "p99": pct(llm_lat, 0.99),
                "mean": round(sum(llm_lat) / len(llm_lat), 2) if llm_lat else 0,
            },
            "retrieval_latency_ms": {
                "p50": pct(ret_lat, 0.5),
                "p95": pct(ret_lat, 0.95),
                "p99": pct(ret_lat, 0.99),
                "mean": round(sum(ret_lat) / len(ret_lat), 2) if ret_lat else 0,
            },
            "cache": {
                "hits": cache_hits,
                "misses": cache_misses,
                "hit_rate": round(cache_hits / cache_total, 4) if cache_total else 0.0,
            },
        }


def pdf_path_for(name):
    """Resolve an indexed PDF by file name (absolute path, else notes_dir).

    Hosted builds carry no corpus on disk, so as a last resort the PDF is
    fetched on demand from the public repo and cached (see _fetch_repo_pdf)
    — page images then render for notes and papers alike."""
    con = retrieve.connect()
    row = con.execute("SELECT path FROM files WHERE file=?", (name,)).fetchone()
    con.close()
    if row and row["path"]:
        p = Path(row["path"])
        if p.exists():
            return p
    p = Path(config.load()["notes_dir"]) / name
    if p.exists():
        return p
    return _fetch_repo_pdf(name)


# --- on-demand PDF fetch ----------------------------------------------------
# The corpus PDFs are public in the GitHub repo (notes/, papers/). When a
# page image is requested for a file that isn't on local disk, fetch just
# that one PDF, cache it under the data dir (/tmp on the hosted build, so
# the cache is per warm instance), and render from the cache thereafter.
# Failures are negatively cached for one minute so a missing file
# doesn't trigger a download attempt on every page view — and no
# longer, so a brief upstream throttle can't stretch into a long
# "page unavailable" for students.
_REPO_RAW = "https://raw.githubusercontent.com/Suydev/jeeguru/master"
_REPO_CDN = "https://cdn.jsdelivr.net/gh/Suydev/jeeguru@master"
_PDF_CACHE_MAX_BYTES = 350 * 1024 * 1024
_PDF_FETCH_FAIL_TTL = 60  # seconds
_PDF_FETCH_RETRY_PAUSE = 2  # seconds before the single retry
_pdf_fetch_locks: dict[str, threading.Lock] = {}
_pdf_fetch_locks_guard = threading.Lock()
_pdf_fetch_failed: dict[str, float] = {}


def _pdf_cache_dir() -> Path:
    d = DATA_DIR / "pdf-cache"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _repo_candidates(name: str, kind: str | None) -> list[str]:
    """Repo-relative paths a corpus file can live at, most likely first."""
    enc = quote(name)
    if kind == "notes":
        return [f"notes/{enc}"]
    if kind == "pyq":
        out = [f"papers/jee-main/{enc}"]
        m = re.search(r"(20\d{2})", name)
        if m:
            out.append(f"papers/jee-adv/{m.group(1)}/{enc}")
        out += [f"papers/jee-adv/Books/{enc}", f"papers/jee-adv/{enc}",
                f"papers/{enc}"]
        return out
    out = [f"notes/{enc}", f"papers/jee-main/{enc}"]
    m = re.search(r"(20\d{2})", name)
    if m:
        out.append(f"papers/jee-adv/{m.group(1)}/{enc}")
    out += [f"papers/jee-adv/Books/{enc}", f"papers/jee-adv/keys/{enc}",
            f"papers/jee-adv/{enc}", f"papers/{enc}"]
    return out


def _pdf_cache_evict() -> None:
    try:
        files = sorted((p for p in _pdf_cache_dir().glob("*.pdf")),
                       key=lambda p: p.stat().st_mtime)
        total = sum(p.stat().st_size for p in files)
        for p in files:
            if total <= _PDF_CACHE_MAX_BYTES:
                break
            total -= p.stat().st_size
            p.unlink(missing_ok=True)
    except Exception:
        pass


def _fetch_repo_pdf(name: str):
    """Download one corpus PDF from the public repo into the local cache.

    Returns the cached Path, or None when no candidate URL serves a valid
    PDF. Concurrent requests for the same file share one download."""
    if not name or "/" in name or "\\" in name:
        return None
    dest = _pdf_cache_dir() / name
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    failed_at = _pdf_fetch_failed.get(name)
    if failed_at and time.time() - failed_at < _PDF_FETCH_FAIL_TTL:
        return None
    with _pdf_fetch_locks_guard:
        lock = _pdf_fetch_locks.setdefault(name, threading.Lock())
    with lock:
        if dest.exists() and dest.stat().st_size > 0:
            return dest
        kind = None
        try:
            con = retrieve.connect()
            row = con.execute("SELECT kind FROM files WHERE file=?",
                              (name,)).fetchone()
            con.close()
            kind = row["kind"] if row else None
        except Exception:
            pass
        import urllib.request
        # One automatic retry after a short pause: a seconds-long
        # upstream throttle (fast 404s from a shared connection) must
        # not be recorded as a failure the student then waits out.
        for attempt in range(2):
            if attempt:
                time.sleep(_PDF_FETCH_RETRY_PAUSE)
            for rel in _repo_candidates(name, kind):
                for base in (_REPO_RAW, _REPO_CDN):
                    tmp = None
                    try:
                        req = urllib.request.Request(
                            f"{base}/{rel}",
                            headers={"User-Agent": "jeeguru-page-renderer"})
                        with urllib.request.urlopen(req, timeout=60) as resp:
                            head = resp.read(5)
                            if head != b"%PDF-":
                                continue
                            tmp = dest.with_name(dest.name + ".part")
                            with open(tmp, "wb") as fh:
                                fh.write(head)
                                shutil.copyfileobj(resp, fh, 1024 * 256)
                        tmp.replace(dest)
                        _pdf_cache_evict()
                        return dest
                    except Exception:
                        if tmp is not None:
                            tmp.unlink(missing_ok=True)
                        continue
        _pdf_fetch_failed[name] = time.time()
        return None


def render_page(name, page, dpi=PAGE_DPI):
    """PNG bytes of a 1-based page, cached in RAM (max PAGE_CACHE_MAX pages)."""
    key = (name, page, dpi)
    with _page_lock:
        hit = _page_cache.get(key)
        if hit is not None:
            _page_cache.move_to_end(key)
            return hit
    pdf = pdf_path_for(name)
    if not pdf:
        return None
    import fitz
    with fitz.open(pdf) as doc:
        if not (1 <= page <= doc.page_count):
            return None
        pix = doc[page - 1].get_pixmap(dpi=dpi, colorspace=fitz.csRGB)
        png = pix.tobytes("png")
    with _page_lock:
        _page_cache[key] = png
        while len(_page_cache) > PAGE_CACHE_MAX:
            _page_cache.popitem(last=False)
    return png

def _load_agent_prompt() -> str:
    """Single source of truth for the teacher system prompt."""
    return Path(__file__).with_name("agent_prompt.md").read_text(encoding="utf-8").strip()


SYSTEM_PROMPT = _load_agent_prompt()


def sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n".encode()


def _sse_heartbeat(wfile, lock, stop, interval=5.0, max_seconds=290.0):
    """Keep a long SSE stream alive while the model thinks.

    Walk generation takes ~2 minutes with long silences between stage
    events; browsers and proxies drop idle streams ("error decoding
    response body" in the client error log, 2026-12-10), killing a walk
    that was generating fine server-side. An SSE comment line every
    ``interval`` seconds carries no event — both client parsers ignore
    blocks without data lines — but keeps bytes flowing. Writes share
    ``lock`` with the route's own send() so frames never interleave.
    The thread ends on ``stop``, on a failed write (client gone), or
    after ``max_seconds`` (past the function limit either way).
    """
    deadline = time.time() + max_seconds
    while not stop.wait(interval):
        if time.time() > deadline:
            return
        try:
            with lock:
                wfile.write(b": ping\n\n")
                wfile.flush()
        except Exception:
            return


# --- text-to-speech (Edge neural voices via edge-tts) ------------------------
# Answers are linearised by jeeguru.speech before synthesis, so formulas are
# spoken as English, never as raw TeX. Audio is cached by (voice, text) hash
# in memory and under the system temp dir, so repeat plays are instant —
# including across warm serverless instances that share /tmp.
_TTS_CACHE_MAX = 24
_tts_cache = collections.OrderedDict()  # key -> mp3 bytes
_tts_lock = threading.Lock()
_TTS_CHUNK = 900  # chars per synthesis request; sentence-aligned


def _tts_cache_dir() -> Path:
    d = Path(tempfile.gettempdir()) / "jeeguru-tts"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _tts_chunks(spoken: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+", spoken)
    chunks, cur = [], ""
    for part in parts:
        if len(cur) + len(part) + 1 > _TTS_CHUNK and cur:
            chunks.append(cur)
            cur = part
        else:
            cur = f"{cur} {part}".strip()
    if cur:
        chunks.append(cur)
    return chunks


async def _tts_synth(spoken: str, voice: str, rate: str = "+0%",
                     pitch: str = "+0%") -> bytes:
    import edge_tts
    kwargs = {}
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        try:
            import inspect
            if "proxy" in inspect.signature(edge_tts.Communicate).parameters:
                kwargs["proxy"] = proxy
        except Exception:
            pass
    # Per-unit tone shaping (speech.UNIT_PROSODY): edge-tts escapes any
    # SSML in the text, so rate/pitch per Communicate call is the only
    # shaping this route has — a check-in's questioning lift lives here.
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

    # Chunks are independent requests; synthesising them one after another
    # made time-to-first-sound grow with answer length (measured ~7 s for a
    # single 880-char chunk on the production route). Run them together —
    # gather preserves chunk order, so the joined audio is unchanged.
    parts = await asyncio.gather(
        *(_one(chunk) for chunk in _tts_chunks(spoken)))
    out = b"".join(parts)
    if not out:
        raise RuntimeError("TTS produced no audio")
    return out


def tts_audio(spoken: str, voice: str, rate: str = "+0%",
              pitch: str = "+0%") -> bytes:
    # One key for a unit's audio everywhere (speech.unit_key): this
    # cache, the /tmp file cache and the browser's IndexedDB cache all
    # recognise the same clip. Prosody is part of the key — a check-in
    # lifted +10% is a different clip from the same words read flat.
    key = speech.unit_key(voice, rate, pitch, spoken)
    with _tts_lock:
        hit = _tts_cache.get(key)
        if hit:
            _tts_cache.move_to_end(key)
            return hit
    fpath = _tts_cache_dir() / f"{key}.mp3"
    try:
        if fpath.exists() and fpath.stat().st_size > 0:
            data = fpath.read_bytes()
            with _tts_lock:
                _tts_cache[key] = data
            return data
    except Exception:
        pass
    data = asyncio.run(_tts_synth(spoken, voice, rate, pitch))
    with _tts_lock:
        _tts_cache[key] = data
        while len(_tts_cache) > _TTS_CACHE_MAX:
            _tts_cache.popitem(last=False)
    try:
        fpath.write_bytes(data)
    except Exception:
        pass
    return data


# ---------------------------------------------------------------------------
# Shared RAG pipeline pieces (used by SSE /api/chat and JSON /api/answer)
# ---------------------------------------------------------------------------

def retrieve_for_question(question: str, cfg: dict | None = None):
    """Retrieval layer shared by every answering route.

    Advanced agentic retrieval (query expansion, RAG-Fusion, HyDE, CRAG
    re-grading) behind the exact-match query cache; falls back to plain BM25
    if the advanced path fails. Returns ``(passages, diagrams, method, loops)``.
    """
    cfg = cfg or config.load()
    top_k = int(cfg.get("top_k", 200))
    cache_key = _query_cache_key(question, None)
    cached = _query_cache_get(cache_key)
    if cached:
        return (cached["passages"], cached["diagrams"],
                cached.get("method", "cached") + " (cached)",
                cached.get("loops", 1))
    try:
        ares = advanced_retrieve.advanced_search(
            question, k=top_k, kind=None, mode="auto", use_loop=True)
        hits, diags = ares["passages"], ares["diagrams"]
        method, loops = ares.get("method", "advanced"), ares.get("loops", 1)
        _query_cache_put(cache_key, {
            "passages": hits, "diagrams": diags, "method": method, "loops": loops,
        })
        return hits, diags, method, loops
    except Exception:
        hits = retrieve.search(question)
        return hits, retrieve.diagrams_for(hits), "basic_bm25", 1


# Output budget for the agent path's small calls (the planner's chat
# callable default and the follow-up rewrite below). It DERIVES from
# the active model's own limits (jeeguru.llm.limits): a fixed cap is
# consumed entirely by hidden reasoning on reasoning-heavy models and
# the call returns EMPTY — at 400/220 the agent silently died on
# meta/muse-ember-1.1:free (the planner raised, the caller caught it,
# every ask fell back with no error anywhere). A cap is a ceiling, not
# a target — a model that finishes early simply stops.
def _agent_max_tokens(cfg: dict, messages=None):
    from jeeguru.llm import limits
    return limits.output_cap(cfg, messages)


def _agent_chat(cfg: dict):
    """Blocking chat callable for the agent loop (plan / re-plan turns)."""
    if cfg.get("_byo"):
        from jeeguru.llm import byo
        mgr = byo.manager(cfg["_byo"], cfg)
    else:
        from jeeguru.llm.manager import llm_manager
        mgr = llm_manager(cfg)

    def chat(messages, temperature=0.0, max_tokens=None):
        if max_tokens is None:
            max_tokens = _agent_max_tokens(cfg, messages)
        return "".join(mgr.chat(messages, temperature, max_tokens)).strip()

    return chat


# --- follow-up contextualisation -------------------------------------------
# Retrieval used to run on the raw message alone, so a follow-up like
# "go more deep" searched the notes for "deep", found nothing, and the
# coverage verdict dead-ended the turn ("These notes do not cover this
# question.") before the teacher — the only stage that saw the history —
# ever ran. The fix resolves the follow-up against the conversation ONCE,
# here, and every retrieval consumer (agent planner, advanced search,
# relevance floor, coverage verdict, related PYQs) grades against the
# resolved standalone question. The student's own words still reach the
# teaching prompt unchanged, alongside the history.

_FOLLOWUP_REWRITE_PROMPT = (
    "A student is chatting with a JEE tutor. The last exchange was:\n"
    "STUDENT: {prev_q}\n"
    "TUTOR: {prev_a}\n\n"
    "The student now says: {question}\n\n"
    "Rewrite the student's new message as ONE standalone question that "
    "keeps its full meaning without the conversation. If it continues the "
    "topic above — asks to go deeper, asks why, asks for an example, "
    "refers to 'it' or 'that' — name the topic and concepts from the "
    "conversation explicitly. If it starts a NEW unrelated topic, repeat "
    "the student's message unchanged. Reply with ONLY the standalone "
    "question, no prose, no quotes."
)

# Instruction/function words a follow-up can consist of without bringing a
# topic of its own. Domain words are deliberately absent: a follow-up that
# names a concept the conversation never mentioned is treated as a new
# topic and searched on its own words.
_FOLLOWUP_NON_TOPIC = {
    "explain", "derive", "give", "show", "tell", "find", "solve", "more",
    "deep", "deeper", "deeply", "detail", "details", "detailed", "again",
    "example", "examples", "continue", "elaborate", "expand", "simpler",
    "please", "mean", "means", "meaning", "another", "understand",
    "clear", "does", "about", "with", "from", "that", "this", "what",
    "when", "where", "which", "will", "would", "should", "there", "their",
    "them", "then", "than", "into", "your", "yours", "just", "like",
    "want", "need", "know", "help", "step", "steps", "part", "whole",
}


def _content_terms(text: str) -> set:
    return {t for t in re.findall(r"[a-z]{4,}", (text or "").lower())
            if t not in _FOLLOWUP_NON_TOPIC}


def _last_exchange(history) -> tuple[str, str]:
    """(previous student question, previous tutor answer) from history."""
    prev_q = prev_a = ""
    for h in history or []:
        if not isinstance(h, dict):
            continue
        content = str(h.get("content", "")).strip()
        if h.get("role") == "user" and content:
            prev_q, prev_a = content, ""
        elif h.get("role") == "assistant" and content:
            prev_a = content
    return prev_q, prev_a


def _followup_dependent(question: str, prev_q: str, prev_a: str) -> bool:
    """True when the message carries no topic vocabulary of its own.

    A follow-up whose content words all already appear in the previous
    exchange leans on the conversation ("go more deep", "why?", "and for
    adiabatic?" after an answer that discussed adiabatic processes). A
    message naming a concept the conversation never mentioned brings its
    own topic and must be searched standalone — no topic bleed.
    """
    if not prev_q:
        return False
    novel = _content_terms(question) - _content_terms(prev_q + " " + prev_a)
    return not novel


def _effective_question(question: str, history, cfg: dict,
                        mode: str) -> tuple[str, bool]:
    """Resolve a follow-up into the standalone question retrieval must use.

    Returns ``(effective, contextualized)``. No history -> the question
    itself, so first turns are byte-identical to before. Auto/deep with a
    reachable lane get ONE small rewrite call (the planner's own chat
    callable); quick mode and any lane failure fall back to the
    deterministic dependence check, which prefixes the previous question
    so the previous turn's pages are re-found.
    """
    prev_q, prev_a = _last_exchange(history)
    if not prev_q:
        return question, False
    # A long message is a self-contained ask — a pasted paper question
    # or a full problem statement — never a context-dependent fragment,
    # however many of its words the conversation has already seen. When
    # a student re-pasted the same Maxwell match question after an
    # Adaptive answer, the dependence check below saw zero novel terms
    # and the rewrite collapsed the whole question to its first line
    # ("Match List I with List II"); planning, retrieval and grading
    # then ran on that fragment and returned zero passages for a topic
    # the notes cover directly.
    if len(question.strip()) >= 240:
        return question, False
    dependent = _followup_dependent(question, prev_q, prev_a)
    lane_ok = bool(cfg.get("_byo"))
    if not lane_ok:
        try:
            from jeeguru.llm.config import _keys
            lane_ok = bool((cfg.get("llm_base_url") or "").strip()
                           and _keys(cfg))
        except Exception:
            lane_ok = False
    if mode != "quick" and lane_ok:
        try:
            raw = _agent_chat(cfg)([{
                "role": "user",
                "content": _FOLLOWUP_REWRITE_PROMPT.format(
                    prev_q=prev_q[:500], prev_a=prev_a[:1200],
                    question=question[:500]),
            }], 0.0)
            rewritten = (raw or "").strip().strip('"').split("\n")[0].strip()
            if rewritten and len(rewritten) <= 700:
                if rewritten.lower() == question.strip().lower():
                    return question, False  # model: new topic, verbatim
                # A rewrite that drops most of the message's own content
                # terms has not resolved a follow-up; it has gutted the
                # question. Reject it and let the deterministic path
                # below decide — it never shrinks the student's words.
                own = _content_terms(question)
                if own and len(_content_terms(rewritten) & own) < 0.5 * len(own):
                    pass
                else:
                    return rewritten, True
        except Exception:
            pass  # lane hiccup: fall through to the deterministic path
    if dependent:
        return f"{prev_q} (follow-up: {question})", True
    return question, False


def _teach_question(question: str, res: dict) -> str:
    """What the teaching prompt names as this turn's question.

    For a contextualised follow-up the student's own words stay first,
    with the resolved standalone form attached, so the teacher continues
    the conversation (deepens, answers in context) instead of restarting
    from zero or reading the bare follow-up literally.
    """
    if res.get("contextualized") and res.get("effective_question"):
        return (f"{question}\n(Standalone form, resolved against our "
                f"conversation: {res['effective_question']})")
    return question


def _teach_question(question: str, res: dict) -> str:
    """What the teaching prompt names as this turn's question.

    For a contextualised follow-up the student's own words stay first,
    with the resolved standalone form attached, so the teacher continues
    the conversation (deepens, answers in context) instead of restarting
    from zero or reading the bare follow-up literally.
    """
    if res.get("contextualized") and res.get("effective_question"):
        return (f"{question}\n(Standalone form, resolved against our "
                f"conversation: {res['effective_question']})")
    return question


def _agent_retrieval(question: str, cfg: dict, kind, on_event,
                     web_mode: str = "browser",
                     search_mode: str = "server") -> dict | None:
    """Agent path: the model plans and fetches its own evidence (TRACK 9).

    Returns ``None`` when the agent cannot run or found nothing, so the caller
    keeps the existing retrieval path unchanged. A plan that chose web
    search counts as a result on its own: its ``pending_web`` requests are
    the point of the turn's first pass, and the caller pauses for the
    browser to run them (see ``_pending_web_requests``).
    """
    from . import agent_teacher

    try:
        res = agent_teacher.run_agent(question, cfg, _agent_chat(cfg),
                                      on_event=on_event, web_mode=web_mode,
                                      search_mode=search_mode)
    except Exception:
        return None
    # PYQ-only evidence is a real result now (a practice ask answered from
    # the bank); discarding it here was one of the dead end's moving parts.
    if not res or not (res.get("passages") or res.get("web") or res.get("pyq")
                       or res.get("pending_web") or res.get("pending_search")):
        return None
    if not res.get("pending_search"):
        res["pyq"] = res.get("pyq") or (_related_pyq(question) if kind is None else [])
    return res


def _pending_web_requests(res: dict | None, body: dict) -> list:
    """Browser web requests the agent chose and has not yet received.

    Non-empty only on the first pass of an ask: once the browser answers
    (``agent_web`` is set on the resumed request — results supplied, or
    the search honestly unavailable), the choice is fulfilled and the
    ask must never pause for the web again.
    """
    if not res or body.get("agent_web"):
        return []
    return list(res.get("pending_web") or [])

def _pending_search_requests(res: dict | None, body: dict) -> list:
    """Browser search-tool requests the agent chose (Slice 3).

    Non-empty only on the first pass: once the browser answers
    (``agent_search`` set — evidence supplied, or honestly
    unavailable), the ask never pauses for search again; unavailable
    falls back to server search on the resumed pass.
    """
    if not res or body.get("agent_search"):
        return []
    return list(res.get("pending_search") or [])


def _sanitise_search_evidence(raw) -> dict:
    """Browser-gathered search evidence -> internal shape (trust boundary).

    Passages keep their provenance fields so the relevance floor grades
    them exactly like server hits; sizes are capped, malformed rows
    dropped, never repaired into a fake.
    """
    out = {"passages": [], "diagrams": [], "pyq": []}
    if not isinstance(raw, dict):
        return out
    for item in (raw.get("passages") or [])[:48]:
        if not isinstance(item, dict):
            continue
        file = str(item.get("file") or "").strip()
        text = str(item.get("text") or "").strip()
        try:
            page = int(item.get("page"))
        except (TypeError, ValueError):
            continue
        if not file or not text or page < 1:
            continue
        hit = {"file": file[:300], "page": page, "text": text[:4000],
               "topic": str(item.get("topic") or "")[:300],
               "subject": str(item.get("subject") or "")[:60]}
        for field in ("score", "bm25_score", "semantic_score", "rrf_score",
                      "gururank_score"):
            value = item.get(field)
            hit[field] = value if isinstance(value, (int, float)) else None
        # Browser passages carry FTS bm25 in ``score`` only. Mirror it
        # into ``bm25_score`` so provenance survives sanitising and the
        # relevance floor can grade the row (2026-12-11 live defect:
        # bm25_score=None shadowed score, all passages suppressed).
        if hit["bm25_score"] is None and hit["score"] is not None:
            hit["bm25_score"] = hit["score"]
        for field in ("retrieval_source", "retrieval_strategy",
                      "lexical_strategy"):
            hit[field] = str(item.get(field) or "")[:40]
        out["passages"].append(hit)
    for item in (raw.get("diagrams") or [])[:24]:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if url.startswith(("http://", "https://", "/")):
            out["diagrams"].append({
                "file": str(item.get("file") or "")[:300],
                "page": item.get("page") if isinstance(item.get("page"), int) else 0,
                "topic": str(item.get("topic") or "")[:300],
                "path": str(item.get("path") or "")[:300],
                "url": url[:2000]})
    for item in (raw.get("pyq") or [])[:24]:
        if isinstance(item, dict) and str(item.get("qid") or "").strip():
            out["pyq"].append(item)
    return out



def _sanitise_web_evidence(raw) -> list:
    """Browser-supplied web evidence -> the internal WEB shape.

    The browser searched a free provider directly (no server middleman)
    and sends the results it already fetched; this is the trust
    boundary, so anything malformed is dropped, never repaired into a
    fake: http/https URL required, real text required, sizes capped.
    Output items match the agent teacher's web shape exactly
    ({title, url, text, source: "WEB"}) so context_from_passages and
    the Sources panel treat both sources identically."""
    out = []
    if not isinstance(raw, list):
        return out
    for item in raw[:8]:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            continue
        text = str(item.get("text") or item.get("snippet") or "").strip()
        if not text:
            continue
        out.append({"title": str(item.get("title") or "").strip()[:300],
                    "url": url[:2000], "text": text[:4000],
                    "source": "WEB"})
    return out


def _merge_browser_web(res: dict, body: dict) -> dict:
    """Merge browser web evidence into a retrieval result (both paths).

    Dedupes by URL against web evidence the agent already gathered.
    When browser evidence exists, the turn is covered by labelled web
    context as well as whatever the notes hold, so ``not_covered`` is
    cleared; ``notes_covered`` stays untouched and honestly reports
    what the NOTES themselves cover."""
    web = _sanitise_web_evidence(body.get("web_evidence"))
    if not web:
        return res
    seen = {item.get("url") for item in res.get("web") or []}
    merged = list(res.get("web") or [])
    for item in web:
        if item["url"] not in seen:
            seen.add(item["url"])
            merged.append(item)
    res["web"] = merged
    if res.get("not_covered"):
        res["not_covered"] = False
    return res


def _distilled_retry(res: dict, effective: str, cfg: dict, kind) -> dict:
    """One more retrieval, on distilled topic terms, before "no matches".

    Fires only when the primary path graded the notes as not covering
    the question AND kept zero passages. A formula-heavy pasted PYQ is
    mostly typesetting to a keyword index; its distilled terms ("gauss
    law electricity magnetism faraday ampere maxwell") are what the
    notes actually contain. The retry is graded by the same floor and
    the same coverage verdict as the primary search — it can only turn
    an earned "covered" into evidence, never manufacture one. When it
    also fails, the original result stands untouched and "no matches"
    is honest: it was tried against the question AND its topic terms.
    """
    if not res.get("not_covered") or res.get("passages"):
        return res
    distilled = retrieve.distilled_query(effective)
    if not distilled or distilled == (effective or "").strip():
        return res
    try:
        hits = retrieve.search(distilled,
                               k=max(1, int(cfg.get("top_k", 200))),
                               kind=kind)
    except Exception:
        return res
    kept = retrieve.relevance_floor_hits(distilled, hits, cfg)
    verdict = retrieve.no_coverage_verdict(distilled, kept, cfg)
    if verdict["not_covered"] or not kept:
        return res
    res = dict(res)
    passages, diagrams, admission = _admit(
        kept, retrieve.diagrams_for(kept), cfg)
    res["passages"] = passages
    res["diagrams"] = diagrams
    res["admission"] = admission
    res["coverage"] = verdict
    res["not_covered"] = False
    res["notes_covered"] = True
    res["distilled_retry"] = distilled
    res["method"] = (res.get("method") or "") + "+distilled_retry"
    evidence = dict(res.get("evidence") or {})
    if evidence.get("label") in ("EMPTY", "IRRELEVANT", "UNASSESSED", None):
        evidence["pre_retry_label"] = evidence.get("label")
        evidence["label"] = "RELEVANT"
    res["evidence"] = evidence
    return res


def answer_retrieval(question: str, cfg: dict, body: dict, on_progress=None,
                     on_event=None) -> dict:
    """One evidence set for the UI AND answer prompt; no second retrieval pass.

    Quick is local BM25; auto and deep run the agent teacher (the model plans
    and fetches its own evidence) and fall back to adaptive retrieval when the
    agent cannot run. Explicit scope survives retries.
    """
    mode = body.get("mode") or "auto"
    kind = body.get("kind") or None
    if mode not in ("quick", "auto", "deep"):
        raise ValueError("mode must be quick, auto or deep")
    if kind not in (None, "notes", "pyq"):
        raise ValueError("kind must be notes, pyq or null")
    # Follow-ups are resolved against the conversation before any
    # retrieval consumer sees them (see _effective_question). The raw
    # question still drives the teaching prompt via the handlers.
    effective, contextualized = _effective_question(
        question, body.get("history") or [], cfg, mode)
    top_k = max(1, int(cfg.get("top_k", 200)))
    started = time.monotonic()
    from jeeguru.llm.config import _keys
    if (mode != "quick" and cfg.get("agent_teacher", True)
            and (((cfg.get("llm_base_url") or "").strip() and _keys(cfg))
                 or cfg.get("_byo"))):
        # The agent decides whether the web is worth a search; on the
        # resumed pass (agent_web set) its web steps are already answered
        # by the browser evidence merged below, so they are not re-asked.
        web_mode = ("fulfilled" if body.get("agent_web") else "browser")
        # Slice 3: the student's browser runs the search tools when it
        # says it can; the resumed pass carries the evidence, so no
        # search compute runs here at all. "unavailable" = honest
        # browser failure -> server search fallback, unchanged.
        if body.get("agent_search") == "fulfilled":
            evidence = _sanitise_search_evidence(body.get("search_evidence"))
            agent_res = {"passages": evidence["passages"],
                         "diagrams": evidence["diagrams"],
                         "pyq": evidence["pyq"], "vision": [], "web": [],
                         "pending_web": [], "pending_search": [],
                         "method": "agent_teacher_browser_search",
                         "evidence": {"label": "UNASSESSED", "grades": []},
                         "loops": 1, "reranked": False,
                         "query_variants": [effective], "trace": []}
        else:
            search_mode = ("browser" if body.get("browser_search")
                           and not body.get("agent_search") else "server")
            agent_res = _agent_retrieval(
                effective, cfg, kind,
                on_event or (lambda event, data: None),
                web_mode=web_mode, search_mode=search_mode)
        if agent_res:
            agent_res["mode"] = mode
            agent_res["kind"] = kind
            agent_res["effective_question"] = effective
            agent_res["contextualized"] = contextualized
            before = list(agent_res.get("passages") or [])
            agent_res["passages"] = retrieve.relevance_floor_hits(
                effective, before, cfg)
            allowed = {(p.get("file"), p.get("page"))
                       for p in agent_res["passages"]}
            agent_res["diagrams"] = [
                d for d in (agent_res.get("diagrams") or [])
                if (d.get("file"), d.get("page")) in allowed
            ]
            agent_res["suppressed_below_relevance_floor"] = (
                len(before) - len(agent_res["passages"]))
            (agent_res["passages"], agent_res["diagrams"],
             agent_res["admission"]) = _admit(
                 agent_res["passages"], agent_res["diagrams"], cfg)
            coverage = retrieve.no_coverage_verdict(
                effective, agent_res["passages"], cfg)
            agent_res["coverage"] = coverage
            # Coverage is a SIGNAL for the teaching prompt (notes_covered),
            # never a verdict that ends the turn: the gathered PYQs stay,
            # and the teaching call always runs — beyond the notes when the
            # notes are silent. ``not_covered`` remains as honest metadata.
            agent_res["not_covered"] = coverage["not_covered"]
            agent_res["notes_covered"] = not coverage["not_covered"]
            if agent_res.get("method") != "agent_teacher_browser_search" \
                    and not agent_res.get("pending_search"):
                agent_res = _distilled_retry(agent_res, effective, cfg, kind)
            agent_res["elapsed_ms"] = round((time.monotonic() - started) * 1000)
            _metrics_inc("retrieval_latency_ms", agent_res["elapsed_ms"])
            return _merge_browser_web(agent_res, body)
    try:
        result = advanced_retrieve.advanced_search(
            effective, k=top_k, kind=kind, cfg=cfg,
            mode="direct" if mode == "quick" else mode,
            use_loop=mode != "quick",
            rerank=False if mode == "quick" else body.get("rerank"),
            fusion=body.get("fusion"),
            contextual=False if mode == "quick" else body.get("contextual"),
            on_progress=on_progress)
    except Exception:
        hits = retrieve.search(effective, k=top_k, kind=kind)
        result = {"passages": hits, "diagrams": retrieve.diagrams_for(hits),
                  "method": "basic_bm25", "loops": 1, "reranked": False,
                  "query_variants": [effective], "trace": [],
                  "evidence": {"label": "UNASSESSED" if hits else "EMPTY", "grades": []},
                  "warning": "Advanced retrieval was unavailable; showing keyword matches."}
    result["mode"] = mode
    result["kind"] = kind
    result["effective_question"] = effective
    result["contextualized"] = contextualized
    before_floor = list(result.get("passages") or [])
    result["passages"] = retrieve.relevance_floor_hits(
        effective, before_floor, cfg)
    allowed_pages = {(p.get("file"), p.get("page"))
                     for p in result["passages"]}
    result["diagrams"] = [
        d for d in (result.get("diagrams") or [])
        if (d.get("file"), d.get("page")) in allowed_pages
    ]
    result["suppressed_below_relevance_floor"] = (
        len(before_floor) - len(result["passages"]))
    (result["passages"], result["diagrams"],
     result["admission"]) = _admit(
         result["passages"], result["diagrams"], cfg)
    coverage = retrieve.no_coverage_verdict(effective, result.get("passages", []), cfg)
    crag_label = (result.get("evidence") or {}).get("label")
    not_covered = crag_label == "IRRELEVANT" or coverage["not_covered"]
    result["coverage"] = coverage
    result["not_covered"] = not_covered
    # Coverage is a signal, not a verdict: it reaches the teaching prompt
    # as notes_covered and the teaching call always runs. The bank is
    # gathered either way — PYQs are never wiped for a notes miss.
    result["notes_covered"] = not not_covered
    result["pyq"] = _related_pyq(effective) if kind is None else []
    if not_covered:
        # Junk search matches are diagnostics, not evidence. Do not expose them
        # to the student or any answer-generation prompt.
        suppressed = len(result.get("passages") or [])
        result["passages"] = []
        result["diagrams"] = []
        evidence = dict(result.get("evidence") or {})
        # A search that found nothing stays EMPTY. Only a result whose rows
        # were suppressed as junk is relabelled, and the grader's own label
        # is kept alongside so the two signals are never conflated.
        if suppressed and evidence.get("label") != "IRRELEVANT":
            evidence["crag_label"] = evidence.get("label")
            evidence["label"] = "IRRELEVANT"
        elif not evidence.get("label"):
            evidence["label"] = "EMPTY"
        result["evidence"] = evidence
        result["suppressed_passages"] = suppressed
    result = _distilled_retry(result, effective, cfg, kind)
    result["elapsed_ms"] = round((time.monotonic() - started) * 1000)
    _metrics_inc("retrieval_latency_ms", result["elapsed_ms"])
    return _merge_browser_web(result, body)


def context_from_passages(question: str, passages: list, vision=None,
                          web=None) -> str:
    """Format only the selected evidence; preserve source text in the response.

    ``vision`` (optional) carries the agent's page readings: a visual reading
    when a vision model answered, or an explicitly labelled OCR fallback.
    """
    # Passages and page readings go in at FULL text (Suyash, 2026-12-09:
    # no reading limits — the teacher's window is big, and the old
    # 1,200-char distillation cut 47% of all corpus chunks mid-thought).
    text = "\n\n---\n\n".join(
        f"[{h['file']} | {h.get('topic', '')} | p.{h['page']}]\n"
        + str(h.get("text", ""))
        for h in passages)
    for read in vision or []:
        label = ("PAGE IMAGE READ BY THE VISION MODEL" if read.get("vision_available")
                 else "PAGE IMAGE NOT SEEN — OCR/diagram metadata only")
        text += (f"\n\n---\n\n[{label}: {read.get('file')} p.{read.get('page')}]\n"
                 + str(read.get("text", "")))
    for item in web or []:
        text += (f"\n\n---\n\n[WEB — not from the notes: "
                 f"{item.get('title') or item.get('url')} | {item.get('url')}]\n"
                 + str(item.get("text", ""))[:1200])
    return text


def _related_pyq(question: str) -> list:
    """PYQ/official-key enrichment for chat + answer (never fatal)."""
    try:
        return retrieve.related_pyq(question)
    except Exception:
        return []


_WALK_MEMORY_INTRO = (
    "GUIDED WALK MEMORY — this student has already worked through a "
    "guided, step-by-step walk (the interactive solution) connected "
    "to this conversation. What happened in it:\n")

_WALK_MEMORY_OUTRO = (
    "\nWeave this in naturally when the student refers to the "
    "walkthrough or this question ('the problem we solved', 'that "
    "walk'); do not announce that you are reading notes about them.")


def _silent_account_id(handler) -> str | None:
    """Session -> account id for OPTIONAL context (walk memory).

    Unlike Handler._cloud_account_id this never writes a response:
    the ask paths call it speculatively, and any failure — no cloud,
    no session, database down — simply means "no walk memory for
    this ask". An ask is never blocked or failed by it.
    """
    try:
        import auth as cloud_auth
        import cloud_store
        if not cloud_store.configured():
            return None
        with cloud_store.connect() as con:
            account = cloud_auth.current_account(
                con, handler._cloud_request().cookies)
        return account["id"] if account else None
    except Exception:
        return None


def _free_limit_gate(handler, body, kind, byo_cfg, account_id=None):
    """Shared-lane daily free limit (free_limit.py, Suyash 2026-12-10).

    Returns the plain-words reached message when today's allowance
    is used up, else None after counting this use. A student's own
    model never counts. A web-evidence re-post is the SAME ask
    continuing, never a second count. Fail-open inside free_limit.
    """
    if byo_cfg or body.get("web_evidence"):
        return None
    try:
        import free_limit
        account_id = account_id or _silent_account_id(handler)
        result = free_limit.check_and_count(account_id, kind)
        if result.get("allowed"):
            return None
        return free_limit.reached_message(kind, result)
    except Exception:
        return None


# Hosted build, session lookup failed after the gate passed: the query-log
# handlers answer 503 rather than serving the shared log.
_TRACKER_UNAVAILABLE = object()


def _tracker_account_id(handler):
    """Account id scoping the query-log reads.

    Local install (no account system): None — the whole log is the
    owner's own history. Hosted build: the signed-in account's id, or
    _TRACKER_UNAVAILABLE when the session lookup fails after the gate
    passed, so the handler fails closed instead of leaking the log.
    """
    if not handler._cloud_configured():
        return None
    account_id = _silent_account_id(handler)
    return account_id if account_id else _TRACKER_UNAVAILABLE


def _walk_context_for(handler, body: dict, question: str, pyq=None,
                      account_id: str | None = None) -> str:
    """The compact walk-memory block for one ask ("" when none).

    Relevance (walk_records.context_for): the walk belonged to this
    chat, or it was for the same past-year question — by bank id, or
    by the question's own words. Any failure returns "" — walk memory
    is an enhancement, never a dependency of answering.
    """
    if account_id is None:
        account_id = _silent_account_id(handler)
    if not account_id:
        return ""
    try:
        import walk_records as cloud_walk_records
        return cloud_walk_records.context_for(
            account_id,
            chat_id=str(body.get("chat_id") or "") or None,
            question=question,
            qids=[p.get("qid") for p in pyq or []],
            stems=[p.get("stem_text") for p in pyq or []])
    except Exception:
        return ""


def build_messages(question: str, history, cfg: dict, ctx_text: str, diags,
                   pyq=None, evidence=None, notes_covered: bool = True,
                   twin_authorised: bool = False,
                   web_supplied: bool = False,
                   history_brief: str = "",
                   history_pinned=None,
                   history_chat=None,
                   walk_context: str = "",
                   images=None) -> list[dict]:
    """System prompt (``llm_system_prompt`` override) + history + RAG turn.

    ``history_brief``/``history_pinned`` carry the browser's compaction
    brief (see jeeguru/compaction.py): when a brief is supplied,
    ``history`` must hold ONLY the turns the brief does not cover.
    ``history_chat`` is the blocking lane callable the server-side
    compactor may use when no brief arrives; None disables it (the
    fitting-recent fallback still applies).

    ``walk_context`` is the walk-memory block (walk_records.py): what
    happened in the guided walk(s) tied to this chat or question. It
    is fetched fresh per ask and lives OUTSIDE the history, so
    compaction can never squeeze it away and the stored chat is never
    given a copy.

    ``pyq`` (optional) is the related past-year question / official answer-key
    chunk list from :func:`retrieve.related_pyq`; it is appended as its own
    section so the model can cite official answers when they exist.

    ``notes_covered`` is the coverage SIGNAL from retrieval: when the notes
    do not cover the question, the teacher teaches from its own knowledge
    (saying so once, plainly) instead of the turn ending in a refusal.
    ``twin_authorised`` (agent path only, bank searched and empty) lets the
    teacher compose one generated practice question, labelled as generated.
    """
    messages = [{"role": "system",
                 "content": (str(cfg.get("llm_system_prompt") or "").strip()
                             or SYSTEM_PROMPT)}]
    # This step offers the model no tools, but the system prompt's
    # tool-choosing language makes some models answer with a native tool
    # call instead of text (finish_reason=tool_calls, empty content) —
    # measured 5/5 teach failures on the production prompt, 3/3 successes
    # with this line appended. Say plainly that this step is text-only.
    messages[0]["content"] += (
        "\n\nIMPORTANT: In this step you have NO tools available. Do not "
        "call any tool. Write the complete answer directly as your reply "
        "text.")
    if not notes_covered:
        # The never-dead-end rule: a notes miss changes HOW the teacher
        # answers (own knowledge, honestly flagged), never WHETHER it
        # answers. This block replaces the limited-evidence restriction
        # below — the two would contradict each other.
        messages[0]["content"] += (
            "\n\nCOVERAGE: The class notes do not cover this question — no "
            "supporting passages were found, and that is a gap in the "
            "notes, not a stopping point. Teach the concept from your own "
            "knowledge, in the same mentor shape. Say ONCE, in one clear "
            "line, that this part is beyond the class notes; do not dress "
            "your own knowledge as a notes citation, and never invent a "
            "passage, page or PYQ. If past-year questions are supplied "
            "below, use them. Always finish with a concrete next step for "
            "the student.")
    elif (evidence or {}).get("label") in ("AMBIGUOUS", "IRRELEVANT", "EMPTY"):
        messages[0]["content"] += (
            "\nThe supporting material for this question is thin. Teach the "
            "parts it supports and teach the rest from your own knowledge, "
            "in the same mentor shape. Never mention retrieval, excerpts, "
            "OCR, evidence or missing support in the answer, and never "
            "present a search match as if it verified a claim. If one "
            "specific page's table or figure genuinely cannot be read, you "
            "may say once, in plain words, that that page's table could not "
            "be read clearly — and nothing more about it.")
    if twin_authorised:
        from .agent_teacher import TWIN_LABEL
        messages[0]["content"] += (
            "\n\nGENERATED PRACTICE QUESTION: The PYQ bank was searched and "
            "has no matching past-paper question. Compose ONE fresh practice "
            "question similar to the student's question, with its full "
            "solution, after your teaching. Label it exactly: '" +
            TWIN_LABEL + "' Never present it as a real past-paper question.")
    if web_supplied:
        # Web blocks ride inside the excerpts, each labelled "WEB — not
        # from the notes". Steer the teacher to them for current facts
        # and keep the labelling honest in the answer itself.
        messages[0]["content"] += (
            "\n\nWEB EVIDENCE: The excerpts below include pages from the "
            "open web, each labelled 'WEB — not from the notes'. Use them "
            "for current facts (dates, announcements, latest patterns) "
            "and present those facts as web information, never as "
            "class-notes citations. If the web excerpts do not contain "
            "the fact asked for, say so plainly instead of guessing it.")
    # History assembly is compaction's job (jeeguru/compaction.py): a
    # browser brief, when supplied, replaces the turns it covers and is
    # never re-squeezed here; otherwise the recent window goes verbatim,
    # and an over-budget history is compacted server-side for this
    # request only. The stored chat is never touched by any of this.
    from . import compaction
    hist_messages, _hist_meta = compaction.assemble_history(
        history, cfg, brief=history_brief or "",
        pinned=history_pinned, chat=history_chat)
    messages.extend(hist_messages)
    if walk_context:
        messages.append({"role": "system", "content":
                         _WALK_MEMORY_INTRO + walk_context
                         + _WALK_MEMORY_OUTRO})
    diag_note = "\n".join(f"diagram for p.{d['page']} of {d['file']}: {d['url']}"
                          for d in diags)
    user = (f"NOTES EXCERPTS:\n{ctx_text}\n\n"
            f"DIAGRAMS ON THESE PAGES:\n{diag_note}\n\n")
    if pyq:
        lines = []
        for p in pyq:
            opts = "; ".join(f"({o.get('id')}) {o.get('text', '')}"
                             for o in (p.get("options") or []))
            lines.append(
                f"[qid {p['qid']} | {p.get('exam', '')} {p.get('year', '')} | "
                f"{p.get('subject', '')} / {p.get('chapter', '')}] "
                f"{p.get('stem_text', '')}"
                + (f"\n  options: {opts}" if opts else "")
                + (f"\n  official answer: {p.get('answer_text')}"
                   if p.get("answer_text") else ""))
        user += ("PAST-YEAR QUESTIONS FROM THE OFFICIAL BANK (each has a qid, "
                 "the real stem, its options and the official answer):\n"
                 + "\n".join(lines) + "\n\n")
        # Retrieval proposes; the model decides. Only the named candidates
        # are rendered as practice cards under the answer -- an unnamed or
        # absent choice means the student sees no PYQs at all.
        user += ("DECIDE THE PRACTICE SET: after your final answer block, "
                 "print exactly one line 'PYQ-CHOICE: <qid>' (multiple qids "
                 "separated by '; ') naming ONLY the past-year questions above "
                 "that genuinely practise the concept this answer teaches -- "
                 "same topic, same method. Shared words are not enough. If "
                 "none genuinely fit, print 'PYQ-CHOICE: none'. Never write a "
                 "qid that is not listed above, and never mention a qid in "
                 "your answer prose — name a past question by exam and year "
                 "only (the qid belongs on the PYQ-CHOICE line alone).\n\n")
    user += ("Never replace an equation, symbol or value with a placeholder "
             "token (P4, C0, ρ0 and the like standing where maths belongs) — "
             "always write the real LaTeX, reconstructing clean maths from "
             "the garbled OCR when needed.\n\n")
    text = user + f"QUESTION: {question}"
    if images:
        # The student's own attached image(s) ride THIS turn only, as
        # content parts after the text: the OpenAI-compat adapter passes
        # them through verbatim, the Anthropic and Responses adapters
        # translate them. History never carries them — a later turn's
        # history entry notes that an image was shared (client-side).
        text += ("\n\nThe student attached image(s) to this question — "
                 "they are part of the question itself. Read the "
                 "image(s) first: if an image shows a question, a "
                 "diagram or working, teach exactly what it shows, "
                 "using its own values.")
        parts: list[dict] = [{"type": "text", "text": text}]
        for url in images:
            parts.append({"type": "image_url", "image_url": {"url": url}})
        messages.append({"role": "user", "content": parts})
    else:
        messages.append({"role": "user", "content": text})
    return messages


_PYQ_CHOICE_RE = re.compile(r"^PYQ-CHOICE:\s*(.+?)\s*$", re.M)
_PYQ_QID_RE = re.compile(r"[A-Za-z0-9_-]+")

# Raw bank ids must never reach student-visible prose (observed live:
# "(JEE Main 2014, qid kMjbNAINowqU3Q4SdJzYM)"). The qid is machinery
# for the PYQ-CHOICE line and the practice cards only. These patterns
# strip every prose shape the model copies from the candidate block;
# the PYQ-CHOICE line itself carries no "qid" word and is untouched.
_QID_PROSE_RES = (
    re.compile(r"\[qid\s+[A-Za-z0-9_-]+[^\]]*\]\s*"),
    re.compile(r"\(qid\s+[A-Za-z0-9_-]+\)"),
    re.compile(r",?\s*\bqid\s+[A-Za-z0-9_-]+"),
)


def strip_qids(text: str) -> str:
    """Remove raw qid mentions from answer prose, keeping the sentence."""
    if not text or "qid" not in text:
        return text
    out = text
    for rx in _QID_PROSE_RES:
        out = rx.sub("", out)
    out = re.sub(r"\(\s*\)", "", out)
    out = re.sub(r"\s+([,.;:)])", r"\1", out)
    out = re.sub(r"\(\s+", "(", out)
    return re.sub(r"[ \t]{2,}", " ", out)


def parse_pyq_choice(answer: str, candidates: list):
    """Split the model's PYQ-CHOICE line off a finished answer.

    Returns ``(clean_answer, chosen)``: chosen is the sublist of bank-record
    ``candidates`` the model named by ``qid``. A pick counts only when its qid
    matches a real candidate; anything invented is ignored. No line, or
    'none', means no PYQs are shown: retrieval proposes, the LLM decides,
    and undecided means none."""
    if not answer:
        return answer, []
    m = _PYQ_CHOICE_RE.search(answer)
    if not m:
        return strip_qids(answer), []
    clean = strip_qids(answer[:m.start()] + answer[m.end():]).strip()
    named = set(_PYQ_QID_RE.findall(m.group(1))) - {"none"}
    chosen = [c for c in candidates if c.get("qid") in named]
    return clean, chosen


# A generated-practice block announces itself with a label line: a short
# line naming the practice as generated, or tying it to "not (from) a past
# paper". Both shapes are how the authorised twin block is introduced —
# and how the one observed leak introduced itself.
_GENERATED_PRACTICE_LABEL_RE = re.compile(
    r"^[^\n]*(?:\bgenerated\b[^\n]*\bpractice\b"
    r"|\bpractice\b[^\n]*\bgenerated\b"
    r"|\bpractice\b[^\n]*\bnot\s+(?:from\s+)?(?:an?\s+)?past\s+papers?\b"
    r"|\bnot\s+(?:from\s+)?(?:an?\s+)?past\s+papers?\b[^\n]*\bpractice\b"
    r")[^\n]*$",
    re.I | re.M)
_LABEL_LINE_MAX = 160


def enforce_generated_practice(answer: str, twin_authorised: bool) -> str:
    """Keep generated practice inside the twin gate's one rule.

    A generated practice question may reach a student only when the twin
    gate authorised it (bank searched, genuinely empty), and the block
    must carry TWIN_LABEL exactly. The teaching model can still
    freelance: the OpenRouter proofs run (jeeguru-agent-v2 REPORT,
    Test 4) caught it inventing practice questions outside the gate
    under an off-spec label ("Labelled generated practice for JEE
    style — these are not past papers."). Enforcement mirrors the gate:

    - not authorised: the generated block — its label line through the
      end of the answer, since generated practice is appended after the
      teaching — is stripped;
    - authorised: an off-spec label line is replaced by the exact
      label; an already-exact label passes through untouched.

    Detection is anchored on the label line, the way these blocks
    announce themselves in the authorised design and in the leak. A
    generated block with no label-like line at all is not detectable by
    a text rule and passes; that limit is accepted and recorded.
    """
    if not answer:
        return answer
    from .agent_teacher import TWIN_LABEL
    if twin_authorised and TWIN_LABEL in answer:
        return answer
    m = None
    for cand in _GENERATED_PRACTICE_LABEL_RE.finditer(answer):
        if len(cand.group(0)) <= _LABEL_LINE_MAX:
            m = cand
            break
    if m is None:
        if twin_authorised:
            return answer
        # The exact label with no gate behind it is still a leak: the
        # right words, but the block was never authorised to exist.
        idx = answer.find(TWIN_LABEL)
        if idx < 0:
            return answer
        return answer[:answer.rfind("\n", 0, idx) + 1].rstrip()
    if twin_authorised:
        return answer[:m.start()] + TWIN_LABEL + answer[m.end():]
    return answer[:m.start()].rstrip()


def _full_pyq_records(chosen: list) -> list:
    """Swap chosen candidates for their full bank records before display.

    Candidates gathered through the agent teacher's tools passed through
    tools.execute's payload cap, which trims every string to 300 chars
    for the model's context — the card then rendered a worked solution
    cut mid-word. The cap is right for the prompt and wrong for display,
    so each pick is re-read from the bank by qid; a failed lookup keeps
    the candidate rather than dropping the card."""
    if not chosen:
        return chosen
    from . import pyq_bank
    out = []
    for c in chosen:
        full = None
        try:
            full = pyq_bank.get_question(str(c.get("qid")),
                                         db_path=retrieve.db_path())
        except Exception:
            full = None
        out.append(full or c)
    return out

def _max_tokens(cfg: dict, messages=None):
    """Teach-call output budget: the ACTIVE model's own maximum output,
    derived by jeeguru.llm.limits (provider metadata → override → stated
    default). config.json's ``llm_max_tokens`` (the stale 512 that
    silently starved reasoning models) is deliberately NOT read here
    any more."""
    from jeeguru.llm import limits
    return limits.output_cap(cfg, messages)


def _admit(passages, diagrams, cfg):
    """Model-derived evidence admission (jeeguru.llm.limits): Suyash's
    ceilings — 200 passages, 300 diagrams — admitted in rank order
    until the active model's own input budget fills. The admission
    record rides the result so the numbers are visible, never silent."""
    from jeeguru.llm import limits
    return limits.admit_evidence(passages, diagrams, cfg)


# Round 3: pasted multi-question input must survive end-to-end. The old
# silent [:2000] slice is replaced by one generous, visible limit.
QUESTION_MAX_CHARS = 20000


def _too_long_message(question: str) -> str:
    return (f"question too long ({len(question)} characters; limit "
            f"{QUESTION_MAX_CHARS}). Split it into fewer questions per message.")


# --- Image attachments on an ask -------------------------------------------
# The composer lets a student attach a photo/screenshot of a question.
# The browser downscales before sending; these caps are the server's own
# guard so a hand-rolled request cannot push arbitrary blobs down the
# teacher lane. Images ride the teaching turn only (never the history),
# as OpenAI-style content parts on the final user message; each provider
# adapter translates them into its own wire shape.
MAX_ASK_IMAGES = 4
MAX_IMAGE_BYTES = 900_000          # per image, decoded
MAX_IMAGE_TOTAL_BYTES = 3_000_000  # per ask, decoded
_IMAGE_DATA_URL_RE = re.compile(
    r"^data:image/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$")

# The question the teaching prompt uses when the student sent ONLY an
# image (a screenshot of a question, no typed words). Retrieval must
# NOT run on this placeholder — it matches nothing, which is why photo
# asks showed "0 passages cited" live (2026-12-11). The photo is first
# transcribed (transcribe_photo_question) and retrieval runs on the
# transcribed text; this placeholder is only the teaching prompt's
# fallback when transcription fails.
IMAGE_ONLY_QUESTION = (
    "The student shared an image as their question (no typed text). "
    "Read the image, state the question it shows, and teach it.")

PHOTO_TRANSCRIBE_PROMPT = (
    "Transcribe the question shown in the attached image(s) exactly, "
    "in plain text: the full question stem, every option, and all "
    "values, symbols and formulas (write formulas in LaTeX). Include "
    "any labels or data shown in a diagram. Do not solve it, do not "
    "explain, do not add anything that is not in the image. If the "
    "image contains no readable question text, reply with exactly: "
    "NO_QUESTION_TEXT")

# Honest wording when the photo could not be turned into searchable
# text: the answer still teaches from the photo, but no notes search
# was possible, so no passages can be cited — say so plainly instead
# of a bare "0 passages cited".
PHOTO_NO_CITATION_NOTE = (
    "We couldn't read searchable text from your photo, so the notes "
    "couldn't be searched for this one — this answer is from your "
    "photo alone, with no notes passages cited. Typing the question "
    "out will get you cited notes pages.")
PHOTO_NO_MATCH_NOTE = (
    "We read your photo and searched the notes with its text, but no "
    "notes page matched closely enough to cite — this answer is from "
    "your photo, without cited passages.")


def transcribe_photo_question(images, cfg, byo_cfg=None) -> str:
    """Read the photo's question text with the ask's own model lane.

    One small vision call on the same lane that will teach (shared or
    the student's own model — lane parity). Returns "" on any failure
    so the caller falls back honestly; never raises.
    """
    if not images:
        return ""
    try:
        from jeeguru.llm import byo
        from jeeguru.llm.manager import llm_manager
        mgr = byo.manager(byo_cfg, cfg) if byo_cfg else llm_manager(cfg)
        parts = [{"type": "text", "text": PHOTO_TRANSCRIBE_PROMPT}]
        for url in images:
            parts.append({"type": "image_url",
                          "image_url": {"url": url}})
        messages = [{"role": "user", "content": parts}]
        text = "".join(mgr.chat(messages, 0.0, 1500)).strip()
    except Exception:
        return ""
    if not text or text.strip().upper().startswith("NO_QUESTION_TEXT"):
        return ""
    return text[:6000]


def _photo_search_question(question, images, cfg, byo_cfg=None):
    """(retrieval_question, transcribed_text, refusal_or_None).

    Typed words plus the photo's transcribed text drive notes
    retrieval, so a question that lives only in the photo still finds
    and cites its notes pages. The transcribed text also passes the
    teacher guardrail — a refusal request inside a photo is refused
    exactly like a typed one.
    """
    if not images:
        return question, "", None
    transcribed = transcribe_photo_question(images, cfg, byo_cfg)
    if transcribed:
        refusal = guardrail.check(transcribed)
        if refusal:
            return question, transcribed, refusal
    typed = "" if question == IMAGE_ONLY_QUESTION else question.strip()
    combined = "\n\n".join(x for x in (typed, transcribed) if x)
    return (combined or question), transcribed, None


def _photo_citation_note(images, transcribed, passages) -> str:
    """Plain-words note when a photo ask ends with nothing to cite."""
    if not images or passages:
        return ""
    return PHOTO_NO_MATCH_NOTE if transcribed else PHOTO_NO_CITATION_NOTE

# Model families that plainly CAN see images, and families that plainly
# cannot. Vision wins when both could match ("deepseek-vl" is a vision
# model; "deepseek-v4.1-flash-free" — the current default — is not).
# Unknown models are attempted: a provider that rejects image input
# errors out, and that error reaches the student honestly instead of
# the image being silently dropped.
_VISION_MODEL_RE = re.compile(
    r"(?<![a-z])vl|vision|gpt-4o|gpt-5|claude|gemini|grok|pixtral|internvl|"
    r"glm-4v|llama-4|llama-3\.2|minicpm-v|moondream|cogvlm", re.I)
_TEXT_ONLY_MODEL_RE = re.compile(
    r"deepseek|mixtral|llama-3\.[13]\b", re.I)


def model_can_see_images(model: str, cfg: dict | None = None) -> bool:
    """Best-known vision capability for a model id (see the lists above).

    The name table is only a guess, and it goes stale: it calls every
    deepseek text-only, but deepseek-v4.1-flash-free — the live default
    — states image input in the provider's own /models metadata. Before
    refusing on the table's word, ask the provider (jeeguru.llm.limits)
    what the model actually takes; the provider's answer wins, and the
    table is only the fallback when the provider says nothing. A model
    the table already calls vision-capable, or one it has no opinion
    on, is allowed without a metadata fetch at all.
    """
    m = str(model or "")
    if _VISION_MODEL_RE.search(m):
        return True
    if _TEXT_ONLY_MODEL_RE.search(m):
        if cfg is not None:
            try:
                from jeeguru.llm import limits
                mods = limits.model_limits(cfg).get("input_modalities")
            except Exception:
                mods = None
            if mods is not None:
                return "image" in mods
        return False
    return True


class AskImagesError(ValueError):
    """Student-facing reason an ask's images cannot be used."""


def _clean_ask_images(body, model: str = "", cfg: dict | None = None) -> list[str]:
    """Validate the ask's ``images`` field; return data URLs or raise.

    Raises AskImagesError with a student-safe message on any problem —
    including the text-only-model case, where the honest outcome is a
    clear line BEFORE generation, never a teacher answering a question
    it could not see. ``cfg`` (the request config) lets the vision
    gate check the provider's own /models metadata before refusing
    on the name table's word — see :func:`model_can_see_images`.
    """
    raw = body.get("images")
    if not raw:
        return []
    unreadable = ("Those images couldn't be read — a JPG or PNG "
                  "screenshot works best.")
    if not isinstance(raw, list):
        raise AskImagesError(unreadable)
    if len(raw) > MAX_ASK_IMAGES:
        raise AskImagesError(
            f"Up to {MAX_ASK_IMAGES} images per question — remove a "
            "few and try again.")
    out: list[str] = []
    total = 0
    for item in raw:
        if not isinstance(item, str):
            raise AskImagesError(unreadable)
        item = item.strip()
        m = _IMAGE_DATA_URL_RE.match(item)
        if not m:
            raise AskImagesError(unreadable)
        try:
            size = len(base64.b64decode(m.group(1), validate=True))
        except Exception:
            raise AskImagesError(unreadable)
        if size > MAX_IMAGE_BYTES:
            raise AskImagesError(
                "One of the images is too large — a plain screenshot "
                "works best.")
        total += size
        if total > MAX_IMAGE_TOTAL_BYTES:
            raise AskImagesError(
                "Those images together are too large — try fewer, or "
                "plainer screenshots.")
        out.append(item)
    if out and not model_can_see_images(model, cfg):
        raise AskImagesError(
            "The model in use can't look at images, so your photo "
            "wasn't sent to the teacher. Type the question instead — "
            "or, if you've set your own model in Settings, pick one "
            "that can see images.")
    return out


# Browser security headers for every response this handler sends (the
# hosted adapter subclasses Handler, so it inherits them; the React build
# served by the adapter gets the same set from vercel_app.py). The CSP is
# written against what the app actually loads: same-origin scripts plus
# the inline MathJax config in index.html ('unsafe-inline' for scripts
# and styles — KaTeX/MathJax also inject style elements), question
# figures from the public data site, and blob: audio for TTS playback.
SECURITY_HEADERS = (
    ("Strict-Transport-Security", "max-age=31536000; includeSubDomains"),
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "DENY"),
    ("Referrer-Policy", "strict-origin-when-cross-origin"),
    # The app uses none of these; fullscreen/clipboard-write stay at
    # their self default (the walk and copy buttons need them).
    ("Permissions-Policy",
     "camera=(), geolocation=(), payment=(), usb=(), "
     "microphone=(self)"),
    ("Content-Security-Policy",
     "default-src 'self'; "
     # 'unsafe-inline' is load-bearing today: web/index.html carries
     # two inline boot scripts (MathJax config, glass gate). Removing
     # it needs those moved to files or hash-pinned — audit part C
     # decision, not a silent break. accounts.google.com is the
     # Google sign-in (GIS) script Drive sync loads (lib/driveSync).
     # 'wasm-unsafe-eval' allows WebAssembly compile only (SQLite
     # search index + GuruRank model run on device); it does not
     # allow JS eval.
     "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' "
     "https://cdn.jsdelivr.net "
     "https://cdnjs.cloudflare.com https://ajax.googleapis.com "
     "https://accounts.google.com; "
     "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com "
     "https://cdn.jsdelivr.net; "
     # Study data + figures live on the four Cloudflare Pages shards
     # (web/.env.production VITE_*_BASE_URL, lib/dataHost.ts). Their
     # origins must be in img-src AND connect-src: when the GitHub
     # Pages fallback was retired (91b1f144) the missing Cloudflare
     # origins made every first-load fetch die under CSP and the
     # Loading-data gate showed "Something interrupted the download"
     # on a healthy connection (live defect 2026-12-11). suydev
     # .github.io stays for figure URLs already stored in old chats.
     "img-src 'self' data: blob: https://suydev.github.io "
     "https://jeeguru-data.pages.dev https://jeeguru-dia.pages.dev "
     "https://jeeguru-img-1.pages.dev "
     "https://jeeguru-img-2.pages.dev; "
     "font-src 'self' data: https://fonts.gstatic.com "
     "https://cdn.jsdelivr.net; "
     "media-src 'self' blob: data:; "
     # The browser's own web search talks DIRECTLY to the free providers
     # (no server middleman), so their origins must be connectable.
     # Drive sync likewise: the browser talks straight to Google
     # (accounts = sign-in, www.googleapis.com = Drive REST), our
     # server never sees the token or the files.
     "connect-src 'self' https://suydev.github.io "
     "https://jeeguru-data.pages.dev https://jeeguru-dia.pages.dev "
     "https://jeeguru-img-1.pages.dev "
     "https://jeeguru-img-2.pages.dev "
     "https://search.rhscz.eu https://searx.rhscz.eu "
     "https://api.duckduckgo.com https://accounts.google.com "
     "https://www.googleapis.com; "
     # The GIS sign-in popup/iframe lives on accounts.google.com.
     "frame-src https://accounts.google.com; "
     "worker-src 'self' blob:; "
     "manifest-src 'self'; "
     "object-src 'none'; "
     "frame-ancestors 'none'; "
     "base-uri 'self'; "
     "form-action 'self'"),
)

# POST routes that spend the teacher lane or mutate server state. On a
# cloud-configured (hosted) server every one requires a live session;
# see Handler._session_gate.
_SESSION_POST_ROUTES = frozenset({
    "/api/chat", "/api/answer", "/api/tts", "/api/solution-walk", "/api/qis-live/round",
    "/api/chats/brief",
    "/api/pyq/concept-card", "/api/models", "/api/contextualize_index",
    "/api/explain-page", "/api/pyq/concept-card/promote",
    # Studio spends the shared lane in a multi-step agent job; it was
    # the one lane route a signed-out caller could run (audit B).
    "/api/studio/run",
})

# --- rate limits + body caps (audit B, 2026-12-10) --------------------
# Per-instance token buckets (jeeguru.ratelimit): honest serverless
# limits, set far above real student use. (capacity, refill/sec) with
# capacity = one minute's worth, so bursts a student makes are fine.
_RATE_CLASSES = {
    "teacher": (30, 30 / 60),
    "walk": (10, 10 / 60),
    "studio": (6, 6 / 60),
    "tts": (180, 180 / 60),
    "models": (20, 20 / 60),
    "heavy": (2, 2 / 60),
    "write": (120, 120 / 60),
    "admin": (5, 5 / 60),
    # Super-admin panel reads: far above one owner browsing (list +
    # student + chat + load-more clicks), a wall for probing/scraping.
    "admin_panel": (60, 60 / 60),
    "read": (240, 240 / 60),
}
_RATE_ROUTES = {
    "/api/chat": "teacher", "/api/answer": "teacher",
    "/api/explain-page": "teacher", "/api/chats/brief": "teacher",
    "/api/pyq/concept-card": "teacher",
    "/api/pyq/concept-card/promote": "write",
    "/api/solution-walk": "walk", "/api/qis-live/round": "walk", "/api/studio/run": "studio",
    "/api/tts": "tts", "/api/models": "models",
    "/api/contextualize_index": "heavy",
    "/api/admin/export-chats": "admin",
    "/api/sync/import": "write", "/api/pyq/attempts": "write",
    "/api/walk-records": "write", "/api/error-logs": "write", "/api/reports": "write",
    "/api/cards": "write", "/api/config": "write",
    "/api/pyq/drill": "read",
    "/api/search": "read", "/api/pyq": "read",
    "/api/studio/job": "read", "/api/metrics": "read",
}
_LANE_ROUTES = frozenset({
    "/api/chat", "/api/answer", "/api/explain-page", "/api/chats/brief",
    "/api/pyq/concept-card", "/api/solution-walk", "/api/qis-live/round", "/api/studio/run"})
_LANE_MAX_CONCURRENT = 6
_BODY_CAPS = {
    "/api/chat": 6_500_000, "/api/answer": 6_500_000,
    "/api/explain-page": 2_000_000, "/api/chats/brief": 2_000_000,
    "/api/sync/import": 16_000_000,
    "/api/qis-live/round": 1_000_000, "/api/tts": 262_144, "/api/error-logs": 262_144, "/api/reports": 65_536,
    "/api/cards": 262_144, "/api/config": 262_144,
    "/api/models": 65_536, "/api/pyq/drill": 65_536,
    "/api/admin/export-chats": 65_536,
    "/api/pyq/concept-card": 262_144,
    "/api/pyq/concept-card/promote": 524_288,
    "/api/studio/memory/file": 262_144,
}
_BODY_CAP_DEFAULT = 1_000_000
_BODY_CAP_AUTH = 65_536
_TOO_FAST = ("You're going a little fast — wait a few seconds "
             "and try again.")

# Keys a client may never write to the server config on a hosted build:
# they steer where the teacher lane points and what it says, and the one
# caller that legitimately sets them is the local settings panel on a
# local install (where no cloud accounts exist). Only the harmless
# per-student settings (tts_voice, spaced_repeat) and port stay writable
# on hosted — everything else in the POST allow-list is lane-steering.
_HOSTED_CONFIG_FORBIDDEN = ("llm_api_key", "llm_keys", "llm_base_url",
                            "llm_system_prompt", "llm_model", "llm_provider",
                            "llm_providers", "llm_temperature", "llm_top_p",
                            "llm_max_tokens", "llm_vision_model", "top_k",
                            "rerank_enabled", "rerank_recall_pool",
                            "rerank_top_n", "contextual_retrieval",
                            "fusion_method", "crag_enabled")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def end_headers(self):
        for k, v in SECURITY_HEADERS:
            self.send_header(k, v)
        super().end_headers()

    def _body_length(self):
        """Content-Length as an int, or None when it is missing/garbage.

        A malformed header used to raise inside do_POST/do_PUT/do_DELETE
        with no handler around it — the connection just dropped.
        """
        try:
            return max(0, int(self.headers.get("Content-Length") or 0))
        except (TypeError, ValueError):
            return None

    def _client_ip(self):
        real = (self.headers.get("X-Real-IP") or "").strip()
        if real:
            return real
        fwd = (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        peer = getattr(self, "client_address", None)
        return fwd or (peer[0] if peer else "0.0.0.0")

    def _rate_identity(self):
        cookie = self.headers.get("Cookie") or ""
        for part in cookie.split(";"):
            k, _, v = part.partition("=")
            if k.strip() in ("jeeguru_session", "jeerag_session") and v.strip():
                return "s:" + hashlib.sha256(
                    v.strip().encode()).hexdigest()[:24]
        return "ip:" + self._client_ip()

    def _rate_ok(self, path):
        cls = _RATE_ROUTES.get(path)
        if cls is None and path.startswith("/api/sync/"):
            cls = "write"
        if cls is None and path.startswith("/api/admin-panel/"):
            cls = "admin_panel"
        if cls is None:
            return True
        capacity, refill = _RATE_CLASSES[cls]
        # Admin buckets key on IP, not session: rotating sessions
        # must not reset the probing budget.
        identity = ("ip:" + self._client_ip()) \
            if cls in ("admin", "admin_panel") \
            else self._rate_identity()
        ok, retry = ratelimit.allow(f"{cls}:{identity}", capacity, refill)
        if ok:
            return True
        self._json({"error": _TOO_FAST, "message": _TOO_FAST}, 429,
                   headers={"Retry-After": str(retry)})
        return False

    def _origin_ok(self):
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return True
        host = (self.headers.get("Host") or "").strip().lower()
        if urlparse(origin).netloc.lower() == host and host:
            return True
        self._json({"error": "That request came from another site, "
                             "so it was not run."}, 403)
        return False

    def _body_too_large(self, path, n):
        cap = _BODY_CAPS.get(path)
        if cap is None:
            cap = (_BODY_CAP_AUTH if path.startswith("/api/auth/")
                   else 16_000_000 if path.startswith("/api/sync/")
                   else _BODY_CAP_DEFAULT)
        if n <= cap:
            return False
        self._json({"error": "That was too large to send. "
                             "Try a smaller one."}, 413)
        return True

    def _json(self, obj, code=200, headers=None, cache_control=None):
        body = json.dumps(obj, default=str).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", cache_control or "no-store")
        for k, v in (headers or {}).items():
            for value in (v if isinstance(v, list) else [v]):
                self.send_header(k, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _audio(self, data: bytes, key: str | None = None):
        self.send_response(200)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Cache-Control", "private, max-age=86400")
        if key:
            # The clip's unit_key: the browser files the bytes under
            # exactly this key in its IndexedDB audio cache, and can
            # prove a fast-fired first chunk is a server unit's audio.
            self.send_header("X-Tts-Key", key)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # --- TRACK-8 cloud accounts (auth / sync / runs) --------------------
    # The modules live at the repo root (auth.py, sync.py, runs.py,
    # cloud_store.py) and are imported lazily inside these helpers: a
    # missing dependency or an unset JEEGURU_CLOUD_DATABASE_URL degrades
    # to an honest 503, never a boot failure. Contract:
    # tracks/results/TRACK-8-WIRING-REQUEST.md.
    def _cloud(self):
        import auth as cloud_auth
        import cloud_store
        import runs as cloud_runs
        import sync as cloud_sync
        return cloud_auth, cloud_store, cloud_runs, cloud_sync

    def _cloud_request(self, body=None):
        import auth as cloud_auth
        cookies = {}
        for part in (self.headers.get("Cookie") or "").split(";"):
            if "=" in part:
                k, v = part.split("=", 1)
                cookies[k.strip()] = v.strip()
        fwd = (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        ip = fwd or (self.client_address[0] if self.client_address else "0.0.0.0")
        host = (self.headers.get("Host") or "").strip().lower()
        # Cloudflare shelf worker proxies /api/* to this doorway and
        # forwards the shelf host it served the student from. OAuth
        # redirect_to must be that host, not the doorway host: the
        # PKCE verifier cookie is host-only on the shelf, so a
        # callback sent to the doorway host arrives cookieless and
        # the exchange fails. auth.py still validates the origin
        # against OAUTH_ORIGINS, so a spoofed header cannot become
        # an open redirect.
        fwd_host = (self.headers.get("X-Forwarded-Host") or "")
        fwd_host = fwd_host.split(",")[0].strip().lower()
        if fwd_host:
            host = fwd_host
        origin = f"https://{host}" if host else ""
        query = {k: v[0] for k, v in
                 parse_qs(urlparse(self.path).query).items()}
        return cloud_auth.Request(body or {}, cookies, ip,
                                  origin=origin, query=query)

    def _cloud_unavailable(self):
        self._json({"message":
                    "Cloud accounts are not configured on this server."}, 503)

    def _cloud_guard(self):
        """The cloud modules, or None after writing a 503."""
        try:
            mods = self._cloud()
        except Exception:
            self._cloud_unavailable()
            return None
        if not mods[1].configured():
            self._cloud_unavailable()
            return None
        return mods

    def _cloud_send(self, result):
        status, headers, body = result
        self._json(body, status, headers=headers)

    def _cloud_redirect(self, result):
        status, headers, _body = result
        self.send_response(status)
        for k, v in (headers or {}).items():
            for value in (v if isinstance(v, list) else [v]):
                self.send_header(k, value)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _cloud_account_id(self, mods):
        """Session cookie -> account id, writing 401/503 and returning
        None when there is no live session."""
        try:
            with mods[1].connect() as con:
                account = mods[0].current_account(
                    con, self._cloud_request().cookies)
        except Exception:
            self._cloud_unavailable()
            return None
        if not account:
            self._json({"message": "Sign in first."}, 401)
            return None
        return account["id"]

    def _cloud_configured(self):
        """True when cloud accounts are switched on for this server (the
        hosted build). A purely local install has no account system at
        all, so session gates stand down there — there is nobody to sign
        in as and the only user is the machine's owner."""
        try:
            return bool(self._cloud()[1].configured())
        except Exception:
            return False

    def _session_gate(self):
        """True when this request may proceed. On a cloud-configured
        server the caller must hold a live session (401/503 is written
        otherwise); on a local install there is nothing to check."""
        if not self._cloud_configured():
            return True
        mods = self._cloud_guard()
        if not mods:
            return False
        return self._cloud_account_id(mods) is not None

    def _has_session(self):
        """Session probe that never writes a response — used to shape
        what a public endpoint may reveal. Local installs count as
        signed in (single owner, no accounts)."""
        if not self._cloud_configured():
            return True
        try:
            mods = self._cloud()
            with mods[1].connect() as con:
                return bool(mods[0].current_account(
                    con, self._cloud_request().cookies))
        except Exception:
            return False

    def _cloud_sync_get(self, u):
        mods = self._cloud_guard()
        if not mods:
            return
        account_id = self._cloud_account_id(mods)
        if not account_id:
            return
        collection = u.path[len("/api/sync/"):]
        since = parse_qs(u.query).get("since", [None])[0]
        try:
            self._json(mods[3].pull(account_id, collection, since))
        except KeyError:
            self.send_error(404)
        except Exception:
            self._cloud_unavailable()

    def _cloud_run_get(self, u):
        mods = self._cloud_guard()
        if not mods:
            return
        account_id = self._cloud_account_id(mods)
        if not account_id:
            return
        run_id = u.path[len("/api/runs/"):]
        try:
            row = mods[2].get(account_id, run_id)
        except Exception:
            self._cloud_unavailable()
            return
        if row is None:
            self.send_error(404)
        else:
            self._json(row)

    def _admin_panel_get(self, u):
        """Super-admin read-only panel. Session first, then the
        hard-coded owner-email check inside admin_panel (server-side
        from accounts). Non-admin: 403, no data."""
        mods = self._cloud_guard()
        if not mods:
            return
        account_id = self._cloud_account_id(mods)
        if not account_id:
            return
        try:
            import admin_panel
            rest = u.path[len("/api/admin-panel/"):]
            qs = parse_qs(u.query)
            limit = qs.get("limit", [None])[0]
            offset = qs.get("offset", [None])[0]
            if rest == "students":
                result = admin_panel.students(account_id, limit, offset)
            elif rest.startswith("students/"):
                result = admin_panel.student(
                    account_id, unquote(rest[len("students/"):])[:200],
                    limit, offset)
            elif rest.startswith("chats/"):
                result = admin_panel.chat(
                    account_id, unquote(rest[len("chats/"):])[:200],
                    limit, offset)
            else:
                self.send_error(404)
                return
        except Exception:
            self._cloud_unavailable()
            return
        status = result.pop("status", 200 if result.get("ok") else 400)
        self._json(result, status)

    def tts_route(self, body):
        """POST /api/tts {text, mode} — mode 'text' returns the linearised
        speech text (for older frontends that split units client-side;
        the audio itself always comes from this route); mode
        'units' returns the linearised sentence units (the QIS voice
        standard: one unit played at a time); default mode returns MP3
        audio of the same words."""
        raw = str(body.get("text", ""))
        if not raw.strip():
            self._json({"error": "text required"}, 400)
            return
        if len(raw) > 30000:
            self._json({"error": "That is too much text to read aloud "
                                 "at once."}, 413)
            return
        cfg = config.load()
        voice = str(cfg.get("tts_voice") or "en-IN-NeerjaNeural")
        spoken = speech.linearise(raw)
        if not spoken:
            self._json({"error": "nothing speakable in that text"}, 400)
            return
        if str(body.get("mode", "")).lower() == "text":
            self._json({"ok": True, "text": spoken, "voice": voice})
            return
        if str(body.get("mode", "")).lower() == "units":
            # The spoken script (speech.spoken_units): not prose read
            # aloud but what the teacher says — framing line, spoken
            # signposts at headings, a check-in per section, key terms
            # kept as markers, and a kind per unit carrying its prosody.
            # Audio for a unit is the default mode with the unit's text
            # and kind — linearise is idempotent on its own output, so
            # the words are identical either way. "texts" rides along for
            # older cached frontends that expect plain string units.
            units = []
            for u in speech.spoken_units(raw):
                u = dict(u)
                u["key"] = speech.unit_key(voice, u["rate"], u["pitch"],
                                           u["text"])
                units.append(u)
            self._json({"ok": True, "voice": voice, "units": units,
                        "texts": [u["text"] for u in units]})
            return
        # Per-unit tone shaping: the unit's kind picks its prosody from
        # the one table (speech.UNIT_PROSODY); explicit rate/pitch from
        # the client is never trusted — kinds only.
        prosody = speech.UNIT_PROSODY.get(str(body.get("kind", "")), {})
        rate = prosody.get("rate", "+0%")
        pitch = prosody.get("pitch", "+0%")
        try:
            self._audio(tts_audio(spoken, voice, rate, pitch),
                        key=speech.unit_key(voice, rate, pitch, spoken))
        except Exception as e:
            self._json({"ok": False,
                        "error": "Voice is unavailable right now. "
                                 "Try again in a moment."}, 502)

    def do_GET(self):
        u = urlparse(self.path)
        if not self._rate_ok(u.path):
            return
        if u.path in ("/", "/index.html"):
            self._file(STATIC / "index.html", "text/html; charset=utf-8")
        elif u.path.startswith("/diagrams/"):
            # stored paths are data_dir-relative and already start with "diagrams/"
            rel = u.path.lstrip("/")
            p = (DATA_DIR / rel).resolve()
            if not str(p).startswith(str(DATA_DIR.resolve())) or not p.exists():
                self.send_error(404)
                return
            self._file(p, "image/png")
        elif u.path in ("/api/auth/google", "/api/auth/google/callback"):
            mods = self._cloud_guard()
            if mods:
                handler = (mods[0].google_start
                           if u.path == "/api/auth/google"
                           else mods[0].google_callback)
                try:
                    self._cloud_redirect(handler(self._cloud_request()))
                except Exception:
                    self.send_response(302)
                    self.send_header("Location", "/login?google=unavailable")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
        elif u.path == "/api/auth/session":
            mods = self._cloud_guard()
            if mods:
                try:
                    self._cloud_send(mods[0].session(self._cloud_request()))
                except Exception:
                    self._cloud_unavailable()
        elif u.path.startswith("/api/admin-panel/"):
            self._admin_panel_get(u)
        elif u.path.startswith("/api/sync/"):
            self._cloud_sync_get(u)
        elif u.path.startswith("/api/runs/"):
            self._cloud_run_get(u)
        elif u.path == "/api/stats":
            self._json(retrieve.stats())
        elif u.path == "/api/topics":
            kind = parse_qs(u.query).get("kind", [None])[0]
            self._json(retrieve.topics(kind=kind))
        elif u.path == "/api/config":
            cfg = dict(config.load())
            keys = cfg.pop("llm_keys", []) or []
            had_key = bool(str(cfg.pop("llm_api_key", "") or "").strip())
            if isinstance(keys, str):
                keys = keys.replace("\n", ",").split(",")
            n_keys = len([k for k in keys if str(k).strip()])
            # secrets never leave the server — only their presence
            cfg["llm_api_key_set"] = bool(had_key or n_keys)
            cfg["llm_keys_set"] = n_keys
            if not self._has_session():
                # Strangers learn only that a key exists — not the
                # provider, model, paths or tuning the full shape carries.
                cfg = {"llm_api_key_set": cfg["llm_api_key_set"],
                       "llm_keys_set": cfg["llm_keys_set"]}
            self._json(cfg)
        elif u.path == "/api/search":
            qs = parse_qs(u.query)
            q = qs.get("q", [""])[0]
            kind = qs.get("kind", [None])[0]
            try:
                k = max(1, min(int(qs.get("k", ["8"])[0]), 24))
            except ValueError:
                k = 8
            rerank = qs.get("rerank", ["false"])[0].lower() == "true"
            fusion = qs.get("fusion", ["rrf"])[0]
            contextual = qs.get("contextual", ["false"])[0].lower() == "true"
            try:
                from . import advanced_retrieve
                res = advanced_retrieve.advanced_search(
                    q, k=k, kind=kind, mode="auto",
                    use_loop=False, rerank=rerank, fusion=fusion,
                    contextual=contextual)
                hits = res["passages"]
                diags = res["diagrams"]
                method = res.get("method", "advanced")
                reranked = res.get("reranked", False)
            except Exception:
                hits = retrieve.search(q, kind=kind)
                diags = retrieve.diagrams_for(hits)
                method = "basic_bm25"
                reranked = False
            from .tracker import log_query
            log_query(q, hits, "search", account_id=_silent_account_id(self))
            # Search results are corpus-global (never per-user): a short
            # shared cache lets repeat searches skip the function entirely.
            self._json({"passages": hits, "diagrams": diags,
                        "method": method, "reranked": reranked},
                       cache_control="public, max-age=300, s-maxage=300")
        elif u.path == "/api/pyq/meta":
            # --- TRACK PYQ-DRILL R3: thin delegation to jeeguru.pyq_drill ---
            from . import pyq_drill
            self._json(pyq_drill.get_meta(retrieve.db_path()),
                       cache_control="public, max-age=300, s-maxage=300")
        elif u.path == "/api/pyq/daily-challenge":
            # Deterministic bank-derived sitting. There is no backend record:
            # the date is the complete, account-independent generation seed.
            from datetime import date
            from . import daily_challenge
            challenge_date = daily_challenge.request_date(
                parse_qs(u.query), date.today().isoformat())
            self._json(daily_challenge.generate(challenge_date, retrieve.db_path()),
                       cache_control="private, max-age=60")
        elif u.path == "/api/pyq/drill":
            from . import pyq_drill
            try:
                self._json(pyq_drill.get_drill(
                    pyq_drill.request_from_query(parse_qs(u.query)),
                    retrieve.db_path()))
            except ValueError as e:
                self._json({"error": str(e)}, 400)
        elif u.path.startswith("/api/pyq/question/"):
            from . import pyq_drill
            qid = unquote(u.path[len("/api/pyq/question/"):]).strip()
            if not qid:
                self._json({"error": "qid required"}, 400)
                return
            payload = pyq_drill.get_question(qid, retrieve.db_path())
            if payload is None:
                self._json({"error": f"unknown qid: {qid}"}, 404)
            else:
                self._json(payload,
                           cache_control="public, max-age=300, s-maxage=300")
        # --- end TRACK PYQ-DRILL R3 delegation ---
        elif u.path == "/api/free-limit":
            # Settings -> Model: today's shared-lane free allowance.
            import free_limit
            self._json(free_limit.status(_silent_account_id(self)))
        elif u.path == "/api/openrouter/free-models":
            # Live free-model list (never hardcoded; short cache).
            from . import openrouter_free
            self._json(openrouter_free.fetch_free_models())
        elif u.path == "/api/studio/job":
            # Guru Studio job snapshot for leave-and-return polling.
            # 404 "unknown" means this instance never saw (or recycled
            # away) the job; the client then offers Resume.
            from . import studio_agent
            # Owner-only: another student's jobId answers the same
            # 404 "unknown" as a recycled one — never confirm it
            # exists, never leak its goal or creations.
            job = studio_agent.get_job(
                parse_qs(u.query).get("id", [""])[0],
                self._studio_account_id())
            if job is None:
                self._json({"error": "unknown"}, 404)
            else:
                self._json(job)
        elif u.path == "/api/studio/memory":
            self.studio_memory_route("GET")
        elif u.path == "/api/studio/memory/file":
            self.studio_memory_route(
                "GET_FILE", name=parse_qs(u.query).get("name", [""])[0])
        elif u.path == "/api/pyq":
            # Structured question-bank search. Notes/PDF chunks are never
            # returned as question cards from this route.
            from . import pyq_bank
            qs = parse_qs(u.query)
            q = qs.get("q", [""])[0]
            try:
                k = max(1, min(int(qs.get("k", ["10"])[0]), 100))
            except ValueError:
                k = 10
            year = None
            if qs.get("year", [""])[0]:
                try:
                    year = int(qs["year"][0])
                except ValueError:
                    self._json({"error": "year must be an integer"}, 400)
                    return
            filters = dict(year=year,
                           subject=qs.get("subject", [None])[0],
                           exam=qs.get("exam", [None])[0],
                           chapter=qs.get("chapter", [None])[0],
                           qtype=qs.get("type", [None])[0],
                           db_path=retrieve.db_path())
            has_filter = any(value not in (None, "") for key, value in filters.items()
                             if key != "db_path")
            # Preserve the search-box contract: blank and unfiltered returns
            # a hint, not an arbitrary first page. Filters may list records.
            if not q.strip() and not has_filter:
                rows = []
            else:
                # Every meaningful term first; OR only as a recall fallback.
                rows = pyq_bank.search_questions(q, k, operator="AND", **filters)
                if not rows and q.strip():
                    rows = pyq_bank.search_questions(q, k, operator="OR", **filters)
            con = retrieve.connect()
            try:
                years = {str(r["year"]): r["n"] for r in con.execute(
                    "SELECT year, COUNT(*) n FROM questions "
                    "GROUP BY year ORDER BY year DESC")}
            except sqlite3.OperationalError:
                years = {}
            finally:
                con.close()
            payload = {"questions": rows, "passages": rows, "diagrams": [],
                       "years": years}
            if not q.strip() and not any((year, qs.get("subject", [None])[0],
                                          qs.get("exam", [None])[0],
                                          qs.get("chapter", [None])[0],
                                          qs.get("type", [None])[0])):
                payload["hint"] = "add ?q=<topic>, e.g. ?q=rotation&year=2024"
            self._json(payload, cache_control="public, max-age=300, s-maxage=300")
        elif u.path == "/api/diagrams":
            q = parse_qs(u.query).get("q", [""])[0]
            try:
                from . import caption
                self._json({"diagrams": caption.search(q)})
            except Exception as e:
                self._json({"diagrams": [], "error": "Diagrams are unavailable right now."})
        elif u.path == "/api/cards":
            # The legacy deck is personal study data; on a hosted build
            # it sits behind the same session as everything else. (The
            # React app's one read of it — importing cards this browser
            # saved while signed out — runs after sign-in, so it keeps
            # working.)
            if not self._session_gate():
                return
            from . import review
            self._json({"due": review.due(), "stats": review.stats()})
        elif u.path == "/api/metrics":
            self._json(metrics_snapshot())
        elif u.path == "/api/tracker":
            # Topic counts come from the server query log — students'
            # questions, so hosted callers must be signed in. The log is
            # shared on the instance: only the caller's own rows count.
            if not self._session_gate():
                return
            from .tracker import summary
            try:
                days = int(parse_qs(u.query).get("days", ["7"])[0])
            except (TypeError, ValueError):
                self._json({"error": "days must be an integer"}, 400)
                return
            account_id = _tracker_account_id(self)
            if account_id is _TRACKER_UNAVAILABLE:
                self._json({"error": "Study history is unavailable right now."}, 503)
                return
            self._json(summary(days, account_id=account_id))
        elif u.path == "/api/health":
            cfg = config.load()
            try:
                idx, idx_ok = retrieve.stats(), True
            except Exception as e:
                idx, idx_ok = {"error": f"{type(e).__name__}: {e}"}, False
            if not self._has_session():
                # Public shape: enough for an up/down check, nothing
                # about the index, provider or model.
                self._json({"ok": True, "service": "jeeguru-web",
                            "index_ok": idx_ok})
                return
            self._json({
                "ok": True,
                "service": "jeeguru-web",
                "version": __version__,
                "uptime_s": round(time.time() - _STARTED, 1),
                "index_ok": idx_ok,
                "index": idx,
                "llm": {
                    "configured": bool((cfg.get("llm_base_url") or "").strip()),
                    "provider": cfg.get("llm_provider") or "openai",
                    "model": cfg.get("llm_model"),
                },
            })
        elif u.path == "/api/formulas":
            # formula harvest over the best-matching pages of a topic
            qs = parse_qs(u.query)
            q = qs.get("q", [""])[0]
            try:
                k = max(1, min(int(qs.get("k", ["6"])[0]), 12))
            except ValueError:
                k = 6
            if not q.strip():
                self._json({"topic": "", "sections": [],
                            "hint": "add ?q=<topic>, e.g. ?q=friction&k=6"})
                return
            try:
                from . import formulas
                sections = formulas.collect(q, k=k)
                for s in sections:
                    s["images"] = [{"path": p, "url": "/" + p}
                                   for p in s.get("images", [])]
                self._json({"topic": q, "sections": sections})
            except Exception as e:
                self._json({"topic": q, "sections": [],
                            "error": "Formulas are unavailable right now."})
        elif u.path == "/api/concept-sheets":
            try:
                from . import concept_sheet
                self._json(concept_sheet.index(),
                           cache_control="private, max-age=300")
            except Exception as e:
                self._json({"error": "Concept sheets are unavailable right now. Try again later."}, 500)
        elif u.path == "/api/concept-sheet":
            qs = parse_qs(u.query)
            chapter = qs.get("chapter", qs.get("q", [""]))[0]
            topic = qs.get("topic", [""])[0] or None
            try:
                from . import concept_sheet
                self._json(concept_sheet.build(chapter, topic),
                           cache_control="private, max-age=300")
            except Exception as e:
                self._json({"chapter": chapter, "covered": False,
                            "sources": [], "formulas": [], "symbols": [],
                            "concepts": [],
                            "gap": "This concept sheet is unavailable right now. Try again later."}, 500)
        elif u.path == "/api/recent":
            # The recent-question log is students' own words — hosted
            # callers must be signed in, and only ever see their own.
            if not self._session_gate():
                return
            from .tracker import recent
            try:
                lim = int(parse_qs(u.query).get("limit", ["10"])[0])
            except ValueError:
                lim = 10
            account_id = _tracker_account_id(self)
            if account_id is _TRACKER_UNAVAILABLE:
                self._json({"error": "Study history is unavailable right now."}, 503)
                return
            self._json({"queries": recent(lim, account_id=account_id)})
        elif u.path == "/api/page":
            # OCR text of one page (the text behind every /pdfpage/ image)
            qs = parse_qs(u.query)
            file = qs.get("file", [""])[0]
            try:
                page = int(qs.get("page", ["0"])[0])
            except ValueError:
                page = 0
            if not file or page < 1:
                self._json({"error": "file and page required (?file=F&page=N)"}, 400)
                return
            out = retrieve.page_text(file, page)
            if not out:
                self.send_error(404)
                return
            self._json(out)
        elif u.path == "/api/providers":
            # live health of every configured LLM endpoint (ensemble-aware)
            if not self._session_gate():
                return
            try:
                from jeeguru.llm.manager import llm_manager
                self._json(llm_manager(config.load()).health())
            except Exception as e:
                self._json({"ok": False, "providers": [],
                            "error": type(e).__name__})
        elif u.path.startswith("/pdfpage/"):
            # /pdfpage/<url-encoded file>/<1-based page>.png
            rest = u.path[len("/pdfpage/"):]
            fname, _, tail = rest.rpartition("/")
            fname = unquote(fname)
            m = re.match(r"^(\d+)\.png$", tail)
            if not m:
                self.send_error(404)
                return
            png = render_page(fname, int(m.group(1)))
            if png is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Cache-Control", "public, max-age=86400")
            self.send_header("Content-Length", str(len(png)))
            self.end_headers()
            self.wfile.write(png)
        elif u.path.startswith("/static/"):
            p = (STATIC / u.path[len("/static/"):]).resolve()
            if not str(p).startswith(str(STATIC.resolve())):
                self.send_error(404)
                return
            self._file(p, mimetypes.guess_type(str(p))[0] or "application/octet-stream")
        else:
            self.send_error(404)

    @staticmethod
    def _cache_control(p) -> str:
        """Cache class by content stability: vendored assets and icons are
        immutable for a year; the HTML shell must revalidate; app code gets
        a day of browser caching plus a week of stale-while-revalidate,
        with ETag revalidation (see _file) once stale. On the hosted
        deployment every /static/* request is a function invocation, so a
        warm browser cache is what keeps repeat visits off the function;
        derived images (diagrams, page renders) cache for a day."""
        try:
            rel = p.resolve().relative_to(STATIC.resolve()).as_posix()
        except Exception:
            return "public, max-age=86400"  # /diagrams/, /pdfpage/ renders
        if rel.startswith(("vendor/", "icons/")) or rel == "manifest.webmanifest":
            return "public, max-age=31536000, immutable"
        if rel == "index.html":
            return "no-cache"
        return "public, max-age=86400, stale-while-revalidate=604800"

    @staticmethod
    def _etag_for(p) -> str:
        """Cheap validator from size + mtime — no file read needed."""
        try:
            st = Path(p).stat()
            return f'"{st.st_size:x}-{st.st_mtime_ns:x}"'
        except Exception:
            return ""

    def _file(self, p, ctype):
        p = Path(p)
        etag = self._etag_for(p)
        if etag and etag in (self.headers.get("If-None-Match") or ""):
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", self._cache_control(p))
            self.end_headers()
            return
        try:
            body = p.read_bytes()
        except Exception:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", self._cache_control(p))
        if etag:
            self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        u = urlparse(self.path)
        if not self._origin_ok() or not self._rate_ok(u.path):
            return
        if u.path in _LANE_ROUTES:
            key = "lane:" + self._rate_identity()
            if not ratelimit.acquire(key, _LANE_MAX_CONCURRENT):
                self._json({"error": _TOO_FAST, "message": _TOO_FAST}, 429,
                           headers={"Retry-After": "10"})
                return
            try:
                self._do_POST(u)
            finally:
                ratelimit.release(key)
            return
        self._do_POST(u)

    def _do_POST(self, u):
        n = self._body_length()
        if n is None:
            self._json({"error": "Content-Length must be an integer"}, 400)
            return
        if self._body_too_large(u.path, n):
            return
        try:
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            body = {}
        if not isinstance(body, dict):
            self._json({"error": "JSON object required"}, 400)
            return
        if u.path in _SESSION_POST_ROUTES and not self._session_gate():
            # Teacher-lane and server-state routes: on the hosted build
            # the login wall is on the API too, not just the screens.
            return
        if u.path in ("/api/chat", "/api/answer"):
            # An image-only ask (a screenshot of a question, no typed
            # words) is a real question: the handlers validate the
            # images themselves and substitute the image-only wording.
            if not str(body.get("question", "")).strip() \
                    and not body.get("images"):
                self._json({"error": "question required"}, 400)
                return
            if (body.get("mode") or "auto") not in ("quick", "auto", "deep"):
                self._json({"error": "mode must be quick, auto or deep"}, 400)
                return
            if body.get("kind") not in (None, "", "notes", "pyq"):
                self._json({"error": "kind must be notes, pyq or null"}, 400)
                return
            # Teacher guardrail, at the front door: undress/sexualise
            # requests are refused plainly BEFORE retrieval or any
            # model call, identically on the shared lane and the
            # student's own-model lane (both pass through here).
            refusal = guardrail.check(body.get("question", ""))
            if refusal:
                if u.path == "/api/chat":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Cache-Control", "no-cache")
                    self.end_headers()
                    self.wfile.write(sse("delta", {"t": refusal}))
                    self.wfile.write(sse("done", {"pyq_choice": []}))
                else:
                    self._json({
                        "question": str(body.get("question", "")),
                        "answer": refusal,
                        "passages": [], "diagrams": [], "pyq": [],
                        "pyq_candidates": [], "guardrail": True,
                    })
                return
        if u.path == "/api/pyq/drill":
            # --- TRACK PYQ-DRILL R3: JSON twin of GET /api/pyq/drill ---
            from . import pyq_drill
            try:
                self._json(pyq_drill.get_drill(body, retrieve.db_path()))
            except ValueError as e:
                self._json({"error": str(e)}, 400)
            return
        # --- end TRACK PYQ-DRILL R3 ---
        if u.path == "/api/models":
            try:
                from jeeguru.llm import byo
                self._json({"models": byo.fetch_models(body)})
            except Exception as e:
                self._json({"error": f"Provider models error: {e}"}, 400)
        elif u.path == "/api/config":
            if not self._session_gate():
                return
            allowed = ("llm_base_url", "llm_model", "llm_api_key", "llm_keys",
                       "llm_vision_model", "tts_voice", "top_k", "port", "spaced_repeat",
                       "llm_temperature", "llm_top_p", "llm_max_tokens",
                       "llm_system_prompt", "llm_provider", "llm_providers",
                       "rerank_enabled", "rerank_recall_pool", "rerank_top_n",
                       "contextual_retrieval", "fusion_method", "crag_enabled")
            if self._cloud_configured():
                # Hosted build: even a signed-in client cannot steer the
                # teacher lane or rewrite its instructions — those come
                # from the deployment's environment only.
                allowed = tuple(k for k in allowed
                                if k not in _HOSTED_CONFIG_FORBIDDEN)
            updates = {k: v for k, v in body.items()
                       if k in allowed
                       and not (k in ("llm_api_key", "llm_keys") and "…" in str(v))}
            for numk, cast in (("llm_temperature", float), ("llm_top_p", float),
                               ("llm_max_tokens", int), ("top_k", int)):
                if numk in updates:
                    try:
                        updates[numk] = cast(updates[numk])
                    except (TypeError, ValueError):
                        updates.pop(numk)
            if updates:
                try:
                    from jeeguru.llm.manager import reset_manager
                    reset_manager()  # drop the cached manager so new settings bind
                except Exception:
                    pass
            resp = {"ok": True, **config.save(updates)}
            # The saved config carries secret values (the lane key, the
            # concept-cards token); a response never echoes them — the
            # same rule GET /api/config already follows. Presence only.
            keys = resp.pop("llm_keys", []) or []
            if isinstance(keys, str):
                keys = keys.replace("\n", ",").split(",")
            resp["llm_keys_set"] = len([k for k in keys if str(k).strip()])
            resp["llm_api_key_set"] = bool(
                str(resp.pop("llm_api_key", "") or "").strip()
                or resp["llm_keys_set"])
            resp["concept_cards_github_token_set"] = bool(
                str(resp.pop("concept_cards_github_token", "") or "").strip())
            self._json(resp)
        elif u.path == "/api/cards":
            if not self._session_gate():
                return
            from . import review
            try:
                if str(body.get("action", "add")) == "grade":
                    res = review.grade(
                        int(body["id"]), int(body.get("score", 4)))
                    self._json({"ok": True,
                                "interval": (res or {}).get("interval"),
                                "card": res})
                elif str(body.get("action")) == "delete":
                    ok = review.delete(body.get("id"))
                    self._json({"ok": ok, "deleted": bool(ok)}, 200 if ok else 404)
                else:
                    cid = review.add(str(body.get("question", ""))[:500],
                                     str(body.get("answer", ""))[:4000],
                                     body.get("file"), body.get("page"),
                                     body.get("diagram"), body.get("topic"))
                    self._json({"ok": True, "id": cid})
            except Exception as e:
                self._json({"ok": False, "error": "That card could not "
                            "be saved. Try again."}, 400)
        elif u.path == "/api/chats/brief":
            self.chat_brief(body)
        elif u.path == "/api/admin/export-chats":
            self.admin_export_chats(body)
        elif u.path == "/api/chat":
            self.chat_stream(body)
        elif u.path == "/api/explain-page":
            self.explain_page_stream(body)
        elif u.path == "/api/answer":
            self.answer_json(body)
        elif u.path in ("/api/auth/signup", "/api/auth/login",
                        "/api/auth/logout", "/api/auth/claim",
                        "/api/auth/forgot-password",
                        "/api/auth/reset-password",
                        "/api/auth/magic-link",
                        "/api/auth/token-session",
                        "/api/auth/invite",
                        "/api/auth/change-email",
                        "/api/auth/reauthenticate",
                        "/api/auth/delete-account",
                        "/api/auth/change-password"):
            mods = self._cloud_guard()
            if mods:
                handler = {"/api/auth/signup": mods[0].signup,
                           "/api/auth/login": mods[0].login,
                           "/api/auth/logout": mods[0].logout,
                           "/api/auth/claim": mods[0].claim,
                           "/api/auth/forgot-password": mods[0].forgot_password,
                           "/api/auth/reset-password": mods[0].reset_password,
                           "/api/auth/magic-link": mods[0].magic_link,
                           "/api/auth/token-session": mods[0].token_session,
                           "/api/auth/invite": mods[0].invite,
                           "/api/auth/change-email": mods[0].change_email,
                           "/api/auth/reauthenticate": mods[0].reauthenticate,
                           "/api/auth/delete-account": mods[0].delete_account,
                           "/api/auth/change-password": mods[0].change_password}[u.path]
                try:
                    self._cloud_send(handler(self._cloud_request(body)))
                except Exception:
                    self._cloud_unavailable()
        elif u.path == "/api/sync/import":
            mods = self._cloud_guard()
            if mods:
                account_id = self._cloud_account_id(mods)
                if account_id:
                    try:
                        self._json(mods[3].import_local(account_id, body))
                    except KeyError:
                        self.send_error(404)
                    except Exception:
                        self._cloud_unavailable()
        elif u.path == "/api/pyq/attempts":
            mods = self._cloud_guard()
            if mods:
                account_id = self._cloud_account_id(mods)
                if account_id:
                    try:
                        import attempts as cloud_attempts
                        self._json(cloud_attempts.record(account_id, body))
                    except Exception:
                        self._cloud_unavailable()
        elif u.path == "/api/walk-records":
            mods = self._cloud_guard()
            if mods:
                account_id = self._cloud_account_id(mods)
                if account_id:
                    try:
                        import walk_records as cloud_walk_records
                        self._json(cloud_walk_records.record(account_id, body))
                    except Exception:
                        self._cloud_unavailable()
        elif u.path == "/api/error-logs":
            mods = self._cloud_guard()
            if mods:
                account_id = self._cloud_account_id(mods)
                if account_id:
                    try:
                        import error_logs as cloud_error_logs
                        self._json(cloud_error_logs.record(account_id, body))
                    except Exception:
                        self._cloud_unavailable()
        elif u.path == "/api/reports":
            mods = self._cloud_guard()
            if mods:
                account_id = self._cloud_account_id(mods)
                if account_id:
                    try:
                        import user_reports as cloud_reports
                        self._json(cloud_reports.record(account_id, body))
                    except Exception:
                        self._cloud_unavailable()
        elif u.path == "/api/tts":
            self.tts_route(body)
        elif u.path == "/api/solution-walk":
            self.solution_walk_route(body)
        elif u.path == "/api/qis-live/round":
            self.qis_live_route(body)
        elif u.path == "/api/studio/run":
            self.studio_run_route(body)
        elif u.path == "/api/pyq/concept-card":
            self.concept_card_route(body)
        elif u.path == "/api/pyq/concept-card/promote":
            self.concept_card_promote_route(body)
        elif u.path == "/api/contextualize_index":
            lim = body.get("limit")
            try:
                from . import contextual_retrieval
                result = contextual_retrieval.contextualize_index(
                    limit=int(lim) if lim is not None else None)
                self._json(result)
            except Exception as e:
                self._json({"error": "That could not be done right now. "
                            "Try again later."}, 400)
        else:
            self.send_error(404)

    def do_PUT(self):
        """PUT /api/sync/{collection} — TRACK-8 cloud push; also
        PUT /api/studio/memory/file?name= (one notebook page)."""
        u = urlparse(self.path)
        if not self._origin_ok() or not self._rate_ok(u.path):
            return
        if u.path == "/api/studio/memory/file":
            n = self._body_length()
            if n is None:
                self._json({"error": "Content-Length must be an integer"}, 400)
                return
            if self._body_too_large(u.path, n):
                return
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
            except Exception:
                body = {}
            if not isinstance(body, dict):
                self._json({"error": "JSON object required"}, 400)
                return
            self.studio_memory_route(
                "PUT_FILE", body,
                name=parse_qs(u.query).get("name", [""])[0])
            return
        if not u.path.startswith("/api/sync/"):
            self.send_error(404)
            return
        n = self._body_length()
        if n is None:
            self._json({"error": "Content-Length must be an integer"}, 400)
            return
        if self._body_too_large(u.path, n):
            return
        try:
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            body = {}
        if not isinstance(body, dict):
            self._json({"error": "JSON object required"}, 400)
            return
        mods = self._cloud_guard()
        if not mods:
            return
        account_id = self._cloud_account_id(mods)
        if not account_id:
            return
        collection = u.path[len("/api/sync/"):]
        try:
            self._json(mods[3].push(account_id, collection, body))
        except KeyError:
            self.send_error(404)
        except Exception:
            self._cloud_unavailable()

    def do_DELETE(self):
        """DELETE /api/cards?id=N (id also accepted as a JSON body field)."""
        u = urlparse(self.path)
        if not self._origin_ok():
            return
        if u.path == "/api/cards":
            if not self._session_gate():
                return
            from . import review
            n = self._body_length()
            if n is None:
                self._json({"error": "Content-Length must be an integer"}, 400)
                return
            if self._body_too_large(u.path, n):
                return
            try:
                body = json.loads(self.rfile.read(n) or b"{}") if n else {}
            except Exception:
                body = {}
            cid = body.get("id") or parse_qs(u.query).get("id", [None])[0]
            ok = review.delete(cid) if cid is not None else False
            self._json({"ok": ok, "deleted": bool(ok)}, 200 if ok else 404)
        elif u.path == "/api/studio/memory":
            self.studio_memory_route("DELETE")
        elif u.path == "/api/studio/memory/file":
            self.studio_memory_route(
                "DELETE_FILE",
                name=parse_qs(u.query).get("name", [""])[0])
        else:
            self.send_error(404)

    def solution_walk_route(self, body):
        """POST /api/solution-walk — Interactive Solution walk for one answer.

        Body: {question, answer, passages?, scope?}. The walk is a second
        pass over the answer's own evidence — see jeeguru.walk. The reply
        is an SSE stream, like /api/chat: `status` events carry the real
        generation stage in plain words while the walk is built, then a
        `walk` event carries the walk, or an `error` event explains the
        failure. Pre-stream states stay plain JSON: 400 for a malformed
        request, 501 when no teacher is configured (walks unsupported on
        this server). Generation failures arrive inside the stream, so
        the student always sees the stages that did happen first.
        """
        _metrics_inc("requests_total")
        from . import walk as walk_mod
        cfg = config.load()
        # Same provider resolution as every other generation route: a
        # student's own (BYO) model in the body wins outright. The walk
        # missed this merge, so BYO students' walks silently generated on
        # the server lane and refused whenever that lane was down — while
        # their asks, on their own provider, worked.
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self._json({"error": f"Provider config error: {e}"}, 400)
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        if not byo_cfg:
            # Daily free walks: peek only here — a cached walk or a
            # reconnect join must still serve at the cap. The count
            # happens in walk.py when a fresh generation truly starts.
            try:
                import free_limit
                _fl_account = _silent_account_id(self)
                cfg["_free_limit_account"] = _fl_account
                cfg["_free_limit_exhausted"] = not free_limit.peek(
                    _fl_account, "walks")
            except Exception:
                cfg["_free_limit_exhausted"] = False
        # Pre-stream validation, so the honest non-stream states keep
        # their status codes: a malformed request is a 400 and a server
        # with no teacher configured is a 501, exactly as before.
        question = str(body.get("question") or "").strip()
        answer = str(body.get("answer") or "").strip()
        if not question or not answer:
            _metrics_inc("requests_errors")
            self._json({"error": "question and answer are required"}, 400)
            return
        if not byo_cfg:
            from . import llm as _llm
            if not _llm.configured(cfg):
                _metrics_inc("requests_errors")
                self._json(
                    {"error": "No teacher is configured, so step-by-step "
                              "walks cannot be generated."}, 501)
                return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

        _send_lock = threading.Lock()
        _hb_stop = threading.Event()
        _gone = threading.Event()

        def send(ev, data):
            # A dropped student connection must never kill generation
            # (2026-12-10: cancel/reconnect continues the walk). The
            # build runs to completion and caches; a re-press joins it
            # or serves the finished walk. Writes after the drop are
            # simply skipped.
            if _gone.is_set():
                return
            try:
                with _send_lock:
                    self.wfile.write(sse(ev, data))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                _gone.set()

        def progress(stage, message):
            send("status", {"stage": stage, "message": message})

        threading.Thread(
            target=_sse_heartbeat,
            args=(self.wfile, _send_lock, _hb_stop), daemon=True).start()
        try:
            result = walk_mod.walk_for_request(body, cfg, on_stage=progress)
            send("walk", result)
        except ValueError as e:
            _metrics_inc("requests_errors")
            send("error", {"message": str(e)})
        except Exception as e:
            # Never let the stream die silent (2026-12-12: 3 min of
            # Planning, then the panel vanished with no error). Any
            # failure shape becomes an error event the client renders
            # as plain words + Try again.
            _metrics_inc("requests_errors")
            out = {"message": str(e) if isinstance(e, RuntimeError)
                   else "The walk could not be generated this time.",
                   "detail": f"{type(e).__name__}: {e}"}
            # The real provider error, when generation preserved it:
            # the client records it in the device error log; the
            # student-facing line above stays as it is.
            detail = getattr(e, "detail", None)
            if detail and detail != str(e):
                out["detail"] = detail
            send("error", out)
        finally:
            _hb_stop.set()
        send("done", {})

    def qis_live_route(self, body):
        """POST /api/qis-live/round — one live-teacher round (flagged).
        SSE status -> round -> done. Flag JEEGURU_QIS_LIVE off = 501
        plain words; today's walk untouched. BYO merge mirrors
        solution_walk_route."""
        from . import qis_live
        cfg = config.load()
        if not qis_live.enabled(cfg):
            self._json({"error": "The live teacher is not switched on yet."}, 501)
            return
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self._json({"error": f"Provider config error: {e}"}, 400)
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        if not str(body.get("question") or "").strip():
            self._json({"error": "question is required"}, 400)
            return
        if not byo_cfg:
            from . import llm as _llm
            if not _llm.configured(cfg):
                self._json({"error": "No teacher is configured."}, 501)
                return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        lock = threading.Lock(); stop = threading.Event(); gone = threading.Event()
        def send(ev, data):
            if gone.is_set(): return
            try:
                with lock:
                    self.wfile.write(sse(ev, data)); self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                gone.set()
        threading.Thread(target=_sse_heartbeat,
                         args=(self.wfile, lock, stop), daemon=True).start()
        try:
            result = qis_live.generate_round(
                body, cfg, on_stage=lambda st, m: send("status", {"stage": st, "message": m}))
            send("round", result)
        except ValueError as e:
            send("error", {"message": str(e)})
        except Exception:
            send("error", {"message": "The live teacher could not write this round. Your board is still there — try again."})
        finally:
            stop.set()
        send("done", {})

    def _studio_account_id(self):

        """Account a Studio job binds to, resolved the memory/recall
        way: session -> account via _silent_account_id; a local
        install (no cloud) is the single owner "local". Signed out
        on a cloud server returns None — there is no anonymous
        session identity to bind to, so the job stays joinable only
        by a signed-out request carrying its (full-UUID) jobId."""
        account_id = _silent_account_id(self)
        if not account_id and not self._cloud_configured():
            account_id = "local"
        return account_id

    def studio_run_route(self, body):
        """POST /api/studio/run — Guru Studio agent workspace job.

        Body: {jobId, goal, provider?, effort?}. SSE stream of plan /
        step / subtask / artefact / error / done events (see
        jeeguru.studio_agent). The job runs in its own thread in the
        in-memory registry: a dropped connection never kills it, and
        re-POSTing the same jobId rejoins with a replay of the plan,
        step states and artefacts so far, then live events. Provider
        (BYO) merge and effort follow solution_walk_route exactly, so
        both lanes behave the same. Unlike the walk there is no 501:
        with no teacher configured the job still plans
        deterministically and builds from the bank.
        """
        _metrics_inc("requests_total")
        from . import studio_agent
        cfg = config.load()
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self._json({"error": f"Provider config error: {e}"}, 400)
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        job_id = str(body.get("jobId") or "").strip()
        goal = str(body.get("goal") or "").strip()
        if not job_id or not goal:
            _metrics_inc("requests_errors")
            self._json({"error": "jobId and goal are required"}, 400)
            return
        chat = None
        if byo_cfg:
            chat = _agent_chat(cfg)
        else:
            from . import llm as _llm
            if _llm.configured(cfg):
                chat = _agent_chat(cfg)
        deps = studio_agent.default_deps(chat)
        # Per-student memory, account resolved the walk-records way:
        # session -> account, never blocking the job. Signed-out on a
        # cloud server means no memory; a local install is one owner.
        account_id = self._studio_account_id()
        deps.account_id = account_id
        if account_id:
            deps.memory_store = studio_agent.memory_store(account_id)
            if account_id != "local":
                # Past-chat recall reads this account's own stored
                # chats only (account bound in every query). The
                # local single-owner install has no cloud chats, so
                # recall stays unset and the job skips it honestly.
                deps.recall = lambda terms: \
                    studio_agent.search_past_chats(account_id, terms)
        fields = body.get("fields") if isinstance(
            body.get("fields"), dict) else None
        job = studio_agent.start_job(job_id, goal, deps, fields=fields)
        if job is None:
            # This jobId belongs to another account: replay nothing,
            # confirm nothing — same answer as an unknown job.
            self._json({"error": "unknown"}, 404)
            return
        replay, live = job.attach()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

        _send_lock = threading.Lock()
        _hb_stop = threading.Event()
        _gone = threading.Event()

        def send(ev, data):
            # A dropped student connection must never kill the job:
            # it keeps running in the registry and a re-POST of the
            # same jobId rejoins it. Writes after the drop are skipped
            # and this handler simply stops listening.
            if _gone.is_set():
                return
            try:
                with _send_lock:
                    self.wfile.write(sse(ev, data))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                _gone.set()

        threading.Thread(
            target=_sse_heartbeat,
            args=(self.wfile, _send_lock, _hb_stop), daemon=True).start()
        try:
            for ev, data in replay:
                send(ev, data)
                if ev == "done" or _gone.is_set():
                    return
            while live is not None and not _gone.is_set():
                try:
                    ev, data = live.get(timeout=1.0)
                except Exception:
                    continue
                send(ev, data)
                if ev == "done":
                    break
        finally:
            _hb_stop.set()
            if live is not None:
                job.detach(live)

    def studio_memory_route(self, method, body=None, name=""):
        """The student's own Guru notebook — a folder of .md files,
        visible, editable, deletable, account-scoped (401 signed out
        on a cloud server; the single local owner on a local
        install). Storage rides the private settings sync record;
        see jeeguru.studio_agent.

        GET    /api/studio/memory            -> {files, storage}
        GET    /api/studio/memory/file?name= -> {name, markdown, updatedAt}
        PUT    /api/studio/memory/file?name= -> same (create/update)
        DELETE /api/studio/memory/file?name= -> {name, deleted}
        DELETE /api/studio/memory            -> {files: [], storage}
        """
        from . import studio_agent
        if self._cloud_configured():
            mods = self._cloud_guard()
            if not mods:
                return
            account_id = self._cloud_account_id(mods)
            if not account_id:
                return
        else:
            account_id = "local"
        store = studio_agent.memory_store(account_id)
        try:
            if method == "GET":
                self._json({"files": store.list_files(),
                            "storage": store.storage})
            elif method == "GET_FILE":
                self._json(store.read_file(name))
            elif method == "PUT_FILE":
                markdown = (body or {}).get("markdown")
                if not isinstance(markdown, str):
                    self._json({"error": "markdown is required"}, 400)
                    return
                self._json(store.write_file(
                    name or (body or {}).get("name") or "", markdown))
            elif method == "DELETE_FILE":
                self._json(store.delete_file(name))
            else:
                self._json(store.delete_all())
        except studio_agent.MemoryFileNotFound as e:
            self._json({"error": str(e)}, 404)
        except studio_agent.MemoryError as e:
            self._json({"error": str(e)}, 400)

    def concept_card_route(self, body):
        """POST /api/pyq/concept-card — AI Revise Concept card for one PYQ.

        Body: {qid}. Status codes carry the honest states the frontend
        parses, mirroring solution_walk_route: 400 for a malformed request
        or a record too damaged to teach from, 404 for an unknown qid,
        501 when no teacher is configured, 502 when generation failed.
        """
        _metrics_inc("requests_total")
        from . import concept_card
        cfg = config.load()
        # Same provider resolution as every other generation route: a
        # student's own (BYO) model in the body wins outright. The card
        # route missed this merge, so BYO students' cards silently
        # generated on the server lane — while their asks, on their own
        # provider, worked.
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self._json({"error": f"Provider config error: {e}"}, 400)
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        try:
            self._json(concept_card.card_for_request(body, cfg))
        except LookupError as e:
            _metrics_inc("requests_errors")
            self._json({"error": str(e)}, 404)
        except ValueError as e:
            _metrics_inc("requests_errors")
            self._json({"error": str(e)}, 400)
        except RuntimeError as e:
            _metrics_inc("requests_errors")
            msg = str(e)
            if msg == "no_llm":
                self._json(
                    {"error": "No teacher is configured, so concept cards "
                              "cannot be generated."}, 501)
            else:
                self._json({"error": msg}, 502)

    def concept_card_promote_route(self, body):
        """POST /api/pyq/concept-card/promote — promote a per-account card
        into the shared concept-cards store. Body: {qid, card}. The card is
        re-validated against the real question record server-side; the
        first good card for a question wins. Answers {ok, stored}."""
        from . import concept_card
        cfg = config.load()
        try:
            stored = concept_card.promote_for_request(body, cfg)
            self._json({"ok": True, "stored": bool(stored)})
        except LookupError as e:
            self._json({"error": str(e)}, 404)
        except ValueError as e:
            self._json({"error": str(e)}, 400)
        except Exception:
            self._json({"error": "That card could not be shared right "
                        "now. Try again later."}, 502)

    def chat_brief(self, body):
        """POST /api/chats/brief — fold older chat turns into a brief.

        The browser owns compaction (see jeeguru/compaction.py): at idle
        time it sends the turns that have aged out of the verbatim tail
        plus the current brief, and this route makes the ONE small lane
        call that folds them in. The server keeps no copy — the brief
        lives on the student's device, and the stored chat is never
        read or written here. Lane failure is an honest error; the
        client simply retries at a later idle moment and the chat keeps
        working uncompacted meanwhile.
        """
        turns = body.get("turns")
        if not isinstance(turns, list) or not turns:
            self._json({"error": "turns required"}, 400)
            return
        clean = []
        total = 0
        for t in turns[:200]:
            if not isinstance(t, dict) or t.get("role") not in ("user", "assistant"):
                continue
            content = str(t.get("content", ""))[:20000]
            total += len(content)
            clean.append({"role": t["role"], "content": content})
        if not clean or total > 200000:
            self._json({"error": "turns empty or too large"}, 400)
            return
        cfg = config.load()
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self._json({"error": f"Provider config error: {e}"}, 400)
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        if not (cfg.get("llm_base_url") or "").strip():
            self._json({"error": "no LLM endpoint configured"}, 503)
            return
        old_pinned = [str(p) for p in body.get("pinned") or []
                      if isinstance(p, str) and p.strip()][:40]
        try:
            from . import compaction
            brief, pinned = compaction.fold_brief(
                str(body.get("brief") or ""), old_pinned, clean,
                _agent_chat(cfg), cfg)
        except Exception as e:
            self._json({"error": f"brief fold failed: {type(e).__name__}"}, 502)
            return
        self._json({"brief": brief, "pinned": pinned,
                    "version": compaction.BRIEF_VERSION,
                    "turns": len(clean)})

    def admin_export_chats(self, body):
        """POST /api/admin/export-chats — run the chat export once.

        Admin-only: gated by the EXPORT_SECRET env value sent as the
        X-Export-Secret header, never by a student session (this route
        is deliberately NOT in _SESSION_POST_ROUTES). With the target
        repo unconfigured the run is a dry run — JSONL is built and
        counted, nothing is written anywhere. The response carries
        counts and watermarks only; chat contents never leave through
        this route. See jeeguru/chat_export.py.
        """
        from . import chat_export
        cfg = chat_export.config_from_env()
        if not cfg["secret"]:
            self._json({"error": "export not configured"}, 503)
            return
        if not chat_export.secret_matches(
                cfg, self.headers.get("X-Export-Secret") or ""):
            self._json({"error": "unauthorized"}, 401)
            return
        try:
            result = chat_export.run_export(cfg)
        except Exception as e:
            self._json({"error": f"{type(e).__name__}: {e}"}, 502)
            return
        result.pop("files_text", None)  # counts only — never contents
        self._json(result)

    def answer_json(self, body):
        """POST /api/answer — one-shot JSON RAG answer (curl / scripting / agents).

        Same retrieval + LLM path as /api/chat, without the SSE stream.
        """
        question = str(body.get("question", ""))
        if not question.strip() and not body.get("images"):
            self._json({"error": "question required"}, 400)
            return
        if len(question) > QUESTION_MAX_CHARS:
            self._json({"error": _too_long_message(question)}, 413)
            return
        cfg = config.load()
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self._json({"error": f"Provider config error: {e}"}, 400)
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        try:
            images = _clean_ask_images(body, cfg.get("llm_model") or "", cfg)
        except AskImagesError as e:
            self._json({"error": str(e)}, 400)
            return
        if images and not question.strip():
            question = IMAGE_ONLY_QUESTION
        # Answer cache: first-turn questions only (history-shaped answers
        # depend on the thread). A hit skips retrieval AND generation.
        # Walk memory: a first-turn ask can still continue a guided
        # walk (same chat, or the same question walked from a drill).
        # When a record matches, the answer cache is bypassed — its
        # stored answers were written without the walk's facts.
        walk_account = _silent_account_id(self)
        walk_context = _walk_context_for(self, body, question,
                                         account_id=walk_account)
        cache_key = None
        # The answer cache is lane-blind (Suyash's parity ruling,
        # 2026-12-10): a BYO student's first-turn ask reads and writes
        # the shared cache exactly like a server-lane ask — an answer
        # their own model generated is served to later students, and a
        # stored answer is served to them, with the same rules.
        if not walk_context and not (body.get("history") or []) \
                and not body.get("history_brief") \
                and not body.get("web_evidence") and not images:
            cache_key = answer_cache_key(
                question, body.get("mode") or "auto", body.get("kind") or None, body.get("effort"))
            hit = _answer_cache_get(cache_key)
            if hit is not None and walk_account:
                # The first walk check above had no PYQs yet, so it could
                # not see a walk that matches only by the PYQ this
                # question resolves to (walked from a drill, re-asked
                # here in different words). A matching walk still takes
                # the live path — the stored answer was written without
                # the walk's facts. First-turn asks have no history, so
                # the raw question resolves exactly like retrieval's.
                walk_context = _walk_context_for(
                    self, body, question, pyq=_related_pyq(question),
                    account_id=walk_account)
                if walk_context:
                    hit = None
                    cache_key = None
            if hit is not None:
                from .tracker import log_query
                log_query(question, hit["ctx"].get("passages", []), "answer",
                          account_id=walk_account)
                self._json({**_cached_ctx(hit), "question": question,
                            "answer": hit["answer"]},
                           headers={"X-Jeeguru-Cache": "hit"})
                return
        limit_msg = _free_limit_gate(self, body, "answers", byo_cfg,
                                     account_id=walk_account)
        if limit_msg:
            self._json({"question": question, "answer": limit_msg,
                        "passages": [], "diagrams": [], "pyq": [],
                        "pyq_candidates": [], "free_limit_reached": True})
            return
        # Photo ask: transcribe first so notes retrieval searches the
        # photo's own text, not the typed caption alone.
        search_question, photo_text, photo_refusal = \
            _photo_search_question(question, images, cfg, byo_cfg)
        if photo_refusal:
            self._json({"question": question, "answer": photo_refusal,
                        "passages": [], "diagrams": [], "pyq": [],
                        "pyq_candidates": [], "guardrail": True})
            return
        res = answer_retrieval(search_question, cfg, body)
        if images:
            res["photo_transcription"] = photo_text
            note = _photo_citation_note(images, photo_text,
                                        res.get("passages"))
            if note:
                res["citation_note"] = note
        pending_search = _pending_search_requests(res, body)
        if pending_search:
            self._json({"pending_search": pending_search,
                        "pending_web": _pending_web_requests(res, body),
                        "search_request": True,
                        "question": question, "answer": None})
            return
        pending_web = _pending_web_requests(res, body)
        if pending_web:
            # The agent chose a web search only the caller's browser can
            # run: hand the requests back unanswered (no teaching yet);
            # the caller re-posts with web_evidence + agent_web set.
            self._json({"pending_web": pending_web,
                        "web_search_request": True,
                        "question": question, "answer": None})
            return
        hits, diags, pyq = res["passages"], res["diagrams"], res["pyq"]
        if not walk_context:
            walk_context = _walk_context_for(self, body, question,
                                             pyq=pyq,
                                             account_id=walk_account)
        from .tracker import log_query
        log_query(question, hits, "answer", account_id=walk_account)
        out = {**res, "question": question, "answer": None}
        # No not-covered short-circuit: the teaching call always runs.
        # res["notes_covered"] steers the prompt (beyond-notes teaching
        # when the notes are silent); res["not_covered"] is metadata only.
        if not (cfg.get("llm_base_url") or "").strip():
            out["note"] = ("no LLM endpoint configured — passages only; set "
                           "llm_base_url via POST /api/config or config.json")
            self._json(out)
            return
        try:
            from jeeguru.llm.manager import llm_manager
            ctx = context_from_passages(question, hits, res.get("vision"), res.get("web"))
            teach_q = _teach_question(question, res)
            if photo_text:
                teach_q += ("\n\n(Question text read from the "
                            "student's photo:\n" + photo_text + ")")
            messages = build_messages(teach_q,
                                      body.get("history") or [],
                                      cfg, ctx, diags, pyq=pyq, evidence=res.get("evidence"),
                                      notes_covered=res.get("notes_covered", True),
                                      twin_authorised=bool(res.get("twin_authorised")),
                                      web_supplied=bool(res.get("web")),
                                      history_brief=str(body.get("history_brief") or ""),
                                      history_pinned=body.get("history_pinned"),
                                      walk_context=walk_context,
                                      images=images,
                                      history_chat=_agent_chat(cfg))
            temp = float(cfg.get("llm_temperature", 0.2))
            mgr = byo.manager(byo_cfg, cfg) if byo_cfg else llm_manager(cfg)
            raw = "".join(
                mgr.chat(messages, temp, _max_tokens(cfg, messages))).strip()
            clean, chosen = parse_pyq_choice(raw, pyq)
            clean = enforce_generated_practice(
                clean, bool(res.get("twin_authorised")))
            chosen = _full_pyq_records(chosen)
            out["answer"] = clean
            out["pyq_candidates"] = pyq
            out["pyq"] = chosen
        except Exception as e:
            if byo_cfg:
                out["generation_failed"] = True
                out["error"] = byo.provider_error(e, byo_cfg)
                self._json(out, 502)
                return
            # Retrieval succeeded — degrade to passages-only (like the
            # no-LLM case above) instead of surfacing a raw provider error.
            # The note stays student-facing: no internal error class names.
            out["generation_failed"] = True
            out["note"] = "answer generation unavailable — passages only"
        if cache_key and not walk_context and out.get("answer"):
            # Cache the answer with the CHOSEN pyq set, so a hit replays
            # the same practice cards the original response carried.
            # Never cache a walk-aware answer under the plain question
            # key: the cache is shared across chats (and accounts on a
            # warm instance), so a later ask without that walk would be
            # served an answer that talks about a walk it never took.
            cache_ctx = {**res, "pyq": out["pyq"],
                         "pyq_candidates": out.get("pyq_candidates", pyq)}
            _answer_cache_put(cache_key, {"ctx": cache_ctx, "answer": out["answer"]})
        self._json(out)

    def chat_stream(self, body):
        question = str(body.get("question", ""))
        if len(question) > QUESTION_MAX_CHARS:
            # Visible limit at input time — never silently drop pasted text
            # (Round 3 defect: a two-question paste lost Q.8 to a [:2000] cut).
            self._json({"error": _too_long_message(question)}, 413)
            return
        history = body.get("history") or []
        cfg = config.load()
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self.send_response(400)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(sse("error", {"message": f"Provider config error: {e}"}))
            self.wfile.write(sse("done", {}))
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        # Attached images: validated against the model that will
        # actually receive them (BYO model when one is set). A refusal
        # here is a plain JSON 400 — streamChat surfaces its `error`
        # text to the student and into Settings → Model errors.
        try:
            images = _clean_ask_images(body, cfg.get("llm_model") or "", cfg)
        except AskImagesError as e:
            self._json({"error": str(e)}, 400)
            return
        if images and not question.strip():
            question = IMAGE_ONLY_QUESTION
        _metrics_inc("requests_total")
        # Answer cache: first-turn, tool-free questions only. A hit replays
        # the stored context + answer, skipping retrieval and generation.
        # Lane-blind, exactly as /api/answer (parity ruling, 2026-12-10).
        # Walk memory bypass: same rule as /api/answer — a stored answer
        # was written without the walk's facts, so a matching record
        # always takes the live path.
        walk_account = _silent_account_id(self)
        walk_context = _walk_context_for(self, body, question,
                                         account_id=walk_account)
        cache_key = None
        cache_hit = None
        if not walk_context and not history and not body.get("tools") \
                and not body.get("history_brief") \
                and not body.get("web_evidence") and not images:
            cache_key = answer_cache_key(
                question, body.get("mode") or "auto", body.get("kind") or None, body.get("effort"))
            cache_hit = _answer_cache_get(cache_key)
        if cache_hit is not None and walk_account:
            # Same PYQ-only walk check as /api/answer: the first walk
            # check had no PYQs yet, so a walk that matches only by the
            # PYQ this question resolves to must still take the live path.
            walk_context = _walk_context_for(
                self, body, question, pyq=_related_pyq(question),
                account_id=walk_account)
            if walk_context:
                cache_hit = None
                cache_key = None
        # Open SSE before retrieval so the UI can report actual search stages.
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        if cache_hit is not None:
            self.send_header("X-Jeeguru-Cache", "hit")
        self.end_headers()

        _send_lock = threading.Lock()

        def send(ev, data):
            try:
                with _send_lock:
                    self.wfile.write(sse(ev, data))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                raise SystemExit

        def progress(stage, message):
            send("status", {"stage": stage, "message": message})

        # Same idle-stream guard as the walk route: first-token silence
        # on a slow lane must not read as a dropped connection. The stop
        # event is set by send() on the terminal frame (done/error):
        # before 2026-12-10 this route passed a fresh Event nobody set,
        # so pings kept writing into a finished stream and a long
        # first-token silence could still read client-side as
        # "error decoding response body" at ~32 s with no retry.
        _hb_stop = threading.Event()
        _send_plain = send

        def send(ev, data):  # noqa: F811 - wraps the send above
            try:
                _send_plain(ev, data)
            finally:
                if ev in ("done", "error", "no_llm"):
                    _hb_stop.set()

        threading.Thread(
            target=_sse_heartbeat,
            args=(self.wfile, _send_lock, _hb_stop),
            daemon=True).start()

        progress("planning", "Preparing your evidence search")
        if cache_hit is not None:
            ctx = _cached_ctx(cache_hit)
            send("context", ctx)
            from .tracker import log_query
            log_query(question, ctx.get("passages", []), "chat",
                      account_id=walk_account)
            send("delta", {"t": cache_hit["answer"]})
            # The cached ctx's pyq IS the chosen set (see answer_json).
            send("done", {"pyq_choice": list(ctx.get("pyq", []))})
            return
        limit_msg = _free_limit_gate(self, body, "answers", byo_cfg,
                                     account_id=walk_account)
        if limit_msg:
            send("delta", {"t": limit_msg})
            send("done", {"pyq_choice": [], "free_limit_reached": True})
            return
        # Photo ask: transcribe first so notes retrieval searches the
        # photo's own text, not the typed caption alone.
        if images:
            progress("reading", "Reading your photo")
        search_question, photo_text, photo_refusal = \
            _photo_search_question(question, images, cfg, byo_cfg)
        if photo_refusal:
            send("delta", {"t": photo_refusal})
            send("done", {"pyq_choice": []})
            return
        try:
            res = answer_retrieval(search_question, cfg, body,
                                   on_progress=progress, on_event=send)
            if images:
                res["photo_transcription"] = photo_text
                note = _photo_citation_note(images, photo_text,
                                            res.get("passages"))
                if note:
                    res["citation_note"] = note
        except Exception as e:
            send("error", {"message": f"Retrieval unavailable: {e}"})
            send("done", {})
            return
        pending_search = _pending_search_requests(res, body)
        if pending_search:
            # Slice 3: the agent's search tools run in the student's
            # browser over its on-device index. Pause before teaching;
            # the client re-posts with search_evidence + agent_search.
            send("search_request", {"requests": pending_search,
                                    "web_requests": _pending_web_requests(res, body)})
            send("done", {"search_pending": True})
            return
        pending_web = _pending_web_requests(res, body)
        if pending_web:
            # The agent chose a web search, and only the student's browser
            # can run it (the providers answer there, not from this
            # server). Pause BEFORE any teaching streams: the client runs
            # the requests and re-posts the same ask with the results as
            # web_evidence + agent_web set, and this exchange continues.
            send("web_search_request", {"requests": pending_web})
            send("done", {"web_pending": True})
            return
        hits, diags, pyq = res["passages"], res["diagrams"], res["pyq"]
        if not walk_context:
            walk_context = _walk_context_for(self, body, question,
                                             pyq=pyq,
                                             account_id=walk_account)
        send("context", res)
        from .tracker import log_query
        log_query(question, hits, "chat", account_id=walk_account)
        # No not-covered short-circuit: the teaching call always runs
        # (see answer_json). The context event above still carries the
        # honest coverage metadata for the UI's cited-count badge.
        if not (cfg.get("llm_base_url") or "").strip():
            send("no_llm", {"message": "No LLM endpoint configured — showing "
                          "retrieved passages only. Set it in ⚙ Settings."})
            send("done", {})
            return
        try:
            from jeeguru.llm.manager import llm_manager
            ctx = context_from_passages(question, hits, res.get("vision"), res.get("web"))
            if res.get("method") == "agent_teacher":
                progress("writing", "Writing the answer")
            teach_q = _teach_question(question, res)
            if photo_text:
                teach_q += ("\n\n(Question text read from the "
                            "student's photo:\n" + photo_text + ")")
            messages = build_messages(teach_q,
                                      history, cfg, ctx, diags,
                                      pyq=pyq, evidence=res.get("evidence"),
                                      notes_covered=res.get("notes_covered", True),
                                      twin_authorised=bool(res.get("twin_authorised")),
                                      web_supplied=bool(res.get("web")),
                                      history_brief=str(body.get("history_brief") or ""),
                                      history_pinned=body.get("history_pinned"),
                                      walk_context=walk_context,
                                      images=images,
                                      history_chat=_agent_chat(cfg))

            # Stream answer via LLM provider (openai, anthropic, opencode2api, ...)
            temp = float(cfg.get("llm_temperature", 0.2))
            mgr = byo.manager(byo_cfg, cfg) if byo_cfg else llm_manager(cfg)
            _metrics_inc("llm_requests_total")
            llm_t0 = time.time()

            # --- optional in-stream tool loop ({"tools": true}) -----------
            use_tools = bool(body.get("tools", False))
            _tools = None
            if use_tools:
                try:
                    from . import tools as _tools_mod
                    _tools = _tools_mod
                    block = _tools.SYSTEM_PROMPT_BLOCK()
                    if block and messages and messages[0].get("role") == "system":
                        messages[0]["content"] += "\n\n" + block
                except Exception:
                    use_tools = False  # degrade silently to plain RAG chat

            tool_re = re.compile(r"^TOOL\s+([a-z_]+)\s+(\{.*\})\s*$")
            MAX_TOOL_ROUNDS = 4

            def _run_marker(name, args_json):
                """Execute one TOOL marker: emit tool + tool_result, feed back."""
                nonlocal tool_rounds
                tool_rounds += 1
                tool_id = f"t{tool_rounds}"
                try:
                    args = json.loads(args_json)
                    if not isinstance(args, dict):
                        args = {}
                except Exception:
                    args = {}
                send("tool", {"id": tool_id, "name": name, "args": args})
                tt = time.time()
                try:
                    res_tool = _tools.execute(name, args, timeout_s=8, cfg=cfg)
                except Exception as te:
                    res_tool = {"ok": False, "error": f"{type(te).__name__}: {te}"}
                if not isinstance(res_tool, dict):
                    res_tool = {"ok": False, "error": "bad tool payload"}
                send("tool_result", {"id": tool_id, "name": name,
                                     "ok": bool(res_tool.get("ok", False)),
                                     "payload": res_tool,
                                     "ms": round((time.time() - tt) * 1000, 1)})
                try:
                    payload_s = json.dumps(res_tool, ensure_ascii=False)
                except Exception:
                    payload_s = "{}"
                messages.append({"role": "system",
                                 "content": (f"TOOL_RESULT {name}: {payload_s[:2048]}"
                                             "\nUse these results when answering. Do not "
                                             "call more tools unless another one is "
                                             "really needed; then give your final answer.")})

            tool_rounds = 0
            last_tool_key = None
            answer_parts = []  # exact delta payloads, for the answer cache
            stream_ok = True   # False if the stream broke mid-answer
            while True:
                buf = ""
                saw_marker = False
                had_output = False
                try:
                    for delta in mgr.chat(messages, temp, _max_tokens(cfg, messages)):
                        had_output = True
                        buf += delta
                        while "\n" in buf:
                            line, buf = buf.split("\n", 1)
                            # Markers are matched on every turn, final turn
                            # included: with the round budget spent the
                            # execute branch below is closed, so a stray
                            # marker lands in the suppress branch instead
                            # of reaching the student as answer text.
                            m = tool_re.match(line) if use_tools else None
                            if m and tool_rounds < MAX_TOOL_ROUNDS:
                                key = (m.group(1), m.group(2))
                                if key == last_tool_key and tool_rounds > 0:
                                    pass  # same tool call twice: ignore it
                                else:
                                    last_tool_key = key
                                    saw_marker = True
                                    _run_marker(m.group(1), m.group(2))
                            elif m:
                                pass  # suppress stray markers in the final turn
                            else:
                                line = strip_qids(line)
                                answer_parts.append(line + "\n")
                                send("delta", {"t": line + "\n"})
                    if buf:
                        m = tool_re.match(buf) if use_tools else None
                        if m and tool_rounds < MAX_TOOL_ROUNDS:
                            key = (m.group(1), m.group(2))
                            if key == last_tool_key and tool_rounds > 0:
                                pass  # same tool call twice: ignore it
                            else:
                                last_tool_key = key
                                saw_marker = True
                                _run_marker(m.group(1), m.group(2))
                        elif m:
                            pass
                        else:
                            buf = strip_qids(buf)
                            answer_parts.append(buf)
                            send("delta", {"t": buf})
                except SystemExit:
                    raise
                except Exception:
                    if not had_output and tool_rounds == 0:
                        raise
                    stream_ok = False  # partial answer — never cache it
                    break
                if not use_tools:
                    break
                if not saw_marker:
                    # A turn with no marker IS the answer: the model has
                    # stopped calling tools. Calling it again on the same
                    # messages only re-generates (and re-streams) the same
                    # answer, so stop here.
                    break
            full = "".join(answer_parts)
            if not full.strip():
                # The model spent its tool rounds but produced no answer
                # text (a marker-only final turn counts: streamed marker
                # lines are not answer text). Say so plainly instead of
                # ending the turn on an empty answer.
                send("delta", {"t": "The teacher could not finish this answer. Please ask again — the sources below still show the right pages.\n"})

            clean, chosen = parse_pyq_choice(full, pyq)
            clean = enforce_generated_practice(
                clean, bool(res.get("twin_authorised")))
            chosen = _full_pyq_records(chosen)
            if cache_key and not walk_context and stream_ok and clean.strip():
                cache_ctx = {**res, "pyq": chosen,
                             "pyq_candidates": pyq}
                _answer_cache_put(cache_key, {"ctx": cache_ctx, "answer": clean})
            _metrics_inc("llm_latency_ms", (time.time() - llm_t0) * 1000)
            send("done", {"pyq_choice": chosen})
        except SystemExit:
            raise
        except Exception as e:
            _metrics_inc("requests_errors")
            _metrics_inc("llm_requests_errors")
            if byo_cfg:
                send("error", {"message": byo.provider_error(e, byo_cfg)})
            else:
                # Student-facing only — internal error class names never
                # reach the answer area (the client renders its outage state).
                send("error", {"message": "The teacher can't be reached right "
                                          "now — please try again in a moment."})
            # Terminal frame always: without it the client reader hits
            # a bare close and reports a transport failure instead of
            # this honest error (2026-12-10 first-ask defect).
            send("done", {})

    def explain_page_stream(self, body):
        """POST /api/explain-page — agent explainer for one scanned page.

        The model starts from the page's indexed text and diagram count
        and decides itself whether it also needs the previous/next page
        (``open_page``) or a look at the actual page image
        (``open_page_image``) before teaching — the same TOOL marker
        protocol and SSE shape as /api/chat. The ``done`` payload is
        honest about the evidence: which pages were read, and whether
        the model actually saw the page image (vision) or worked from
        extracted text only.
        """
        file = str(body.get("file", "")).strip()
        try:
            page = int(body.get("page", 0))
        except (TypeError, ValueError):
            page = 0
        if not file or page < 1:
            self._json({"error": "file and page required"}, 400)
            return
        cfg = config.load()
        byo_cfg = None
        try:
            from jeeguru.llm import byo
            byo_cfg = byo.parse(body.get("provider") or body.get("providerConfig"))
        except Exception as e:
            self._json({"error": f"Provider config error: {e}"}, 400)
            return
        if byo_cfg:
            cfg = {**cfg, "_byo": byo_cfg, "llm_base_url": byo_cfg["base_url"],
                   "llm_model": byo_cfg["model"], "llm_api_key": "<browser-only>"}
        cfg = _apply_effort(cfg, body)
        # A page explanation is one deliberate tap, not an interactive
        # chat turn: give the lane longer to produce its first token
        # than the chat path's 15 s budget, or a slow-but-alive lane
        # reads as "unreachable" here.
        cfg = {**cfg, "llm_first_event_timeout": 60}
        pt = retrieve.page_text(file, page)
        if not pt:
            self._json({"error": "This page is not in the index, so there "
                                  "is no page text to explain from."}, 404)
            return
        total_pages = None
        try:
            con = retrieve.connect()
            try:
                row = con.execute(
                    "SELECT pages FROM files WHERE file=?", (file,)).fetchone()
                total_pages = row["pages"] if row else None
            finally:
                con.close()
        except Exception:
            total_pages = None
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

        def send(ev, data):
            try:
                self.wfile.write(sse(ev, data))
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                raise SystemExit

        def progress(stage, message):
            send("status", {"stage": stage, "message": message})

        if not (cfg.get("llm_base_url") or "").strip():
            send("no_llm", {"message": "No LLM endpoint configured — set it "
                                       "in Settings."})
            send("done", {})
            return

        from . import agent_teacher, harness, tools as _tools

        diagrams = pt.get("diagrams") or []
        consulted = [page]
        looked = False
        saw_image = False
        # ONE harness (2026-12-11): explain-page is a surface of the
        # same teacher as chat/QIS/Studio — all tools, context that
        # follows the student. start_page = where they tapped;
        # page = where they are now if they moved mid-explanation.
        try:
            start_page = int(body.get("start_page") or page)
        except (TypeError, ValueError):
            start_page = page
        ctx = harness.SurfaceContext(
            surface="explain_page", file=file, page=page,
            start_page=start_page)
        system = harness.system_prompt(ctx, max_calls=3) + (
            "\n\nYou are given the page's extracted text. Extraction "
            "from handwriting is imperfect — trust the structure, and "
            "if a formula or a diagram is unclear, LOOK at the page "
            "image (open_page_image) before teaching it. The "
            "explanation itself: what this page is about, the core "
            "idea, the derivation or result step by step, and what an "
            "examiner would test from it.")
        seed = (
            f"FILE: {file}\n"
            f"PAGE: {page}" + (f" of {total_pages}" if total_pages else "") + "\n"
            f"DIAGRAMS ON THIS PAGE: {len(diagrams)}\n\n"
            f"EXTRACTED TEXT OF PAGE {page}:\n"
            + (pt.get("text") or "").strip()[:4500]
        )
        messages = [{"role": "system", "content": system},
                    {"role": "user", "content": seed}]
        progress("reading", f"Reading page {page}")
        try:
            chat = _agent_chat(cfg)
            tool_calls = 0
            direct = ""
            for _round in range(3):
                reply = chat(messages, temperature=0.0)
                markers = [(n, a) for n, a in
                           agent_teacher.TOOL_RE.findall(reply or "")
                           if n in harness.ALL_TOOLS]
                if not markers:
                    direct = (reply or "").strip()
                    break
                messages.append({"role": "assistant", "content": reply})
                for name, args_json in markers:
                    if tool_calls >= 3:
                        break
                    try:
                        args = json.loads(args_json)
                        if not isinstance(args, dict):
                            args = {}
                    except Exception:
                        args = {}
                    if name in ("open_page", "open_page_image"):
                        args["file"] = file  # viewer owns the file
                        try:
                            args["page"] = max(1, min(
                                int(args.get("page") or page), 9999))
                        except (TypeError, ValueError):
                            args["page"] = page
                    tool_calls += 1
                    if name == "open_page_image":
                        looked = True
                        progress("reading", f"Looking at page {args['page']} closely")
                    elif name == "open_page":
                        progress("reading", f"Reading page {args['page']} too")
                    else:
                        progress("reading", "Checking one more thing")
                    res_tool = _tools.execute(
                        name, args, cfg=cfg,
                        timeout_s=30 if name == "open_page_image" else 10)
                    if not isinstance(res_tool, dict):
                        res_tool = {"ok": False, "error": "bad tool payload"}
                    if name == "open_page" and res_tool.get("ok"):
                        p = res_tool.get("page")
                        if isinstance(p, int) and p not in consulted:
                            consulted.append(p)
                    if name == "open_page_image" and res_tool.get("vision_available"):
                        saw_image = True
                        p = args["page"]
                        if p not in consulted:
                            consulted.append(p)
                    payload_s = json.dumps(res_tool, ensure_ascii=False,
                                           default=str)
                    messages.append({
                        "role": "system",
                        "content": (f"TOOL_RESULT {name}: {payload_s[:3000]}\n"
                                    "Use this when teaching. Call another "
                                    "tool only if the page still cannot be "
                                    "explained without it.")})
            progress("writing", "Writing the explanation")
            produced = 0
            if direct and len(direct) > 200:
                produced = len(direct)
                for line in direct.split("\n"):
                    send("delta", {"t": line + "\n"})
            else:
                messages.append({
                    "role": "user",
                    "content": "Now write the explanation of the page for "
                               "the student. No more tool calls."})
                if byo_cfg:
                    mgr = byo.manager(byo_cfg, cfg)
                else:
                    from jeeguru.llm.manager import llm_manager
                    mgr = llm_manager(cfg)
                buf = ""
                for chunk in mgr.chat(messages, 0.3, 2600):
                    buf += chunk
                    while "\n" in buf:
                        line, buf = buf.split("\n", 1)
                        if agent_teacher.TOOL_RE.match(line.strip()):
                            continue
                        produced += len(line) + 1
                        send("delta", {"t": line + "\n"})
                if buf.strip() and not agent_teacher.TOOL_RE.match(buf.strip()):
                    produced += len(buf)
                    send("delta", {"t": buf})
            if produced == 0:
                # A lane that answers with an empty completion must read
                # as an honest failure with a retry, never a silent
                # empty panel.
                send("error", {"message": "The teacher couldn't write the "
                                          "explanation this time — please "
                                          "try again in a moment."})
                send("done", {})
                return
            send("done", {"pages": sorted(consulted), "vision": saw_image,
                          "looked": looked, "diagrams": len(diagrams)})
        except SystemExit:
            raise
        except Exception as e:
            _metrics_inc("requests_errors")
            _metrics_inc("llm_requests_errors")
            if byo_cfg:
                send("error", {"message": byo.provider_error(e, byo_cfg)})
            else:
                send("error", {"message": "The teacher can't be reached "
                                          "right now — please try again "
                                          "in a moment."})
            send("done", {})


def serve(port=None):
    port = port or config.load()["port"]
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"jeeguru web UI: http://127.0.0.1:{port}")
    httpd.serve_forever()


if __name__ == "__main__":
    serve()
