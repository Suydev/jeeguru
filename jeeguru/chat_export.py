"""chat_export.py — export stored chats to a private GitHub repo as
training-ready JSONL (Suyash's order, 2026-12-09: "store chats in a
private repo for training purposes passing through vercel").

Flow: Supabase (chats + exchanges, read through the app's cloud store)
-> this module (format + delta) -> ONE commit per run to the target
repo: monthly files chats/YYYY-MM.jsonl plus chats/_state.json.

Training shape — one chat per line, FULL text, never summaries (the
standing storage rule: chats live as full text, and so do exports):

    {"chat_id", "account_ref", "created_at", "subject_hint",
     "messages": [{"role": "student"|"teacher", "content": ...}, ...]}

Config comes from the environment ONLY (never hardcoded):

    EXPORT_SECRET      header gate for POST /api/admin/export-chats
                       (callers send it as the X-Export-Secret header)
    EXPORT_REPO        "owner/name" of the private training-data repo
    EXPORT_GH_TOKEN    token with write access to that repo only
    EXPORT_SCOPE       "all" (default) | "own" (only EXPORT_OWN_ACCOUNT)
    EXPORT_OWN_ACCOUNT account id used when the scope is "own"
    EXPORT_ANONYMISE   "off" (default) | "on": account_ref becomes a
                       stable pseudonym (salted hash of the account id);
                       nothing else is stripped

SAFETY DEFAULT: when EXPORT_REPO or EXPORT_GH_TOKEN is missing, every
run is a DRY RUN — the JSONL is built and counted, and nothing is
written anywhere (no GitHub call is even attempted).

Watermark: the state file lives IN THE TARGET REPO (chats/_state.json)
and is written in the SAME single commit as the data files it
describes, so the watermark can never advance past data that actually
landed. Vercel functions are stateless, so each run re-reads the state
from GitHub first; a Supabase state row would need a migration and
could drift from the repo if a commit failed after the DB write.
Re-export is idempotent: monthly files merge by chat_id, so an updated
chat replaces its own line instead of duplicating it.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import urllib.request

STATE_PATH = "chats/_state.json"
_GH_API = "https://api.github.com"


# --- config ----------------------------------------------------------------

def config_from_env(env=None) -> dict:
    env = os.environ if env is None else env
    repo = (env.get("EXPORT_REPO") or "").strip()
    token = (env.get("EXPORT_GH_TOKEN") or "").strip()
    return {
        "secret": (env.get("EXPORT_SECRET") or "").strip(),
        "repo": repo,
        "token": token,
        "scope": ((env.get("EXPORT_SCOPE") or "all").strip().lower() or "all"),
        "own_account": (env.get("EXPORT_OWN_ACCOUNT") or "").strip(),
        "anonymise": (env.get("EXPORT_ANONYMISE") or "off").strip().lower() == "on",
        # Live writes happen only when the target repo is fully configured.
        "live": bool(repo and token),
    }


def secret_matches(cfg: dict, given: str) -> bool:
    return bool(cfg["secret"]) and hmac.compare_digest(given or "", cfg["secret"])


# --- formatting --------------------------------------------------------------

def pseudonym(account_id: str) -> str:
    """Stable per-account pseudonym for EXPORT_ANONYMISE=on. Stable
    across runs (same account -> same ref) so training data can still
    group one student's chats; it reveals nothing about the id itself."""
    return "anon_" + hashlib.sha256(account_id.encode("utf-8")).hexdigest()[:16]


def _iso(value) -> str:
    if value is None:
        return ""
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value).replace(" ", "T", 1) if " " in str(value) else str(value)


def _teacher_text(payload: dict):
    """The teacher's answer for one exchange: the variant the student
    actually saw (variantIdx), else the newest completed variant, else
    the in-flight buffer. None when the exchange never got an answer."""
    variants = payload.get("variants")
    if isinstance(variants, list) and variants:
        idx = payload.get("variantIdx")
        if isinstance(idx, int) and 0 <= idx < len(variants):
            text = variants[idx]
        else:
            text = variants[-1]
        if isinstance(text, str) and text.strip():
            return text
    live = payload.get("liveText")
    if isinstance(live, str) and live.strip():
        return live
    return None


def _subject_hint(chat: dict, exchanges: list):
    """Best-effort subject for the chat: the subject tag on the first
    retrieved passage (the notes corpus tags its passages), else a
    title keyword, else None. A hint, never a claim."""
    for ex in exchanges:
        ctx = (ex.get("payload") or {}).get("ctx") or {}
        for passage in ctx.get("passages") or []:
            subject = passage.get("subject")
            if subject:
                return subject
    title = (chat.get("title") or "").lower()
    for word, subject in (("chem", "Chemistry"), ("math", "Mathematics"),
                          ("physics", "Physics")):
        if word in title:
            return subject
    return None


def format_chat(chat: dict, exchanges: list, *, anonymise: bool = False):
    """One chat bundle -> one training record, or None when the chat
    holds no messages at all. Exchanges are ordered by seq; each one
    contributes its student question and (when answered) its teacher
    reply, at FULL text."""
    messages = []
    for ex in sorted(exchanges, key=lambda e: e.get("seq") or 0):
        payload = ex.get("payload") or {}
        question = payload.get("question")
        if isinstance(question, str) and question.strip():
            messages.append({"role": "student", "content": question})
        answer = _teacher_text(payload)
        if answer:
            messages.append({"role": "teacher", "content": answer})
    if not messages:
        return None
    account_id = str(chat.get("account_id") or "")
    return {
        "chat_id": str(chat.get("id") or ""),
        "account_ref": pseudonym(account_id) if anonymise else account_id,
        "created_at": _iso(chat.get("created_at")),
        "subject_hint": _subject_hint(chat, exchanges),
        "messages": messages,
    }


def _month_of(chat: dict) -> str:
    return _iso(chat.get("created_at"))[:7]  # YYYY-MM


# --- store read (production path, through the app's cloud store) -------------

def fetch_changed_bundles(since_iso, *, scope: str = "all", own_account: str = ""):
    """Chats changed since the watermark, each with its exchanges.

    A chat counts as changed when the chat row OR any of its exchanges
    moved after `since_iso` (the client syncs the two collections
    independently). Soft-deleted chats are never exported. Returns
    (bundles, high_water_iso) where high_water is the newest timestamp
    seen across every fetched row — including chats that turn out to
    hold no messages, so they are not refetched forever.
    """
    import cloud_store  # repo-root module, lazily imported like webapp does

    params: dict = {}
    time_filter = ""
    if since_iso:
        time_filter = ("AND (c.updated_at > %(since)s OR EXISTS "
                       "(SELECT 1 FROM exchanges e WHERE e.chat_id = c.id "
                       "AND e.updated_at > %(since)s))")
        params["since"] = since_iso
    scope_filter = ""
    if scope == "own":
        scope_filter = "AND c.account_id = %(own)s"
        params["own"] = own_account
    bundles = []
    high = None

    def _bump(value):
        nonlocal high
        if value is not None and (high is None or value > high):
            high = value

    with cloud_store.connect() as con:
        chats = con.execute(
            "SELECT c.* FROM chats c WHERE c.deleted_at IS NULL "
            f"{time_filter} {scope_filter} ORDER BY c.created_at",
            params).fetchall()
        for chat in chats:
            _bump(chat.get("updated_at"))
            exchanges = con.execute(
                "SELECT * FROM exchanges WHERE chat_id = %s ORDER BY seq",
                (chat["id"],)).fetchall()
            for ex in exchanges:
                _bump(ex.get("updated_at"))
            bundles.append((chat, exchanges))
    return bundles, (_iso(high) if high is not None else since_iso)


# --- GitHub target -------------------------------------------------------------

class GitHubStore:
    """Minimal GitHub git-data client (stdlib only): read one text file,
    and land ONE commit containing several files (the trees API), so a
    run's data files and its state file move together or not at all."""

    def __init__(self, repo: str, token: str):
        self.repo = repo
        self.token = token

    def _req(self, method: str, path: str, payload=None):
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(
            _GH_API + path, data=data, method=method, headers={
                "Accept": "application/vnd.github+json",
                "Authorization": f"Bearer {self.token}",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "jeeguru-chat-export",
                **({"Content-Type": "application/json"} if data else {}),
            })
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def read_text(self, path: str):
        """File contents as text, or None when the file does not exist.
        Uses the contents API (files under 1 MB); the state file is a
        few hundred bytes and a monthly JSONL stays far below that for
        years at student-chat volumes."""
        import base64
        import urllib.error
        try:
            body = self._req("GET", f"/repos/{self.repo}/contents/{path}")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise
        return base64.b64decode(body["content"]).decode("utf-8")

    def commit(self, files: dict, message: str) -> str:
        """One commit with every file in `files` (path -> text)."""
        repo = self._req("GET", f"/repos/{self.repo}")
        branch = repo["default_branch"]
        ref = self._req("GET", f"/repos/{self.repo}/git/ref/heads/{branch}")
        parent_sha = ref["object"]["sha"]
        parent = self._req("GET", f"/repos/{self.repo}/git/commits/{parent_sha}")
        tree = self._req("POST", f"/repos/{self.repo}/git/trees", {
            "base_tree": parent["tree"]["sha"],
            "tree": [{"path": path, "mode": "100644", "type": "blob",
                      "content": text} for path, text in files.items()],
        })
        commit = self._req("POST", f"/repos/{self.repo}/git/commits", {
            "message": message, "tree": tree["sha"], "parents": [parent_sha],
        })
        self._req("PATCH", f"/repos/{self.repo}/git/refs/heads/{branch}",
                  {"sha": commit["sha"]})
        return commit["sha"]


# --- the run -------------------------------------------------------------------

def _merge_month(existing_text, new_lines: dict) -> str:
    """Merge {chat_id: line} into a month file's existing text: a
    re-exported chat replaces its own line; new chats append in the
    order given. Lines we cannot parse are kept untouched."""
    order: list = []
    by_id: dict = {}
    for raw in (existing_text or "").splitlines():
        if not raw.strip():
            continue
        try:
            cid = json.loads(raw).get("chat_id")
        except Exception:
            cid = None
        if cid and cid not in by_id:
            order.append(cid)
            by_id[cid] = raw
        elif not cid:
            order.append(raw)
            by_id[raw] = raw
    for cid, line in new_lines.items():
        if cid not in by_id:
            order.append(cid)
        by_id[cid] = line
    return "\n".join(by_id[key] for key in order) + "\n"


def run_export(cfg: dict, *, fetch=None, store=None, read_existing=None,
               state=None, dry_run=None) -> dict:
    """One export run.

    fetch(scope seam) defaults to the Supabase read; store defaults to a
    GitHubStore when the config is live. In a dry run nothing is written:
    no store call is made at all, and the built files are returned under
    "files" so a local caller can save a sample. The route strips
    "files" before answering — chat contents never leave through it.
    """
    if fetch is None:
        fetch = fetch_changed_bundles
    if dry_run is None:
        dry_run = not cfg["live"]
    if store is None and cfg["live"] and not dry_run:
        store = GitHubStore(cfg["repo"], cfg["token"])
    if state is None:
        state = {"watermark": None}
        if store is not None and not dry_run:
            raw = store.read_text(STATE_PATH)
            if raw:
                state = json.loads(raw)
    if read_existing is None and store is not None and not dry_run:
        read_existing = store.read_text

    bundles, high_water = fetch(state.get("watermark"),
                                scope=cfg["scope"],
                                own_account=cfg["own_account"])
    per_month: dict = {}
    counts = {"chats": 0, "skipped_empty": 0, "messages": 0, "chars": 0}
    for chat, exchanges in bundles:
        record = format_chat(chat, exchanges, anonymise=cfg["anonymise"])
        if record is None:
            counts["skipped_empty"] += 1
            continue
        counts["chats"] += 1
        counts["messages"] += len(record["messages"])
        counts["chars"] += sum(len(m["content"]) for m in record["messages"])
        line = json.dumps(record, ensure_ascii=False)
        per_month.setdefault(_month_of(chat), {})[record["chat_id"]] = line

    files: dict = {}
    for month, new_lines in sorted(per_month.items()):
        path = f"chats/{month}.jsonl"
        existing = read_existing(path) if read_existing else None
        files[path] = _merge_month(existing, new_lines)

    new_state = {"watermark": high_water, "last_run": _iso(_now()),
                 "totals": counts}
    result = {"dry_run": dry_run, "counts": counts,
              "watermark_before": state.get("watermark"),
              "watermark_after": high_water,
              "files": {path: len(text.encode("utf-8"))
                        for path, text in files.items()}}
    if dry_run:
        result["files_text"] = files
        return result
    if files:
        files[STATE_PATH] = json.dumps(new_state, indent=1) + "\n"
        result["commit"] = store.commit(
            files, f"chat export: {counts['chats']} chats, "
                   f"{counts['messages']} messages")
    result["state"] = new_state
    return result


def _now():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc)
