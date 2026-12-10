"""Shared Revise Concept card store — cards live on the ``concept-cards``
branch of the jeeguru GitHub repo (Suyash's branch model, 2026-12-09: master
holds code, ``data-site`` holds the PYQ data site, ``concept-cards`` holds
generated concept cards).

Shape: one JSON file per card at
``cards/<subject>/<chapter>/<qid>.json`` — one file per card keeps every
auto-commit tiny (a few KB), makes a bad card a one-file delete, and the
subject/chapter sharding keeps any single directory listing small while the
server derives the exact path from the question record it already has.

Reads never hit GitHub per request: the store loads the branch's card tree
once (cold start / first use), keeps an in-memory index, and on a miss does
at most one targeted fetch for that qid's file (bounded staleness across
Vercel instances). Writes land in memory + a local spool file immediately
(the student's answer never waits on GitHub), then a background worker
commits the file to the branch through the GitHub Git Data API with
retries; unpushed cards are re-queued on later lookups, so a failed push
never loses the card on a warm instance and never breaks a request.

The write credential is ``JEEGURU_GITHUB_TOKEN`` (fine-grained PAT, jeeguru
repo, Contents read/write) read from the server environment only — it is
never sent to the client. Without it the store still reads the public
branch and serves generated cards from memory/spool; pushes are queued
and logged until the token exists.

Eviction: every envelope carries ``generationVersion``. Bumping
``GENERATION_VERSION`` makes older cards invisible (treated as a miss and
regenerated on the next miss, overwriting the same file). A single bad
card can also be dropped with :func:`invalidate` (memory + spool; the next
generation overwrites the branch file).
"""
from __future__ import annotations

import base64
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

GENERATION_VERSION = "concept-card-v1"
DEFAULT_REPO = "Suydev/jeeguru"
DEFAULT_BRANCH = "concept-cards"
API_BASE = "https://api.github.com"
_REFRESH_SECONDS = 300          # targeted-fetch throttle on the miss path
_PUSH_ATTEMPTS = 3

_lock = threading.RLock()
_cards: dict[str, dict[str, Any]] = {}       # qid -> envelope
_paths: dict[str, str] = {}                  # qid -> branch path
_unpushed: set[str] = set()                  # qids whose branch push is pending
_loaded = False
_last_refresh = 0.0
_push_thread: threading.Thread | None = None
_stats = {"hits": 0, "misses": 0, "generated": 0, "pushes": 0, "push_failures": 0}


def _log(message: str) -> None:
    print(f"[concept-cards] {message}", flush=True)


def stats() -> dict[str, int]:
    with _lock:
        return dict(_stats)


# --------------------------------------------------------------------------
# Config / paths
# --------------------------------------------------------------------------

def _settings(cfg: dict[str, Any] | None) -> dict[str, str]:
    cfg = cfg or {}
    return {
        "repo": str(cfg.get("concept_cards_repo") or os.environ.get(
            "JEEGURU_CONCEPT_CARDS_REPO") or DEFAULT_REPO),
        "branch": str(cfg.get("concept_cards_branch") or os.environ.get(
            "JEEGURU_CONCEPT_CARDS_BRANCH") or DEFAULT_BRANCH),
        "token": str(cfg.get("concept_cards_github_token") or os.environ.get(
            "JEEGURU_GITHUB_TOKEN") or ""),
        "api_base": str(cfg.get("concept_cards_api_base") or os.environ.get(
            "JEEGURU_CONCEPT_CARDS_API_BASE") or API_BASE).rstrip("/"),
    }


def _spool_dir(cfg: dict[str, Any] | None) -> Path:
    override = os.environ.get("JEEGURU_CONCEPT_CARDS_DIR")
    if override:
        return Path(override)
    if cfg and cfg.get("concept_cards_dir"):
        return Path(str(cfg["concept_cards_dir"]))
    if cfg and cfg.get("data_dir"):
        return Path(str(cfg["data_dir"])) / "concept-cards-spool"
    return Path(__file__).resolve().parent.parent / "data" / "concept-cards-spool"


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(text or "").strip().casefold()).strip("-")
    return slug or "misc"


def card_path(record: dict[str, Any]) -> str:
    """Branch path for a question record (subject/chapter sharded)."""
    qid = str(record.get("qid") or record.get("id") or "").strip()
    return f"cards/{_slug(record.get('subject'))}/{_slug(record.get('chapter'))}/{qid}.json"


# --------------------------------------------------------------------------
# Card validation (mirrors concept_card.normalise_card's contract, kept
# local so this module has no import cycle with concept_card)
# --------------------------------------------------------------------------

def validate_card(card: Any) -> dict[str, Any] | None:
    """Return the card if it is complete/well-formed, else None.

    A card that fails this is NEVER stored and NEVER served from the store.
    """
    if not isinstance(card, dict):
        return None
    title = str(card.get("title") or "").strip()
    concept = str(card.get("concept") or "").strip()
    asks = [a for a in (card.get("asks") or [])
            if isinstance(a, dict) and str(a.get("pattern") or "").strip()
            and str(a.get("move") or "").strip()]
    remember = [str(r).strip() for r in (card.get("remember") or []) if str(r).strip()]
    if not title or not concept or len(asks) < 2 or len(remember) < 2:
        return None
    return card


def _valid_envelope(envelope: Any) -> dict[str, Any] | None:
    if not isinstance(envelope, dict):
        return None
    if str(envelope.get("generationVersion") or "") != GENERATION_VERSION:
        return None                      # old version -> evicted by design
    qid = str(envelope.get("qid") or "").strip()
    if not qid or validate_card(envelope.get("card")) is None:
        return None
    return envelope


# --------------------------------------------------------------------------
# GitHub transport (urllib; injectable for tests via cfg api_base or by
# monkeypatching _request)
# --------------------------------------------------------------------------

def _request(settings: dict[str, str], method: str, path: str,
             payload: dict[str, Any] | None = None,
             timeout: float = 20.0) -> tuple[int, Any]:
    url = f"{settings['api_base']}{path}"
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "jeeguru-concept-cards")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if settings["token"]:
        req.add_header("Authorization", f"Bearer {settings['token']}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            return resp.status, (json.loads(body) if body else {})
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read() or b"{}")
        except Exception:
            detail = {}
        return exc.code, detail


def _branch_head(settings: dict[str, str]) -> str | None:
    status, body = _request(
        settings, "GET",
        f"/repos/{settings['repo']}/git/ref/heads/{settings['branch']}")
    if status == 200 and isinstance(body, dict):
        return str(((body.get("object") or {}).get("sha")) or "") or None
    return None


def _ensure_branch(settings: dict[str, str]) -> str | None:
    """Return the branch head sha, creating the branch from master if the
    token allows and the branch does not exist yet."""
    head = _branch_head(settings)
    if head or not settings["token"]:
        return head
    status, body = _request(
        settings, "GET", f"/repos/{settings['repo']}/git/ref/heads/master")
    if status != 200:
        return None
    master_sha = str(((body.get("object") or {}).get("sha")) or "")
    if not master_sha:
        return None
    status, _ = _request(
        settings, "POST", f"/repos/{settings['repo']}/git/refs",
        {"ref": f"refs/heads/{settings['branch']}", "sha": master_sha})
    if status in (201, 422):            # created, or a race created it first
        return _branch_head(settings)
    return None


def _fetch_file(settings: dict[str, str], path: str) -> dict[str, Any] | None:
    status, body = _request(
        settings, "GET",
        f"/repos/{settings['repo']}/contents/{path}?ref={settings['branch']}")
    if status != 200 or not isinstance(body, dict) or "content" not in body:
        return None
    try:
        return json.loads(base64.b64decode(body["content"]).decode("utf-8"))
    except Exception:
        return None


def _load_branch(settings: dict[str, str]) -> dict[str, dict[str, Any]]:
    """Load every card envelope on the branch (cold-start bulk load)."""
    head = _branch_head(settings)
    if not head:
        return {}
    status, commit = _request(
        settings, "GET", f"/repos/{settings['repo']}/git/commits/{head}")
    if status != 200:
        return {}
    tree_sha = str(((commit.get("tree") or {}).get("sha")) or "")
    status, tree = _request(
        settings, "GET", f"/repos/{settings['repo']}/git/trees/{tree_sha}")
    if status != 200:
        return {}
    cards_entry = next((e for e in tree.get("tree") or []
                        if e.get("path") == "cards" and e.get("type") == "tree"), None)
    if not cards_entry:
        return {}
    status, subtree = _request(
        settings, "GET",
        f"/repos/{settings['repo']}/git/trees/{cards_entry['sha']}?recursive=1")
    if status != 200:
        return {}
    found: dict[str, dict[str, Any]] = {}
    entries = [e for e in subtree.get("tree") or []
               if e.get("type") == "blob" and str(e.get("path") or "").endswith(".json")]
    for entry in entries:
        envelope = _fetch_file(settings, f"cards/{entry['path']}")
        valid = _valid_envelope(envelope)
        if valid:
            qid = str(valid["qid"])
            found[qid] = valid
            _paths[qid] = f"cards/{entry['path']}"
    return found


def _load_spool(cfg: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    spool = _spool_dir(cfg)
    if spool.exists():
        for file in spool.glob("*.json"):
            try:
                valid = _valid_envelope(json.loads(file.read_text(encoding="utf-8")))
            except Exception:
                continue
            if valid:
                found[str(valid["qid"])] = valid
    return found


def _ensure_loaded(cfg: dict[str, Any] | None) -> None:
    global _loaded, _last_refresh
    with _lock:
        if _loaded:
            return
        _loaded = True
    settings = _settings(cfg)
    try:
        branch_cards = _load_branch(settings)
    except Exception as exc:                       # reads must never break a request
        _log(f"branch load failed: {type(exc).__name__}: {exc}")
        branch_cards = {}
    spool_cards = _load_spool(cfg)
    with _lock:
        for qid, envelope in {**branch_cards, **spool_cards}.items():
            _cards.setdefault(qid, envelope)
            if qid in spool_cards and qid not in branch_cards:
                _unpushed.add(qid)
        _last_refresh = time.time()
    if branch_cards or spool_cards:
        _log(f"loaded {len(branch_cards)} branch cards, {len(spool_cards)} spool cards")
    if _unpushed:
        _kick_push_worker(cfg)


# --------------------------------------------------------------------------
# Reads
# --------------------------------------------------------------------------

def get_card(record: dict[str, Any],
             cfg: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Shared-store lookup by the question record. Returns the stored card
    dict (the same shape the generator returns) or None on a miss."""
    qid = str(record.get("qid") or record.get("id") or "").strip()
    if not qid:
        return None
    _ensure_loaded(cfg)
    with _lock:
        envelope = _cards.get(qid)
        if envelope is not None:
            _stats["hits"] += 1
            return envelope["card"]
    # Miss in memory: one targeted branch fetch (another Vercel instance may
    # have pushed this card since our cold start), throttled per instance.
    global _last_refresh
    now = time.time()
    with _lock:
        due = now - _last_refresh >= _REFRESH_SECONDS
        if due:
            _last_refresh = now
    if due:
        try:
            envelope = _valid_envelope(
                _fetch_file(_settings(cfg), card_path(record)))
        except Exception as exc:
            _log(f"targeted fetch failed for {qid}: {type(exc).__name__}: {exc}")
            envelope = None
        if envelope is not None and str(envelope.get("qid")) == qid:
            with _lock:
                _cards[qid] = envelope
                _paths[qid] = card_path(record)
                _stats["hits"] += 1
            return envelope["card"]
    with _lock:
        _stats["misses"] += 1
        if qid in _unpushed:
            _kick_push_worker(cfg)      # retry a stranded push opportunistically
    return None


# --------------------------------------------------------------------------
# Writes
# --------------------------------------------------------------------------

def _spool_write(cfg: dict[str, Any] | None, envelope: dict[str, Any]) -> None:
    try:
        spool = _spool_dir(cfg)
        spool.mkdir(parents=True, exist_ok=True)
        (spool / f"{envelope['qid']}.json").write_text(
            json.dumps(envelope, ensure_ascii=False, indent=1), encoding="utf-8")
    except Exception as exc:
        _log(f"spool write failed for {envelope.get('qid')}: {exc}")


def store_card(record: dict[str, Any], card: dict[str, Any],
               cfg: dict[str, Any] | None = None, *,
               model: str = "") -> dict[str, Any] | None:
    """Validate + keep a freshly generated (or promoted) card.

    Returns the envelope on success, None if the card is not well-formed
    (malformed cards are never cached). The branch push runs in the
    background; the card is servable from memory/spool immediately.
    """
    if validate_card(card) is None:
        _log(f"refused malformed card for {record.get('qid')}")
        return None
    qid = str(record.get("qid") or record.get("id") or "").strip()
    if not qid:
        return None
    envelope = {
        "generationVersion": GENERATION_VERSION,
        "qid": qid,
        "subject": str(record.get("subject") or ""),
        "chapter": str(record.get("chapter") or ""),
        "topic": str(record.get("topic") or ""),
        "model": str(model or ""),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "card": card,
    }
    with _lock:
        _cards[qid] = envelope
        _paths[qid] = card_path(record)
        _unpushed.add(qid)
        _stats["generated"] += 1
    _spool_write(cfg, envelope)
    _kick_push_worker(cfg)
    return envelope


def promote_card(record: dict[str, Any], card: dict[str, Any],
                 cfg: dict[str, Any] | None = None) -> bool:
    """Promote a per-account card into the shared store (first good one
    wins). Returns True only when this call stored the card."""
    qid = str(record.get("qid") or record.get("id") or "").strip()
    if not qid or validate_card(card) is None:
        return False
    _ensure_loaded(cfg)
    with _lock:
        if qid in _cards:
            return False
    return store_card(record, card, cfg, model="promoted") is not None


def invalidate(qid: str, cfg: dict[str, Any] | None = None) -> None:
    """Evict one card locally; the next miss regenerates and overwrites
    the branch file with the same path."""
    with _lock:
        _cards.pop(qid, None)
        _unpushed.discard(qid)
    try:
        (_spool_dir(cfg) / f"{qid}.json").unlink(missing_ok=True)
    except Exception:
        pass


# --------------------------------------------------------------------------
# Background branch push (Git Data API: blob -> tree -> commit -> ref)
# --------------------------------------------------------------------------

def _push_one(settings: dict[str, str], path: str,
              envelope: dict[str, Any]) -> bool:
    head = _ensure_branch(settings)
    if not head:
        return False
    content = json.dumps(envelope, ensure_ascii=False, indent=1).encode()
    status, blob = _request(
        settings, "POST", f"/repos/{settings['repo']}/git/blobs",
        {"content": base64.b64encode(content).decode(), "encoding": "base64"})
    if status != 201:
        return False
    status, commit = _request(
        settings, "GET", f"/repos/{settings['repo']}/git/commits/{head}")
    if status != 200:
        return False
    status, tree = _request(
        settings, "POST", f"/repos/{settings['repo']}/git/trees",
        {"base_tree": str(((commit.get("tree") or {}).get("sha")) or ""),
         "tree": [{"path": path, "mode": "100644", "type": "blob",
                   "sha": str(blob.get("sha") or "")}]})
    if status != 201:
        return False
    status, new_commit = _request(
        settings, "POST", f"/repos/{settings['repo']}/git/commits",
        {"message": f"concept-card: {envelope['qid']} "
                    f"({envelope.get('chapter') or 'card'})",
         "tree": str(tree.get("sha") or ""), "parents": [head]})
    if status != 201:
        return False
    status, _ = _request(
        settings, "PATCH",
        f"/repos/{settings['repo']}/git/refs/heads/{settings['branch']}",
        {"sha": str(new_commit.get("sha") or ""), "force": False})
    return status == 200


def _push_worker(cfg: dict[str, Any] | None) -> None:
    global _push_thread
    settings = _settings(cfg)
    while True:
        with _lock:
            pending = [qid for qid in _unpushed if qid in _cards]
            if not pending:
                _push_thread = None
                return
            qid = pending[0]
            envelope = _cards[qid]
            path = _paths.get(qid) or ""
        if not settings["token"]:
            _log(f"push queued for {qid}: JEEGURU_GITHUB_TOKEN not set on the server")
            with _lock:
                _push_thread = None
            return
        ok = False
        for attempt in range(_PUSH_ATTEMPTS):
            try:
                ok = _push_one(settings, path, envelope)
            except Exception as exc:
                _log(f"push error for {qid}: {type(exc).__name__}: {exc}")
                ok = False
            if ok:
                break
            time.sleep(2 * (attempt + 1))
        with _lock:
            if ok:
                _unpushed.discard(qid)
                _stats["pushes"] += 1
                _log(f"pushed {qid} to {settings['branch']}:{path}")
            else:
                _stats["push_failures"] += 1
                _log(f"push FAILED for {qid} after {_PUSH_ATTEMPTS} attempts; "
                     "card kept in memory/spool and retried on later lookups")
                _push_thread = None
                return


def _kick_push_worker(cfg: dict[str, Any] | None) -> None:
    global _push_thread
    with _lock:
        if _push_thread is not None and _push_thread.is_alive():
            return
        _push_thread = threading.Thread(
            target=_push_worker, args=(cfg,), daemon=True,
            name="concept-card-push")
        _push_thread.start()


def flush_pushes(timeout: float = 30.0) -> bool:
    """Wait for the background push worker (tests / shutdown). Returns
    True when nothing is left unpushed."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        with _lock:
            thread = _push_thread
            pending = len(_unpushed)
        if thread is None or not thread.is_alive():
            return pending == 0
        time.sleep(0.05)
    return False


def _reset_for_tests() -> None:
    global _loaded, _last_refresh, _push_thread
    with _lock:
        _cards.clear()
        _paths.clear()
        _unpushed.clear()
        _loaded = False
        _last_refresh = 0.0
        _push_thread = None
        for key in _stats:
            _stats[key] = 0
