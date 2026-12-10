"""Per-instance rate limiting (security audit B, 2026-12-10).

Token buckets held in process memory. Honest limits: on Vercel each
warm function instance keeps its own buckets, so the real ceiling is
(limit x warm instances) and buckets reset when an instance recycles.
That still stops the abuse that matters here — one script hammering
the shared free model lane, the voice lane, or a write route through
one connection — at ₹0 and with no new service. A shared store
(Upstash/Redis, or counters in the existing Supabase) would make the
limits exact across instances; that is a deliberate later decision,
not silently assumed (see REPORT-B).

Buckets are keyed by (route class, identity) where identity is a hash
of the session cookie when present (per student, no database trip)
and the client address otherwise. Limits are set far above what a
real student does; they exist to cut scripts, not study.
"""
from __future__ import annotations

import threading
import time

_lock = threading.Lock()
_buckets: dict[str, list] = {}      # key -> [tokens, last_seen]
_inflight: dict[str, int] = {}      # key -> concurrent count
_MAX_KEYS = 20000


def allow(key: str, capacity: float, refill_per_sec: float,
          now: float | None = None) -> tuple[bool, int]:
    """Take one token. Returns (allowed, retry_after_seconds)."""
    now = time.monotonic() if now is None else now
    with _lock:
        if len(_buckets) > _MAX_KEYS:
            # Drop buckets that have refilled to full and gone quiet;
            # they carry no information worth keeping.
            stale = [k for k, (tok, seen) in _buckets.items()
                     if now - seen > 3600]
            for k in stale:
                del _buckets[k]
        tokens, seen = _buckets.get(key, (capacity, now))
        tokens = min(capacity, tokens + (now - seen) * refill_per_sec)
        if tokens >= 1.0:
            _buckets[key] = [tokens - 1.0, now]
            return True, 0
        _buckets[key] = [tokens, now]
        retry = int((1.0 - tokens) / refill_per_sec) + 1 \
            if refill_per_sec > 0 else 60
        return False, max(1, retry)


def acquire(key: str, max_concurrent: int) -> bool:
    """Claim a concurrency slot; False when already at the cap."""
    with _lock:
        if _inflight.get(key, 0) >= max_concurrent:
            return False
        _inflight[key] = _inflight.get(key, 0) + 1
        return True


def release(key: str) -> None:
    with _lock:
        left = _inflight.get(key, 0) - 1
        if left > 0:
            _inflight[key] = left
        else:
            _inflight.pop(key, None)


def reset() -> None:
    """Tests only."""
    with _lock:
        _buckets.clear()
        _inflight.clear()
