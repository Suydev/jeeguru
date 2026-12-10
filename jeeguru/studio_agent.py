"""Guru Studio agent workspace: multi-step creation jobs on the server.

A student goal ("make a 15-question thermodynamics test and a PDF of
it") becomes a job: one planning call decides what to make, real
questions are picked from the bank, explanations and notes reading run
as parallel sub-tasks, and the finished creations (artefacts) stream
back over SSE. The job lives in this process's registry, independent
of any one connection: leaving and coming back with the same jobId
rejoins it (replay of plan, step states and artefacts so far, then
live events). A recycled instance forgets jobs — GET then answers
404 and the client offers Resume, which simply re-POSTs jobId+goal.

Ownership: a job is bound at creation to the account that asked for
it (the local single-owner install is "local"). Snapshot and join
answer only that same account; any other account gets the same
"unknown" as a job that never existed, so existence is never
confirmed. Signed out on a cloud server there is no anonymous
session identity to bind to (the session cookie exists only for a
signed-in account), so such a job's owner is None and only another
signed-out request can rejoin it — which is why the client mints
jobIds with full UUID entropy (crypto.randomUUID): knowing the id
is the credential there, and it must be unguessable.

Honest rules, same as the rest of JEE Guru: question ids come only
from the bank, pool counts are the real pool picked from, the
guardrail runs before any planning, and every student-facing line is
plain words with no mechanism names and no author/YouTube credit.
Model use is budgeted per job (plan 1 + explanation batches <= 4 +
explainer/outline <= 2, hard cap 8 calls) and at most two jobs run
at once; the rest queue with an honest waiting message. Every model
step has a deterministic fallback, so a dead lane still produces the
bank-backed creations instead of an error wall.
"""
from __future__ import annotations

import json
import queue
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Callable

from . import guardrail

MAX_CONCURRENT_JOBS = 2
MODEL_BUDGET = 8
MAX_EXPLANATION_BATCHES = 4
MAX_EXPLAINER_CALLS = 2
MAX_ARTEFACTS = 4
DEFAULT_COUNT = 12
MAX_COUNT = 50
DEFAULT_EPISODES = 5
MAX_EPISODES = 8
_REGISTRY_MAX = 50

KINDS = ("pyq-set", "revision-sheet", "test", "pdf", "explanation",
         "qis-series", "autopsy", "passport", "ladder", "echo")
_QUESTION_KINDS = ("pyq-set", "test", "pdf")
_KIND_LABEL = {
    "pyq-set": "PYQ set",
    "revision-sheet": "revision sheet",
    "test": "test",
    "pdf": "question paper",
    "explanation": "explanation",
    "qis-series": "lecture series",
    "autopsy": "autopsy board",
    "passport": "trap passport",
    "ladder": "twin ladder",
    "echo": "echo trail",
}

# Chapter aliases, carried over from the first Studio panel so the
# words students actually type ("rotation", "thermo") keep matching.
_ALIASES = {
    "rotation": ["rotational"],
    "thermo": ["thermodynamics"],
    "electrostatics": ["electrostatic"],
    "optics": ["ray optics", "wave optics"],
    "calculus": ["definite integration", "indefinite integration",
                 "differential equations"],
    "algebra": ["matrices", "determinants", "complex numbers"],
    "organic": ["amines", "alcohols", "aldehydes"],
}


@dataclass
class Deps:
    """Everything a job needs from outside, injected so tests stub the
    model, the bank and notes search without a live lane or index."""
    chat: Callable | None = None          # (messages, temperature) -> str
    get_meta: Callable | None = None      # () -> pyq_drill.get_meta dict
    get_drill: Callable | None = None     # (request) -> drill payload
    get_question: Callable | None = None  # (qid) -> question payload|None
    search_questions: Callable | None = None  # (query, limit) -> rows
    retrieve: Callable | None = None      # (question) -> passage dicts
    account_id: str | None = None
    # The student's notebook: a MemoryStore (folder of .md files)
    # bound to their account by the route. Agent logic only uses its
    # file interface, so the storage backend can change underneath.
    memory_store: Any | None = None
    # (terms) -> snippet dicts, [] when searched and nothing matched,
    # None when recall is unavailable (signed out / no cloud). Bound
    # to the student's own account by the route; never set for the
    # local single-owner install, whose chats are not in the cloud.
    recall: Callable | None = None
    # Launch-set kinds (studio_kinds): the student's saved attempts
    # (() -> rows | None; None = unavailable, [] = none saved yet),
    # Concept Sheet traps ((chapter, subject) -> trap dicts) and
    # similar-question search ((text, limit) -> bank rows). Bound
    # account-scoped by the route / default wiring; tests stub them.
    get_attempts: Callable | None = None
    get_traps: Callable | None = None
    find_similar: Callable | None = None
    today: Callable | None = None  # () -> date, tests pin the plan start


def _default_traps(chapter: str, subject: str) -> list[dict]:
    from . import studio_kinds
    rows = studio_kinds.all_traps()
    if not chapter:
        return list(rows)
    wanted = chapter.lower()
    matched = [t for t in rows
               if (t.get("bankChapter") or "").lower() == wanted
               or (t.get("chapter") or "").lower() == wanted]
    if matched:
        return matched
    words = studio_kinds._words(chapter)
    return [t for t in rows
            if words & studio_kinds._words(t.get("bankChapter") or "")
            or words & studio_kinds._words(t.get("chapter") or "")]


def _default_similar(text: str, limit: int) -> list[dict]:
    """Similar real bank questions: the gated matcher the teacher
    tools use (retrieve.related_pyq), falling back to a raw bank
    search so a wording miss is not a dead end."""
    from . import pyq_bank, retrieve
    rows = []
    try:
        rows = retrieve.related_pyq(text, k=max(limit * 2, 12),
                                    limit=limit) or []
    except Exception:
        rows = []
    if not rows:
        try:
            rows = pyq_bank.search_questions(
                text, limit=limit, db_path=retrieve.db_path(),
                operator="OR") or []
        except Exception:
            rows = []
    return rows


def default_deps(chat=None) -> Deps:
    """Real bank/notes wiring. Imports stay lazy and paths resolve per
    call, exactly like the pyq routes in webapp."""
    from . import pyq_bank, pyq_drill, retrieve

    def notes(question):
        hits = retrieve.search(question, k=12, kind="notes")
        if len(hits) < 3:
            hits = hits + [h for h in retrieve.search(question, k=12)
                           if h not in hits]
        return hits[:12]

    return Deps(
        chat=chat,
        get_meta=lambda: pyq_drill.get_meta(retrieve.db_path()),
        get_drill=lambda req: pyq_drill.get_drill(req, retrieve.db_path()),
        get_question=lambda qid: pyq_drill.get_question(
            qid, retrieve.db_path()),
        search_questions=lambda q, k: pyq_bank.search_questions(
            q, k, db_path=retrieve.db_path()),
        retrieve=notes,
        get_traps=_default_traps,
        find_similar=lambda text, k: _default_similar(text, k),
    )


# --- plain-words hygiene -----------------------------------------------------

_AUTHOR_RE = re.compile(
    r"\bambarish(?:\s+sir)?\b|@ambarishphysics", re.IGNORECASE)
_YOUTUBE_RE = re.compile(
    r"(?:https?://)?(?:www\.)?(?:youtube\.com|youtu\.be)\S*|\byoutube\b",
    re.IGNORECASE)
_CITE_RE = re.compile(r"\([^)]*\.pdf[^)]*\)", re.IGNORECASE)


def clean_text(text: Any, limit: int = 4000) -> str:
    """Strip author/YouTube credit from anything student-facing."""
    out = _CITE_RE.sub("", _YOUTUBE_RE.sub(
        "", _AUTHOR_RE.sub("", str(text or ""))))
    out = re.sub(r"[ \t]{2,}", " ", out)
    out = re.sub(r"\n{3,}", "\n\n", out).strip(" \t\n-–—·,;")
    return out[:limit].strip()


# --- planning ----------------------------------------------------------------

def parse_count(goal: str, default: int = DEFAULT_COUNT) -> int:
    m = re.search(r"(\d{1,3})\s*(?:-\s*)?(?:questions?|pyqs?|problems?)",
                  goal, re.IGNORECASE)
    n = int(m.group(1)) if m else default
    return max(1, min(MAX_COUNT, n))


def _parse_duration(goal: str) -> int | None:
    m = re.search(r"(\d{1,3})\s*(?:min|minute)", goal, re.IGNORECASE)
    return max(1, min(180, int(m.group(1)))) if m else None


def match_chapter(text: str, chapters: list[dict],
                  subject: str | None = None) -> dict | None:
    """Best bank chapter for the student's words (panel scoring)."""
    p = f" {str(text or '').lower()} "
    best, best_score = None, 0
    for ch in chapters or []:
        name = str(ch.get("name") or "").lower()
        if not name:
            continue
        score = 0
        if name in p:
            score += 10
        for word in re.split(r"[^a-z]+", name):
            if len(word) > 3 and word in p:
                score += 2
            elif len(word) > 3 and word.rstrip("s") in p:
                score += 1
        for alias, targets in _ALIASES.items():
            if alias in p and any(t in name for t in targets):
                score += 4
        if subject and str(ch.get("subject") or "").lower() == \
                str(subject).lower():
            score += 3
        if score > best_score:
            best, best_score = ch, score
    return best


def fallback_plan(goal: str) -> dict:
    """Deterministic plan when the model or its JSON fails: keyword
    parse of what to make, count/duration from the student's words."""
    g = goal.lower()
    kinds: list[str] = []
    # Launch-set kinds first: their words ("why do I keep…", "trap
    # passport", "ladder", "echo") must win over generic set/explain.
    launch = None
    if re.search(r"99\s*(?:percentile|%ile)|percentile challenge|"
                 r"\bchallenge\b|weak (?:at|in)|i(?:'m| am) weak|"
                 r"study plan|plan (?:till|until|to) (?:the )?exam", g):
        track = "advanced" if "advanced" in g else "main"
        return {"title": "99 Percentile Challenge",
                "artefacts": [{"kind": "challenge", "topic": goal,
                               "track": track}]}
    if re.search(r"autopsy|crime scene|why do i keep|keep (?:losing|"
                 r"failing|messing|getting .* wrong)|investigate "
                 r"(?:why|my)", g):
        launch = "autopsy"
    elif re.search(r"trap passport|passport|immune|immunity|"
                   r"traps? (?:i|that) (?:keep|have)", g):
        launch = "passport"
    elif re.search(r"\bladder\b|twin ladder|easy (?:one )?to "
                   r"(?:this|hard)|climb (?:up )?to this", g):
        launch = "ladder"
    elif re.search(r"constitution|study rules|rules for me|coach me", g):
        launch = "constitution"
    elif re.search(r"argument|prove me wrong|challenge (?:this|your memory)|"
                   r"memory claim", g):
        launch = "argument"
    elif re.search(r"clean (?:up )?(?:your )?memory|prune (?:your )?memory|"
                   r"what do you remember|forget (?:the )?wrong", g):
        launch = "memory-pruner"
    elif re.search(r"overnight|before (?:i )?sleep|queue for tomorrow|"
                   r"while i sleep", g):
        launch = "overnight"
    elif re.search(r"detour reel|reteach my (?:slips|mistakes)|"
                   r"reel of my (?:slips|mistakes)", g):
        launch = "detour-reel"
    elif re.search(r"page \d+|draw (?:this |the )?page|teach (?:me )?page", g):
        launch = "page-board"
    elif re.search(r"week[- ]ago|month ago|past me|old me|"
                   r"what did i believe|resurrect|past chats?", g):
        launch = "week-ago"
    elif re.search(r"board replay|draw my wrong|wrong solution "
                   r"(?:next to|vs|versus) (?:the )?right|replay "
                   r"my mistake|side by side", g):
        launch = "board-replay"
    elif re.search(r"\becho\b|family tree|asked (?:this )?before|"
                   r"different costume|across (?:the )?years|"
                   r"disguise", g):
        launch = "echo"
    if launch:
        return {"title": clean_text(goal, 80),
                "artefacts": [{"kind": launch, "topic": goal}]}
    wants_series = bool(re.search(
        r"lecture|series|episodes?|whiteboard|walkthrough", g))
    wants_sheet = bool(re.search(r"revision|sheet", g))
    wants_test = bool(re.search(r"\btest\b|mock", g))
    wants_pdf = bool(re.search(r"\bpdf\b|printable|question paper", g))
    wants_explain = bool(re.search(r"explain|explanation|teach me", g))
    wants_set = bool(re.search(
        r"\bset\b|questions?|pyqs?|practice|problems?", g))
    if wants_series:
        kinds.append("qis-series")
    if wants_test:
        kinds.append("test")
    if wants_pdf:
        kinds.append("pdf")
    if wants_sheet:
        kinds.append("revision-sheet")
    # "a test with explanations as PDF": the test/pdf/set already
    # carries the explanations, so the word must not spawn a separate
    # explanation creation beside it. Only a bare explain ask (or one
    # beside a sheet/series) gets its own explanation kind.
    if wants_explain and not (wants_series or wants_test or wants_pdf
                              or wants_set):
        kinds.append("explanation")
    if wants_set and not (wants_test or wants_pdf or wants_series
                          or wants_sheet):
        kinds.append("pyq-set")
    if not kinds:
        kinds = ["pyq-set"]
    count = parse_count(goal)
    artefacts = []
    for kind in kinds[:MAX_ARTEFACTS]:
        spec: dict[str, Any] = {"kind": kind, "topic": goal}
        if kind in _QUESTION_KINDS:
            spec["count"] = count
        if kind == "qis-series":
            m = re.search(r"(\d{1,2})\s*(?:episodes?|lectures?|parts?)", g)
            spec["count"] = max(1, min(MAX_EPISODES,
                                       int(m.group(1)) if m
                                       else DEFAULT_EPISODES))
        if kind == "test" and _parse_duration(goal):
            spec["durationMin"] = _parse_duration(goal)
        artefacts.append(spec)
    return {"title": clean_text(goal, 80), "artefacts": artefacts}


def _extract_json(raw: str) -> dict | None:
    text = re.sub(r"```(?:json)?", "", str(raw or ""))
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        out = json.loads(text[start:end + 1])
    except ValueError:
        return None
    return out if isinstance(out, dict) else None


def _normalise_plan(raw: Any, goal: str) -> dict | None:
    """Validate a model plan; None means use the fallback."""
    if not isinstance(raw, dict):
        return None
    specs = raw.get("artefacts")
    if not isinstance(specs, list) or not specs:
        return None
    out = []
    for spec in specs[:MAX_ARTEFACTS]:
        if not isinstance(spec, dict):
            continue
        kind = str(spec.get("kind") or "").strip().lower()
        if kind not in KIND_REGISTRY:
            continue
        clean: dict[str, Any] = {"kind": kind}
        for key in ("chapter", "subject", "topic", "qid", "track"):
            if spec.get(key):
                clean[key] = clean_text(spec[key], 120)
        try:
            count = int(spec.get("count") or 0)
        except (TypeError, ValueError):
            count = 0
        kind_spec = KIND_REGISTRY[kind]
        if kind_spec.count_max:
            clean["count"] = max(1, min(kind_spec.count_max,
                                        count or kind_spec.count_default))
        try:
            duration = int(spec.get("durationMin") or 0)
        except (TypeError, ValueError):
            duration = 0
        if kind == "challenge":
            clean["track"] = ("advanced"
                              if str(clean.get("track") or "").lower()
                              == "advanced" or "advanced" in goal.lower()
                              else "main")
        if kind == "test" and duration:
            clean["durationMin"] = max(1, min(180, duration))
        out.append(clean)
    if not out:
        return None
    title = clean_text(raw.get("title"), 80) or clean_text(goal, 80)
    return {"title": title, "artefacts": out}


_PLAN_PROMPT = """You plan creations for a JEE student in Guru Studio.
The student asked: {goal}

Decide what to make. Kinds you may choose (1 to 4, only what the
student asked for or clearly needs together, e.g. a test plus its PDF):
{kinds}
{memory}
Chapters in the question bank (use these exact names when one fits):
{chapters}

Reply with ONLY JSON, no other words:
{{"title": "short plain title", "artefacts": [{{"kind": "...",
"chapter": "exact chapter name or omit", "subject": "Physics or
Chemistry or Mathematics or omit", "topic": "topic in plain words",
"count": 12, "durationMin": 30}}]}}
count is questions for pyq-set/test/pdf (default 12, max 50) and
episodes for qis-series (default 5, max 8). durationMin only for test.
For ladder/echo, include "qid" only when the student named a question id.
For challenge, include "track": "main" (default) or "advanced" when named.
No author names, no links, no tool or model names in the title."""


# --- question selection ------------------------------------------------------

def _row_ok(row: dict) -> bool:
    if row.get("unscored") or row.get("gapFlags") or row.get("gap_flags"):
        return False
    answer = str(row.get("answer") or row.get("answer_text") or "")
    return answer.strip().lower() != "bonus"


def pick_spread(rows: list[dict], count: int) -> list[dict]:
    """Unique-first spread: difficulty mix, recent years first."""
    pool = [r for r in rows if _row_ok(r)] or list(rows)
    by_diff: dict[str, list[dict]] = {}
    for row in pool:
        diff = str(row.get("difficulty") or "unknown").lower()
        by_diff.setdefault(diff, []).append(row)
    for rows_for_diff in by_diff.values():
        rows_for_diff.sort(key=lambda r: (not r.get("_unique"),
                                          -(r.get("year") or 0),
                                          str(r.get("qid"))))
    picked: list[dict] = []
    seen: set[str] = set()
    round_no = 0
    while len(picked) < count:
        added = False
        for diff in ("hard", "medium", "easy", "unknown"):
            rows_for_diff = by_diff.get(diff) or []
            if round_no < len(rows_for_diff):
                row = rows_for_diff[round_no]
                if str(row["qid"]) not in seen:
                    seen.add(str(row["qid"]))
                    picked.append(row)
                    added = True
                    if len(picked) >= count:
                        break
        if not added:
            break
        round_no += 1
    return picked


def reason_for(row: dict) -> str:
    """Why this question was picked, from its real bank tags."""
    bits = []
    if row.get("_unique"):
        bits.append("Unique question")
    topic = clean_text(row.get("topic"), 60)
    if topic:
        bits.append(f"on {topic}" if bits else topic)
    exam = clean_text(row.get("exam"), 40)
    year = row.get("year")
    if exam and year:
        bits.append(f"{exam} {year}")
    elif year:
        bits.append(str(year))
    diff = str(row.get("difficulty") or "").lower()
    if diff in ("easy", "medium", "hard"):
        bits.append(diff)
    return " · ".join(bits) or "Picked from the question bank"


# --- activity types ------------------------------------------------------------
# Every step/subtask event carries one activity so the client can render
# its dot + feed without guessing from message text.
ACTIVITIES = ("thinking", "searching", "writing", "drawing",
              "building", "checking")
_STEP_ACTIVITY = {"plan": "thinking", "recall": "searching",
                  "select": "searching",
                  "prepare": "writing", "check": "checking",
                  "compose": "building", "remember": "thinking",
                  "save": "building"}


# --- the job -----------------------------------------------------------------

class _BudgetExceeded(Exception):
    pass


class Job:
    def __init__(self, job_id: str, goal: str, deps: Deps,
                 fields: dict | None = None):
        self.id = job_id
        self.goal = goal
        self.deps = deps
        # Structured artefact fields from the client (challenge track /
        # refresh history). The goal stays plain student words.
        self.fields = fields if isinstance(fields, dict) else {}
        # Owner bound at creation (route-resolved account, "local"
        # for the single-owner install, None signed out on cloud).
        # Snapshot/join check this and nothing else.
        self.account_id = (str(deps.account_id)
                           if deps.account_id else None)
        self.title = clean_text(goal, 80)
        self.status = "queued"      # queued|running|done|failed
        self.steps: list[dict] = [{
            "id": "plan", "title": "Planning your creation",
            "status": "running", "message": "Waiting to start…",
            "activity": "thinking"}]
        self.subtasks: dict[str, dict] = {}
        self.artefacts: list[dict] = []
        self.error: str | None = None
        self.error_detail: str | None = None
        self.created_at = time.time()
        self.model_calls = 0
        self._explainer_calls = 0
        self._lock = threading.Lock()
        self._subscribers: list[queue.Queue] = []

    def owned_by(self, account_id) -> bool:
        owner = str(account_id) if account_id else None
        return owner == self.account_id

    # -- events ---------------------------------------------------------------
    def _emit_locked(self, event: str, data: dict) -> None:
        # Caller holds _lock, so a state change and its event are
        # atomic against attach(): replay can never double an event.
        for sub in self._subscribers:
            sub.put((event, data))

    def _emit(self, event: str, data: dict) -> None:
        with self._lock:
            self._emit_locked(event, data)

    def _plan_event(self) -> tuple[str, dict]:
        return ("plan", {"jobId": self.id, "title": self.title,
                         "steps": [{"id": s["id"], "title": s["title"]}
                                   for s in self.steps]})

    def attach(self):
        """Replay snapshot + live queue, atomically: nothing is missed
        or doubled between the replay and the live stream. The queue
        is None when the job already finished."""
        with self._lock:
            replay: list[tuple[str, dict]] = []
            if self.steps:
                replay.append(self._plan_event())
                for step in self.steps:
                    if step["status"] in ("running", "done", "failed"):
                        replay.append(("step", {
                            "id": step["id"], "status": step["status"],
                            "message": step["message"],
                            "activity": step.get("activity", "thinking")}))
                for sub in self.subtasks.values():
                    replay.append(("subtask", dict(sub)))
            for artefact in self.artefacts:
                replay.append(("artefact", {"artefact": artefact}))
            if self.error:
                err = {"message": self.error}
                if self.error_detail:
                    err["detail"] = self.error_detail
                replay.append(("error", err))
            if self.status in ("done", "failed"):
                replay.append(("done", {}))
                return replay, None
            live: queue.Queue = queue.Queue()
            self._subscribers.append(live)
            return replay, live

    def detach(self, live) -> None:
        with self._lock:
            if live in self._subscribers:
                self._subscribers.remove(live)

    def snapshot(self) -> dict:
        with self._lock:
            out = {
                "jobId": self.id, "status": self.status,
                "goal": self.goal, "title": self.title,
                "steps": [dict(s) for s in self.steps],
                "artefacts": list(self.artefacts),
            }
            if self.error:
                out["error"] = self.error
            return out

    # -- state updates ----------------------------------------------------------
    def _set_steps(self, steps: list[dict]) -> None:
        with self._lock:
            self.steps = steps
            self._emit_locked(*self._plan_event())

    def _step(self, step_id: str, status: str, message: str,
              activity: str | None = None) -> None:
        activity = activity or _STEP_ACTIVITY.get(step_id, "thinking")
        with self._lock:
            for step in self.steps:
                if step["id"] == step_id:
                    step["status"], step["message"] = status, message
                    step["activity"] = activity
            self._emit_locked("step", {"id": step_id, "status": status,
                                       "message": message,
                                       "activity": activity})

    def _subtask(self, step_id: str, sub_id: str, title: str,
                 status: str, message: str,
                 activity: str = "writing") -> None:
        data = {"stepId": step_id, "id": sub_id, "title": title,
                "status": status, "message": message,
                "activity": activity}
        with self._lock:
            self.subtasks[sub_id] = data
            self._emit_locked("subtask", dict(data))

    def _add_artefact(self, artefact: dict) -> None:
        with self._lock:
            self.artefacts.append(artefact)
            self._emit_locked("artefact", {"artefact": artefact})

    def _finish(self, status: str, error: str | None = None,
                detail: str | None = None) -> None:
        with self._lock:
            self.status = status
            if error:
                self.error, self.error_detail = error, detail
                err = {"message": error}
                if detail and detail != error:
                    err["detail"] = detail
                self._emit_locked("error", err)
            self._emit_locked("done", {})

    # -- model, budgeted ---------------------------------------------------------
    def call_model(self, messages: list[dict],
                   explainer: bool = False) -> str:
        if self.deps.chat is None:
            raise _BudgetExceeded("no teacher configured")
        with self._lock:
            if self.model_calls >= MODEL_BUDGET:
                raise _BudgetExceeded("model budget for this job is used up")
            if explainer and self._explainer_calls >= MAX_EXPLAINER_CALLS:
                raise _BudgetExceeded("explainer budget for this job is used up")
            self.model_calls += 1
            if explainer:
                self._explainer_calls += 1
        return self.deps.chat(messages, 0.0) or ""


# --- per-student agent memory: a folder of .md files -------------------------
# Guru's notebook about one student is a small folder of markdown
# files the agent owns and can extend freely:
#   soul.md    how Guru teaches this student
#   user.md    who the student is
#   study.md   weaknesses / patterns / what worked
#   memory.md  recent creations + durable notes
#   agents.md  standing instructions and preferences
# plus any extra safe *.md file the agent (or student) creates.
# The planner reads a compact, budget-capped summary across the five
# core files before planning; after each job study.md and memory.md
# are updated with pruning (one living note per topic, stale notes
# replaced, no continuously-changing numbers stored). The student can
# list, read, edit, create and delete files through
# /api/studio/memory[/file]; deleting everything leaves a tombstone
# so a stale copy cannot resurrect it.
#
# Storage-agnostic by design: agent logic talks only to MemoryStore's
# file interface (list_files / read_file / write_file / delete_file).
# A backend only has to read and write one opaque record per account
# (read_record / write_record), so a student-attached Drive or an
# on-device backend can plug in later without touching agent logic.
# The current backend keeps a files map inside the account's existing
# private `settings` sync record — no new table, and never any public
# repo. When cloud sync is unavailable (local install, signed out)
# an in-process copy is the fallback and the endpoints say so via
# `storage`.
#
# Backward compat: the old single-document memory (a `markdown`
# string in the same record) migrates into the folder on first read —
# who -> user.md, weaknesses/patterns/what worked -> study.md, recent
# creations and anything else -> memory.md — and the migrated folder
# is written back so the move happens once.

MEMORY_CORE_FILES = ("soul.md", "user.md", "study.md", "memory.md",
                     "agents.md")
MEMORY_FILE_TEMPLATES = {
    "soul.md": ("# Soul — how Guru teaches you\n\n"
                "<!-- The teaching style that works for this student: "
                "pace, depth, examples first or theory first. -->\n"),
    "user.md": ("# User — who you are\n\n"
                "<!-- Class, target exam, subjects, anything Guru "
                "should know about the student. -->\n"),
    "study.md": ("# Study — weaknesses, patterns, what worked\n\n"
                 "## Weaknesses\n\n## Patterns\n\n## What worked\n"),
    "memory.md": ("# Memory — recent and durable notes\n\n"
                  "## Recent creations\n\n## Durable notes\n"),
    "agents.md": ("# Agents — standing instructions\n\n"
                  "<!-- Preferences Guru should always follow, e.g. "
                  "\"keep tests short\" or \"explain in Hindi\". -->\n"),
}
_MEMORY_SUMMARY_LABELS = {
    "soul.md": "How to teach this student",
    "user.md": "Who the student is",
    "study.md": "Study notes (weaknesses, patterns, what worked)",
    "memory.md": "Recent and durable notes",
    "agents.md": "Standing instructions from the student",
}
MEMORY_MAX_FILES = 40
MEMORY_MAX_FILE_CHARS = 20000
_MEMORY_SUMMARY_CHARS = 1500
_MEMORY_SUMMARY_PER_FILE = 300
_MEMORY_CONDENSE_AT = 6000
_MEMORY_NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*\.md$")
_memory_lock = threading.RLock()


class MemoryError(ValueError):
    """A memory request the student can fix (bad name, too many
    files, file too long). The message is plain words."""


class MemoryFileNotFound(MemoryError):
    pass


def validate_memory_name(name) -> str:
    """A safe file name: a lowercase slug ending in .md, nothing
    else — no folders, no path traversal, no surprises."""
    clean = str(name or "").strip()
    if len(clean) > 64 or not _MEMORY_NAME_RE.match(clean):
        raise MemoryError(
            "File names use small letters, numbers and hyphens, "
            "and end in .md — like weak-topics.md.")
    return clean


def _now_iso() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _memory_sections(doc: str) -> dict[str, list[str]]:
    sections: dict[str, list[str]] = {}
    current = None
    for line in str(doc or "").splitlines():
        heading = re.match(r"^##\s+(.+?)\s*$", line)
        if heading:
            current = heading.group(1)
            sections.setdefault(current, [])
        elif current and line.strip():
            sections[current].append(line.rstrip())
    return sections


def _render_file(title: str, sections: dict[str, list[str]],
                 order: tuple[str, ...]) -> str:
    out = [f"# {title}", ""]
    for name in order:
        out.append(f"## {name}")
        out.extend(sections.get(name) or [])
        out.append("")
    for name, lines in sections.items():
        if name not in order:
            out.append(f"## {name}")
            out.extend(lines)
            out.append("")
    return "\n".join(out).strip() + "\n"


_STUDY_SECTIONS = ("Weaknesses", "Patterns", "What worked")
_MEMORY_MD_SECTIONS = ("Recent creations", "Durable notes")


def migrate_memory_doc(doc: str) -> dict[str, str]:
    """Split an old single-document memory into folder files. Every
    line the student or agent wrote is kept: known sections land in
    their file, anything else (including text before the first
    heading) lands in memory.md under Durable notes."""
    files = dict(MEMORY_FILE_TEMPLATES)
    sections = _memory_sections(doc)
    who = sections.pop("Who the student is", [])
    if who:
        files["user.md"] = "# User — who you are\n\n" + \
            "\n".join(who) + "\n"
    study = {name: sections.pop(name, []) for name in _STUDY_SECTIONS}
    if any(study.values()):
        files["study.md"] = _render_file(
            "Study — weaknesses, patterns, what worked",
            study, _STUDY_SECTIONS)
    recent = sections.pop("Recent creations", [])
    durable = list(sections.pop("Durable notes", []))
    # Pre-heading text and unknown sections are preserved, not dropped.
    preamble = [ln for ln in str(doc or "").splitlines()
                if ln.strip() and not ln.startswith("#")
                and not ln.startswith("<!--")]
    known = set(who) | set(recent) | set(durable) | \
        {ln for lines in study.values() for ln in lines}
    durable.extend(ln for ln in preamble if ln not in known)
    for name, lines in sections.items():
        if lines:
            durable.append(f"### {name}")
            durable.extend(lines)
    if recent or durable:
        files["memory.md"] = _render_file(
            "Memory — recent and durable notes",
            {"Recent creations": recent, "Durable notes": durable},
            _MEMORY_MD_SECTIONS)
    return files


def _summary_lines(markdown: str) -> list[str]:
    lines = []
    for line in str(markdown or "").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or text.startswith("<!--"):
            continue
        clean = clean_text(text.lstrip("- ").strip(), 200)
        if clean:
            lines.append(clean)
    return lines


def memory_summary(files) -> str:
    """Compact planner-ready summary across the five core files.
    Each file gets its own small budget so one long file cannot crowd
    out the rest; the whole summary is hard-capped. Accepts the old
    single-document string too (migrated in memory)."""
    if isinstance(files, str):
        if not files.strip():
            return ""
        files = migrate_memory_doc(files)
    if not isinstance(files, dict):
        return ""
    parts = []
    for name in MEMORY_CORE_FILES:
        lines = _summary_lines(files.get(name) or "")
        if lines:
            body = "; ".join(lines)[:_MEMORY_SUMMARY_PER_FILE]
            parts.append(f"{_MEMORY_SUMMARY_LABELS[name]}: {body}")
    return "\n".join(parts)[:_MEMORY_SUMMARY_CHARS]


def update_memory_files(files: dict, goal: str, artefacts: list[dict],
                        when: str | None = None,
                        recall: list[dict] | None = None) -> dict[str, str]:
    """Deterministic post-job update of study.md + memory.md (the
    only files a job writes). What was asked and made goes to
    memory.md's Recent creations (capped); one living note per
    chapter in study.md's Patterns, refreshed — never piled up, and
    no continuously-changing numbers stored. Weaknesses are never
    inferred from a single ask. When the job drew on the student's
    own past chats (recall), the revisit is noted once per topic in
    Patterns and What worked, replacing the older note."""
    import datetime
    day = when or datetime.date.today().isoformat()
    files = files if isinstance(files, dict) else {}
    study = _memory_sections(files.get("study.md") or
                             MEMORY_FILE_TEMPLATES["study.md"])
    for name in _STUDY_SECTIONS:
        study.setdefault(name, [])
    memory = _memory_sections(files.get("memory.md") or
                              MEMORY_FILE_TEMPLATES["memory.md"])
    for name in _MEMORY_MD_SECTIONS:
        memory.setdefault(name, [])
    made = ", ".join(_KIND_LABEL.get(a["kind"], a["kind"])
                     for a in artefacts)
    chapters = sorted({a.get("chapterName") or "" for a in artefacts}
                      - {""})
    where = ", ".join(chapters)
    line = (f"- {day}: asked \"{clean_text(goal, 80)}\" -> made {made}"
            + (f" on {where}" if where else ""))
    recent = memory["Recent creations"]
    if line not in recent:
        recent.append(line)
    memory["Recent creations"] = recent[-12:]
    for name in chapters:
        study["Patterns"] = [
            ln for ln in study["Patterns"]
            if not ln.startswith(f"- Asked for help with {name} (")]
        study["Patterns"].append(
            f"- Asked for help with {name} ({day})")
    study["Patterns"] = study["Patterns"][-20:]
    # Autopsy verdicts are evidence, not a guess from one ask: the
    # habit costing most marks becomes one living Weaknesses note
    # per chapter, replaced (never piled up) by the next autopsy.
    for artefact in artefacts:
        if artefact.get("kind") != "autopsy" or \
                not clean_text(artefact.get("habit")):
            continue
        where = artefact.get("chapterName") or "practice"
        study["Weaknesses"] = [
            ln for ln in study["Weaknesses"]
            if not ln.startswith(f"- Autopsy verdict ({where},")]
        study["Weaknesses"].append(
            f"- Autopsy verdict ({where}, {day}): "
            f"{clean_text(artefact['habit'], 200)}")
    study["Weaknesses"] = study["Weaknesses"][-20:]
    # Challenge: track + focus chapters are durable facts (no counts
    # that keep changing). One living line each, replaced on refresh
    # so a moved weakness never piles up beside its stale self.
    for artefact in artefacts:
        if artefact.get("kind") != "challenge":
            continue
        label = clean_text(artefact.get("examLabel"), 60) or "JEE"
        study["Patterns"] = [
            ln for ln in study["Patterns"]
            if not ln.startswith("- 99 percentile challenge:")]
        study["Patterns"].append(
            f"- 99 percentile challenge: {label} track ({day})")
        for weak in artefact.get("weaknesses") or []:
            name = clean_text((weak or {}).get("chapter"), 80)
            if not name:
                continue
            study["Weaknesses"] = [
                ln for ln in study["Weaknesses"]
                if not ln.startswith(f"- Challenge focus ({name},")]
            study["Weaknesses"].append(
                f"- Challenge focus ({name}, {day}): weighted into "
                "the challenge plan")
        study["Patterns"] = study["Patterns"][-20:]
        study["Weaknesses"] = study["Weaknesses"][-20:]
    if recall:
        topics = chapters or [clean_text(recall[0].get("title"), 60)]
        for topic in [t for t in topics if t]:
            study["Patterns"] = [
                ln for ln in study["Patterns"]
                if not ln.startswith(f"- Revisited {topic} (")]
            study["Patterns"].append(
                f"- Revisited {topic} ({day}): came back to the "
                f"earlier chat and made a {made} from it")
            study["What worked"] = [
                ln for ln in study["What worked"]
                if not ln.startswith(
                    f"- Building on the earlier {topic} chat")]
            study["What worked"].append(
                f"- Building on the earlier {topic} chat helped ({day})")
        study["Patterns"] = study["Patterns"][-20:]
        study["What worked"] = study["What worked"][-20:]
    return {
        "study.md": _render_file(
            "Study — weaknesses, patterns, what worked",
            study, _STUDY_SECTIONS),
        "memory.md": _render_file(
            "Memory — recent and durable notes",
            memory, _MEMORY_MD_SECTIONS),
    }


# --- storage backends ---------------------------------------------------------
# A backend moves one opaque record per account. Record shape:
# {"version": 2, "files": {name: {"markdown", "updatedAt"}},
#  "updatedAt": iso, "deletedAt": iso|None}
# read_record returns None when the account has no record yet, and
# raises when the backend itself is unavailable.

class SettingsSyncMemoryBackend:
    """Current backend: the files map rides the account's existing
    private `settings` sync record under `studioMemory`, read-modify-
    written so other settings keys survive. Account isolation is the
    sync layer's: every query binds the account id."""
    name = "cloud"

    def read_record(self, account_id: str) -> dict | None:
        import sync as cloud_sync
        pulled = cloud_sync.pull(account_id, "settings")
        for record in pulled.get("records") or []:
            payload = record.get("payload") or {}
            memory = payload.get("studioMemory")
            if isinstance(memory, dict):
                return memory
        return None

    def write_record(self, account_id: str, record: dict) -> None:
        import sync as cloud_sync
        from psycopg.types.json import Jsonb  # noqa: F401  (sync needs it)
        pulled = cloud_sync.pull(account_id, "settings")
        payload: dict = {}
        for record_row in pulled.get("records") or []:
            if isinstance(record_row.get("payload"), dict):
                payload = dict(record_row["payload"])
        payload["studioMemory"] = record
        cloud_sync.push(account_id, "settings", {"record": {
            "id": "settings", "payload": payload,
            "updatedAt": record.get("updatedAt") or _now_iso()}})


class InProcessMemoryBackend:
    """Fallback when cloud sync is unavailable (local install, cloud
    down): the record lives in this process and endpoints honestly
    report storage as server-memory."""
    name = "server-memory"

    def __init__(self, records: dict | None = None):
        self._records = records if records is not None else {}

    def read_record(self, account_id: str) -> dict | None:
        record = self._records.get(account_id)
        return json.loads(json.dumps(record)) if record else None

    def write_record(self, account_id: str, record: dict) -> None:
        self._records[account_id] = json.loads(json.dumps(record))


_process_memory_records: dict[str, dict] = {}


class _FallbackMemoryBackend:
    """Cloud first, in-process copy as fallback. The copy mirrors the
    cloud record, so an outage mid-session still serves the latest
    known notebook; a record written during an outage is pushed back
    up on the next successful read (newer updatedAt wins)."""

    def __init__(self, primary, fallback):
        self._primary = primary
        self._fallback = fallback
        self.name = primary.name

    def read_record(self, account_id: str) -> dict | None:
        try:
            record = self._primary.read_record(account_id)
        except Exception:
            self.name = self._fallback.name
            return self._fallback.read_record(account_id)
        local = self._fallback.read_record(account_id)
        if local is not None and (record is None or
                                  str(local.get("updatedAt") or "") >
                                  str(record.get("updatedAt") or "")):
            try:
                self._primary.write_record(account_id, local)
                self.name = self._primary.name
            except Exception:
                self.name = self._fallback.name
            return local
        self.name = self._primary.name
        if record is not None:
            self._fallback.write_record(account_id, record)
        return record

    def write_record(self, account_id: str, record: dict) -> None:
        try:
            self._primary.write_record(account_id, record)
            self.name = self._primary.name
        except Exception:
            self.name = self._fallback.name
        self._fallback.write_record(account_id, record)


class MemoryStore:
    """The storage-agnostic file interface agent logic and routes
    use. Seeding and old-document migration happen here, once, on
    first read — whichever backend sits underneath."""

    def __init__(self, backend, account_id: str):
        self._backend = backend
        self._account_id = account_id

    @property
    def storage(self) -> str:
        return getattr(self._backend, "name", "cloud")

    # -- record handling -----------------------------------------------------
    def _seed_record(self) -> dict:
        now = _now_iso()
        return {"version": 2, "updatedAt": now, "deletedAt": None,
                "files": {name: {"markdown": text, "updatedAt": now}
                          for name, text in
                          MEMORY_FILE_TEMPLATES.items()}}

    def _load(self) -> dict:
        raw = self._backend.read_record(self._account_id)
        if raw is None:
            record = self._seed_record()
            self._backend.write_record(self._account_id, record)
            return record
        if isinstance(raw.get("files"), dict):
            files = {}
            for name, entry in raw["files"].items():
                try:
                    clean = validate_memory_name(name)
                except MemoryError:
                    continue
                if isinstance(entry, dict):
                    files[clean] = {
                        "markdown": str(entry.get("markdown") or "")
                        [:MEMORY_MAX_FILE_CHARS],
                        "updatedAt": entry.get("updatedAt")}
                elif isinstance(entry, str):
                    files[clean] = {"markdown": entry
                                    [:MEMORY_MAX_FILE_CHARS],
                                    "updatedAt": raw.get("updatedAt")}
            return {"version": 2, "files": files,
                    "updatedAt": raw.get("updatedAt"),
                    "deletedAt": raw.get("deletedAt")}
        if "markdown" in raw:
            # Old single document. An empty one with a timestamp is
            # the delete tombstone — the folder stays empty. A real
            # document migrates into files; the empty template just
            # becomes the seeded folder.
            doc = str(raw.get("markdown") or "")
            if not doc.strip() and raw.get("updatedAt"):
                record = {"version": 2, "files": {},
                          "updatedAt": raw.get("updatedAt"),
                          "deletedAt": raw.get("updatedAt")}
            elif _summary_lines(doc):
                now = raw.get("updatedAt") or _now_iso()
                record = {"version": 2, "updatedAt": now,
                          "deletedAt": None,
                          "files": {name: {"markdown": text,
                                            "updatedAt": now}
                                    for name, text in
                                    migrate_memory_doc(doc).items()}}
            else:
                record = self._seed_record()
            self._backend.write_record(self._account_id, record)
            return record
        record = self._seed_record()
        self._backend.write_record(self._account_id, record)
        return record

    def _save(self, record: dict) -> None:
        record["updatedAt"] = _now_iso()
        self._backend.write_record(self._account_id, record)

    # -- file interface --------------------------------------------------------
    def list_files(self) -> list[dict]:
        with _memory_lock:
            files = self._load()["files"]
        order = {name: i for i, name in enumerate(MEMORY_CORE_FILES)}
        return [{"name": name,
                 "updatedAt": files[name].get("updatedAt"),
                 "size": len(files[name].get("markdown") or "")}
                for name in sorted(files,
                                   key=lambda n: (order.get(n, 99), n))]

    def read_file(self, name: str) -> dict:
        clean = validate_memory_name(name)
        with _memory_lock:
            entry = self._load()["files"].get(clean)
        if entry is None:
            raise MemoryFileNotFound(
                "That page of the notebook does not exist.")
        return {"name": clean, "markdown": entry.get("markdown") or "",
                "updatedAt": entry.get("updatedAt")}

    def read_files(self, names=None) -> dict[str, str]:
        """{name: markdown} for the files that exist (core files by
        default) — what the agent reads before planning."""
        with _memory_lock:
            files = self._load()["files"]
        wanted = names or MEMORY_CORE_FILES
        return {name: files[name].get("markdown") or ""
                for name in wanted if name in files}

    def write_file(self, name: str, markdown: str) -> dict:
        return self.write_files({name: markdown})[validate_memory_name(name)]

    def write_files(self, updates: dict[str, str]) -> dict[str, dict]:
        cleaned = {}
        for name, markdown in (updates or {}).items():
            clean = validate_memory_name(name)
            text = str(markdown or "")
            if len(text) > MEMORY_MAX_FILE_CHARS:
                raise MemoryError(
                    "That page is too long — keep each page under "
                    f"{MEMORY_MAX_FILE_CHARS:,} characters.")
            cleaned[clean] = text
        with _memory_lock:
            record = self._load()
            new_names = [n for n in cleaned if n not in record["files"]]
            if len(record["files"]) + len(new_names) > MEMORY_MAX_FILES:
                raise MemoryError(
                    f"The notebook holds at most {MEMORY_MAX_FILES} "
                    "pages. Delete one before adding another.")
            now = _now_iso()
            for name, text in cleaned.items():
                record["files"][name] = {"markdown": text,
                                         "updatedAt": now}
            record["deletedAt"] = None
            self._save(record)
        return {name: {"name": name, "markdown": text,
                       "updatedAt": now}
                for name, text in cleaned.items()}

    def delete_file(self, name: str) -> dict:
        clean = validate_memory_name(name)
        with _memory_lock:
            record = self._load()
            if clean not in record["files"]:
                raise MemoryFileNotFound(
                    "That page of the notebook does not exist.")
            del record["files"][clean]
            self._save(record)
        return {"name": clean, "deleted": True}

    def delete_all(self) -> dict:
        """Tombstone: an empty folder with a timestamp syncs, so a
        stale copy cannot resurrect a deleted notebook."""
        with _memory_lock:
            now = _now_iso()
            record = {"version": 2, "files": {}, "updatedAt": now,
                      "deletedAt": now}
            self._backend.write_record(self._account_id, record)
        return {"files": [], "storage": self.storage}


def memory_store(account_id: str, backend=None) -> MemoryStore:
    """The store for one account: settings-sync backend with the
    in-process fallback, unless a backend is injected (tests, and
    later Drive/device)."""
    if backend is None:
        backend = _FallbackMemoryBackend(
            SettingsSyncMemoryBackend(),
            InProcessMemoryBackend(_process_memory_records))
    return MemoryStore(backend, account_id)


def list_memory(account_id: str, backend=None) -> dict:
    store = memory_store(account_id, backend)
    return {"files": store.list_files(), "storage": store.storage}


def delete_memory(account_id: str, backend=None) -> dict:
    return memory_store(account_id, backend).delete_all()



# --- past-chat recall ------------------------------------------------------------
# The agent remembers its own conversations with THIS student: when a
# goal points back ("that rotation trick you showed me") or its topic
# matches an earlier chat, the job looks through the student's own
# stored chats (Supabase chats + exchanges, full-text payloads) and
# the writing steps draw on what was actually said then. Isolation is
# structural, like sync.py: account_id is bound in every query, on
# both tables, and deleted chats are excluded in SQL — then checked
# again in Python, so a row that is not this student's (or is from a
# deleted chat) can never reach a prompt even if a query regresses.
# Signed out / local / no cloud: recall is unavailable and the job
# says so plainly instead of pretending to remember.

RECALL_MAX_SNIPPETS = 6
RECALL_SNIPPET_CHARS = 600
_RECALL_CANDIDATES = 60
_RECALL_PER_CHAT = 2

# Phrases that point at an earlier conversation. A bare "that" is
# deliberately not enough ("make a test that covers rotation" points
# at nothing) — "that" only counts with a thing it can point at.
_PAST_REF_RE = re.compile(
    r"\blast time\b|\bwe (?:discussed|talked|did|solved|covered)\b"
    r"|\byou (?:showed|taught|explained|told|gave)\b"
    r"|\bthat (?:trick|method|question|chat|problem|example|idea|"
    r"approach|formula|diagram|one)\b"
    r"|\bagain\b|\bremember\b|\bearlier\b|\bprevious(?:ly)?\b"
    r"|\blast chat\b|\byesterday\b|\bbefore\b",
    re.IGNORECASE)

_RECALL_STOPWORDS = {
    "make", "makes", "made", "please", "want", "wants", "need",
    "needs", "give", "gives", "show", "shows", "explain", "explains",
    "explanation", "teach", "test", "tests", "mock", "question",
    "questions", "pyq", "pyqs", "problems", "problem", "practice",
    "set", "sets", "pdf", "sheet", "revision", "lecture", "lectures",
    "series", "episode", "episodes", "chapter", "topic", "topics",
    "about", "with", "from", "that", "this", "what", "when", "where",
    "which", "there", "their", "them", "then", "than", "into",
    "your", "yours", "mine", "last", "time", "again", "earlier",
    "remember", "discussed", "showed", "taught", "before", "after",
    "some", "more", "most", "very", "just", "like", "help", "helps",
    "good", "best", "hard", "easy", "full", "only", "also", "have",
    "been", "were", "will", "would", "could", "should", "does",
    "done", "each", "every", "over", "under", "between", "using",
    "used", "uses",
}


def goal_references_past(goal: str) -> bool:
    """True when the student's words point at an earlier chat."""
    return bool(_PAST_REF_RE.search(str(goal or "")))


def recall_terms(goal: str, specs: list[dict] | None = None) -> list[str]:
    """Topic words worth searching past chats for: content words from
    the goal plus each planned creation's topic/chapter, de-duplicated,
    capped. Numbers and instruction words never become search terms."""
    words: list[str] = []
    sources = [str(goal or "")]
    for spec in specs or []:
        sources.append(str(spec.get("topic") or ""))
        sources.append(str(spec.get("chapter") or ""))
    for source in sources:
        for word in re.split(r"[^a-z0-9]+", source.lower()):
            if len(word) >= 3 and not word.isdigit() \
                    and word not in _RECALL_STOPWORDS \
                    and word not in words:
                words.append(word)
    return words[:8]


def _exchange_text(payload: Any) -> tuple[str, str]:
    """(student question, teacher answer) from one exchange payload —
    the answer variant the student actually saw, mirroring
    chat_export's reading of the same payload shape."""
    if not isinstance(payload, dict):
        return "", ""
    question = payload.get("question")
    question = question if isinstance(question, str) else ""
    answer = ""
    variants = payload.get("variants")
    if isinstance(variants, list) and variants:
        idx = payload.get("variantIdx")
        picked = variants[idx] if isinstance(idx, int) \
            and 0 <= idx < len(variants) else variants[-1]
        if isinstance(picked, str):
            answer = picked
    if not answer.strip():
        live = payload.get("liveText")
        answer = live if isinstance(live, str) else ""
    return question, answer


def _recall_row_ok(row: dict, account_id: str) -> bool:
    """Defence in depth behind the SQL: only this account's rows from
    chats that are not deleted may become snippets."""
    return str(row.get("account_id") or "") == str(account_id) \
        and not row.get("chat_deleted_at")


def _snippet_window(text: str, terms: list[str], limit: int) -> str:
    """The part of `text` around the first search-term hit."""
    flat = re.sub(r"\s+", " ", text).strip()
    if len(flat) <= limit:
        return flat
    low = flat.lower()
    hits = [low.find(t) for t in terms if low.find(t) >= 0]
    start = max(0, (min(hits) if hits else 0) - limit // 3)
    # Ellipses count inside the limit, so callers' caps hold exactly.
    out = flat[start:start + max(1, limit - 2)]
    return ("…" if start else "") + out.strip() + "…"


def _recall_date(row: dict) -> str:
    value = row.get("chat_updated_at") or row.get("updated_at") \
        or row.get("chat_created_at")
    if value is None:
        return ""
    iso = value.isoformat() if hasattr(value, "isoformat") else str(value)
    return iso[:10]


def _make_snippet(row: dict, terms: list[str],
                  neighbours: list[dict]) -> dict:
    question, answer = _exchange_text(row.get("payload"))
    main = " ".join(part for part in (
        f"You asked: {clean_text(question, 300)}" if question.strip()
        else "",
        f"I explained: {clean_text(answer, 900)}" if answer.strip()
        else "") if part)
    parts = []
    before = [n for n in neighbours
              if (n.get("seq") or 0) < (row.get("seq") or 0)]
    after = [n for n in neighbours
             if (n.get("seq") or 0) > (row.get("seq") or 0)]
    for group, label in ((before[-1:], "Just before that"),
                         (after[:1], "Just after that")):
        for n in group:
            q, a = _exchange_text(n.get("payload"))
            gist = clean_text(q or a, 160)
            if gist:
                parts.append(f"{label}: {_snippet_window(gist, terms, 110)}")
    context = " ".join(parts)
    budget = RECALL_SNIPPET_CHARS - len(context) - (1 if context else 0)
    text = _snippet_window(main, terms, max(120, budget))
    if context:
        text = f"{text} {context}"
    return {
        "title": clean_text(row.get("chat_title"), 80) or "an earlier chat",
        "date": _recall_date(row),
        "text": text[:RECALL_SNIPPET_CHARS],
        "chatId": str(row.get("chat_id") or ""),
        "seq": row.get("seq"),
    }


def search_past_chats(account_id: str, terms: list[str], *,
                      connect=None,
                      limit: int = RECALL_MAX_SNIPPETS) -> list[dict] | None:
    """Search THIS student's own past chats for `terms`.

    Returns snippet dicts ({title, date, text, chatId, seq}) ranked
    by distinct terms matched, then total hits, then recency; []
    when the search ran and nothing matched; None when recall is
    unavailable (no account, the local single-owner install, or no
    cloud database configured) so callers can skip honestly.
    `connect` is injectable for tests (cloud_store.connect shape)."""
    if not account_id or account_id == "local" or not terms:
        return None
    if connect is None:
        try:
            import cloud_store
        except Exception:
            return None
        if not cloud_store.configured():
            return None
        connect = cloud_store.connect
    patterns = {}
    clauses = []
    for i, term in enumerate(terms[:8]):
        escaped = re.sub(r"([\\%_])", r"\\\1", str(term).lower())
        patterns[f"p{i}"] = f"%{escaped}%"
        clauses.append(f"e.payload::text ILIKE %(p{i})s "
                       f"OR c.title ILIKE %(p{i})s")
    params = {"account_id": account_id, **patterns}
    with connect() as con:
        rows = con.execute(
            "SELECT e.chat_id, e.account_id, e.seq, e.payload, "
            "e.updated_at, c.title AS chat_title, "
            "c.created_at AS chat_created_at, "
            "c.updated_at AS chat_updated_at, "
            "c.deleted_at AS chat_deleted_at "
            "FROM exchanges e JOIN chats c ON c.id = e.chat_id "
            "WHERE e.account_id = %(account_id)s "
            "AND c.account_id = %(account_id)s "
            "AND c.deleted_at IS NULL "
            f"AND ({' OR '.join(clauses)}) "
            "ORDER BY e.updated_at DESC "
            f"LIMIT {_RECALL_CANDIDATES}",
            params).fetchall()
        scored = []
        for row in rows or []:
            if not _recall_row_ok(row, account_id):
                continue
            question, answer = _exchange_text(row.get("payload"))
            haystack = f"{row.get('chat_title') or ''} {question} {answer}" \
                .lower()
            distinct = sum(1 for t in terms if t in haystack)
            if not distinct:
                continue
            hits = sum(haystack.count(t) for t in terms)
            when = row.get("updated_at") or row.get("chat_updated_at")
            stamp = when.timestamp() if hasattr(when, "timestamp") \
                else 0.0
            scored.append((distinct, hits, stamp, row))
        scored.sort(key=lambda item: item[:3], reverse=True)
        picked: list[dict] = []
        per_chat: dict[str, int] = {}
        picked_seqs: dict[str, set] = {}
        for _, _, _, row in scored:
            chat_id = str(row.get("chat_id") or "")
            seq = row.get("seq") or 0
            if per_chat.get(chat_id, 0) >= _RECALL_PER_CHAT:
                continue
            if any(abs(seq - s) <= 1
                   for s in picked_seqs.get(chat_id, set())):
                continue    # neighbour context already covers it
            neighbours = con.execute(
                "SELECT e.chat_id, e.account_id, e.seq, e.payload, "
                "e.updated_at, c.title AS chat_title, "
                "c.created_at AS chat_created_at, "
                "c.updated_at AS chat_updated_at, "
                "c.deleted_at AS chat_deleted_at "
                "FROM exchanges e JOIN chats c ON c.id = e.chat_id "
                "WHERE e.account_id = %(account_id)s "
                "AND c.account_id = %(account_id)s "
                "AND c.deleted_at IS NULL "
                "AND e.chat_id = %(chat_id)s "
                "AND e.seq BETWEEN %(seq_lo)s AND %(seq_hi)s "
                "ORDER BY e.seq",
                {"account_id": account_id, "chat_id": row.get("chat_id"),
                 "seq_lo": seq - 1, "seq_hi": seq + 1}).fetchall()
            neighbours = [n for n in neighbours or []
                          if _recall_row_ok(n, account_id)
                          and str(n.get("chat_id") or "") == chat_id
                          and (n.get("seq") or 0) != seq]
            picked.append(_make_snippet(row, terms, neighbours))
            per_chat[chat_id] = per_chat.get(chat_id, 0) + 1
            picked_seqs.setdefault(chat_id, set()).add(seq)
            if len(picked) >= max(1, limit):
                break
    return picked


def _recall_block(snippets: list[dict] | None) -> str:
    """Prompt block carrying recalled snippets. The writing model is
    told to reference its own history naturally and never to name
    any mechanism — to the student it simply remembers."""
    if not snippets:
        return ""
    lines = []
    for snip in snippets[:4]:
        when = f", {snip['date']}" if snip.get("date") else ""
        lines.append(f"- From your chat \"{snip.get('title')}\"{when}: "
                     f"{snip.get('text')}")
    return ("\n\nFrom this student's own past chats with you:\n"
            + "\n".join(lines)
            + "\nDraw on this naturally where it helps, the way a "
              "teacher who remembers would (\"the trick from your "
              "rotation chat\"). Never say you searched anything and "
              "never name any tool or mechanism.")


def _recall_citations(snippets: list[dict] | None) -> list[str]:
    out = []
    for snip in snippets or []:
        label = f"From your chat: {snip.get('title')}"
        if label not in out:
            out.append(label)
    return out[:3]


# --- registry ------------------------------------------------------------------

_registry: dict[str, Job] = {}
_registry_lock = threading.Lock()
_slots = threading.Semaphore(MAX_CONCURRENT_JOBS)


def start_job(job_id: str, goal: str, deps: Deps,
              fields: dict | None = None) -> Job | None:
    """Start a job, or join the one already running/finished under
    this jobId (leave-and-return, reconnect, Resume after a recycle
    where the registry is empty and this simply starts fresh).

    Join is owner-only: if the jobId already belongs to a different
    account, return None and replay nothing — the route answers the
    same 404 "unknown" as for a job that never existed."""
    job_id = str(job_id).strip()
    goal = str(goal).strip()
    with _registry_lock:
        existing = _registry.get(job_id)
        if existing is not None:
            return existing if existing.owned_by(deps.account_id) \
                else None
        job = Job(job_id, goal, deps, fields=fields)
        _registry[job_id] = job
        # Bound memory: forget the oldest finished jobs first.
        finished = [j for j in _registry.values()
                    if j.status in ("done", "failed")]
        for old in finished[:max(0, len(_registry) - _REGISTRY_MAX)]:
            _registry.pop(old.id, None)
    refusal = guardrail.check(goal)
    if refusal:
        # Before planning, before any search or model call.
        job.steps = []
        job._finish("failed", error=refusal)
        return job
    threading.Thread(target=_run, args=(job,), daemon=True).start()
    return job


def get_job(job_id: str, account_id=None) -> dict | None:
    """Snapshot for the owning account only. A different account
    gets None — indistinguishable from an unknown/recycled job."""
    with _registry_lock:
        job = _registry.get(str(job_id).strip())
    if job is None or not job.owned_by(account_id):
        return None
    return job.snapshot()


def _reset_for_tests() -> None:
    global _slots
    with _registry_lock:
        _registry.clear()
    _slots = threading.Semaphore(MAX_CONCURRENT_JOBS)


# --- execution -------------------------------------------------------------------

def _chapters(deps: Deps) -> list[dict]:
    try:
        meta = deps.get_meta() if deps.get_meta else {}
    except Exception:
        return []
    return [c for c in (meta.get("chapterDetails") or [])
            if isinstance(c, dict) and c.get("name")]


def _plan(job: Job, chapters: list[dict],
          memory_files: dict | None = None) -> dict:
    names = ", ".join(
        f"{c['name']} ({c.get('subject') or ''})" for c in chapters[:200])
    kinds = "\n".join(f'- "{name}": {spec.description}'
                      for name, spec in KIND_REGISTRY.items())
    summary = memory_summary(memory_files or {})
    memory = ("\nWhat you remember about this student (use it to choose "
              "the level and topics; never mention it):\n" + summary + "\n"
              if summary else "")
    try:
        raw = job.call_model([{"role": "user", "content":
                               _PLAN_PROMPT.format(goal=job.goal,
                                                   chapters=names,
                                                   kinds=kinds,
                                                   memory=memory)}])
        plan = _normalise_plan(_extract_json(raw), job.goal)
        if plan:
            return plan
    except Exception:
        pass
    return fallback_plan(job.goal)


def _resolve_specs(specs: list[dict], goal: str,
                   chapters: list[dict]) -> None:
    for spec in specs:
        spec["_explicitChapter"] = bool(spec.get("chapter"))
        chapter = match_chapter(
            spec.get("chapter") or spec.get("topic") or goal,
            chapters, spec.get("subject"))
        if chapter is None and spec.get("chapter"):
            chapter = match_chapter(goal, chapters, spec.get("subject"))
        spec["_chapter"] = chapter
        if chapter:
            spec["chapter"] = chapter["name"]
            spec["subject"] = chapter.get("subject") or spec.get("subject")


def _steps_for(specs: list[dict], remember: bool = False,
               recall: bool = False) -> list[dict]:
    """Visible plan steps, derived from the kind registry flags."""
    kinds = [KIND_REGISTRY[s["kind"]] for s in specs]

    def step(step_id, title, activity=None):
        return {"id": step_id, "title": title, "status": "pending",
                "message": "",
                "activity": activity or _STEP_ACTIVITY.get(
                    step_id, "thinking")}

    steps = [{"id": "plan", "title": "Planning your creation",
              "status": "running",
              "message": "Understanding what you want…",
              "activity": "thinking"}]
    if recall:
        steps.append(step("recall", "Looking back at your past chats"))
    if any(k.select for k in kinds):
        steps.append(step("select",
                          "Picking real questions from the bank"))
    if any(k.notes or k.explanations or k.write for k in kinds):
        steps.append(step(
            "prepare", "Writing explanations and reading your notes"))
    if any(k.check for k in kinds):
        steps.append(step("check", "Checking the lecture plan"))
    seen_steps = {s["id"] for s in steps}
    for kind in kinds:
        for step_id, title, activity in kind.steps:
            if step_id not in seen_steps:
                seen_steps.add(step_id)
                steps.append(step(step_id, title, activity))
    steps.append(step("compose", "Putting it together"))
    if remember:
        steps.append(step("remember", "Remembering what helps you"))
    steps.append(step("save", "Saving to your Studio"))
    return steps


def _select(job: Job, spec: dict, cache: dict) -> tuple[list[dict], int]:
    """(picked rows, honest pool size) for one spec. Test+PDF of the
    same chapter share one selection, so the paper matches the test."""
    count = spec.get("count") or DEFAULT_COUNT
    chapter = spec.get("_chapter")
    key = (str(chapter.get("id")) if chapter else
           (spec.get("topic") or job.goal).lower())
    if key in cache:
        rows, pool = cache[key]
        return rows[:count], pool
    deps = job.deps
    picked: list[dict] = []
    pool = 0
    if chapter and deps.get_drill:
        base = {"mode": "chapter", "chapterId": chapter.get("id"),
                "subject": [chapter.get("subject")],
                "order": "recent", "limit": 200}
        unique = deps.get_drill({**base, "uniqueOnly": True}) or {}
        unique_rows = [dict(r, _unique=True)
                       for r in unique.get("questions") or []]
        pool = int(unique.get("available") or len(unique_rows))
        rows = unique_rows
        if len([r for r in unique_rows if _row_ok(r)]) < count:
            everything = deps.get_drill(base) or {}
            seen = {str(r["qid"]) for r in unique_rows}
            rows = unique_rows + [dict(r) for r in
                                  everything.get("questions") or []
                                  if str(r["qid"]) not in seen]
            pool = int(everything.get("available") or pool)
        picked = pick_spread(rows, MAX_COUNT)
    elif deps.search_questions:
        query = spec.get("topic") or spec.get("chapter") or job.goal
        found = deps.search_questions(query, 100) or []
        rows = [dict(r) for r in found]
        pool = len(rows)
        picked = pick_spread(rows, MAX_COUNT)
    cache[key] = (picked, pool)
    return picked[:count], pool


def _passages(job: Job, spec: dict) -> list[dict]:
    if not job.deps.retrieve:
        return []
    query = spec.get("topic") or spec.get("chapter") or job.goal
    try:
        hits = job.deps.retrieve(query) or []
    except Exception:
        return []
    return [h for h in hits if isinstance(h, dict) and h.get("text")][:8]


def _citations(passages: list[dict]) -> list[str]:
    out = []
    for p in passages:
        topic = clean_text(p.get("topic"), 60) or "Your notes"
        label = f"{topic} · p.{p['page']}" if p.get("page") else topic
        if label not in out:
            out.append(label)
    return out[:8]


def _passage_block(passages: list[dict]) -> str:
    return "\n\n".join(
        f"[{i + 1}] {clean_text(p.get('topic'), 60)}"
        f"{' p.' + str(p['page']) if p.get('page') else ''}\n"
        f"{clean_text(p.get('text'), 1200)}"
        for i, p in enumerate(passages))


def _explain_batch(job: Job, qids: list[str], sub_id: str,
                   title: str, out: dict, questions: dict,
                   recall: list[dict] | None = None) -> None:
    job._subtask("prepare", sub_id, title, "running",
                 f"Writing explanations for {len(qids)} questions…")
    fetched = {}
    for qid in qids:
        try:
            q = job.deps.get_question(qid) if job.deps.get_question else None
        except Exception:
            q = None
        if q:
            fetched[qid] = q
    with job._lock:
        questions.update(fetched)
    written: dict[str, str] = {}
    if fetched:
        lines = []
        for qid, q in fetched.items():
            options = "; ".join(
                clean_text(o.get("textPlain") or o.get("text"), 200)
                for o in q.get("options") or [] if isinstance(o, dict))
            lines.append(
                f"qid {qid}\nQuestion: {clean_text(q.get('stemText'), 900)}\n"
                f"Options: {options}\nAnswer: "
                f"{clean_text(q.get('answer'), 200)}\n"
                f"Bank solution: {clean_text(q.get('solutionText'), 900)}")
        try:
            raw = job.call_model([{"role": "user", "content":
                "Write a short, clear explanation for each JEE question "
                "below: why the answer is right, in plain student words, "
                "maths in $...$. Reply with ONLY JSON mapping each qid "
                "to its explanation string. No author names, no links."
                + _recall_block(recall) + "\n\n"
                + "\n\n".join(lines)}])
            parsed = _extract_json(raw) or {}
            written = {str(k): clean_text(v, 2000)
                       for k, v in parsed.items() if clean_text(v)}
        except Exception:
            written = {}
    fallback_used = False
    for qid in qids:
        if qid in written:
            out[qid] = written[qid]
            continue
        fallback_used = True
        q = fetched.get(qid) or {}
        solution = clean_text(q.get("solutionText"), 2000)
        answer = clean_text(q.get("answer"), 200)
        out[qid] = solution or (f"The correct answer is {answer}."
                                if answer else
                                "See the answer key for this question.")
    job._subtask("prepare", sub_id, title, "done",
                 "Explanations ready (some from the bank's own solutions)."
                 if fallback_used else "Explanations ready.")


def _explanation_doc(job: Job, spec: dict, passages: list[dict],
                     recall: list[dict] | None = None) -> dict:
    topic = spec.get("topic") or spec.get("chapter") or job.goal
    try:
        raw = job.call_model([{"role": "user", "content":
            f"Explain {topic} for a JEE student, using only these notes "
            "pages. Plain words first, then the exact idea, formulas in "
            "$...$, and the common trap. Reply with ONLY JSON: "
            '{"sections": [{"heading": "...", "body": "..."}]} with '
            "3 to 5 sections. No author names, no links."
            + _recall_block(recall) + "\n\n"
            + _passage_block(passages)}], explainer=True)
        parsed = _extract_json(raw) or {}
        sections = [{"heading": clean_text(s.get("heading"), 80),
                     "body": clean_text(s.get("body"), 3000)}
                    for s in parsed.get("sections") or []
                    if isinstance(s, dict) and clean_text(s.get("body"))]
        if sections:
            return {"sections": sections[:6]}
    except Exception:
        pass
    sections = [{"heading": clean_text(p.get("topic"), 80)
                 or f"Part {i + 1}",
                 "body": clean_text(p.get("text"), 1500)}
                for i, p in enumerate(passages[:5])]
    if recall:
        # Dead lane, still honest: the student's own earlier chat is
        # shown as itself, never dressed up as a fresh explanation.
        sections.append({
            "heading": "From your earlier chat",
            "body": "\n\n".join(
                f"From your chat \"{s.get('title')}\""
                f"{' (' + s['date'] + ')' if s.get('date') else ''}: "
                f"{s.get('text')}" for s in recall[:3])})
    return {"sections": sections or [{
        "heading": "What to revise",
        "body": f"Your notes did not have a clear page on {topic}. "
                "Try naming the chapter, like \"rotation\" or "
                "\"thermodynamics\", and I will build this from its pages."}]}


_FIGURE_WORDS = re.compile(
    r"\b(graph|curve|diagram|figure|circuit|ray|triangle|circle|vector|"
    r"field lines|free body|incline|pendulum|wave|lens|mirror|orbit|"
    r"trajectory|parabola|ellipse|hyperbola|coordinate|axes)\b",
    re.IGNORECASE)


def _figure_for(question: str, answer: str) -> str:
    """Name what the board should draw when an episode is
    figure-worthy; "" when words and maths carry it."""
    match = _FIGURE_WORDS.search(f"{question} {answer}")
    if not match:
        return ""
    return f"Draw the {match.group(1).lower()} for this episode, " \
           "labelled, before the algebra."


def check_episodes(episodes: list[dict]) -> list[str]:
    """Outline self-check, run as a job step before a series is
    marked ready: every episode has one clear board question and a
    teachable answer (so its your-turn gate is feasible), no
    citations/author credit, and figure-worthy episodes name their
    figure. Deterministic fixes (strip credit, name the figure) are
    applied in place; what remains is returned as complaints.
    episodes[].checked records the verdict per episode.

    Honest limit: this checks the outline, not the rendered board.
    The board is a client canvas and episodes generate lazily on
    play, so screenshot-level checking belongs to the client; no
    episode walk is pre-generated here (quota), so there is no walk
    payload to validate with walk.normalise_walk at job time."""
    complaints = []
    for ep in episodes:
        problems = []
        question = clean_text(ep.get("question"), 1500)
        answer = clean_text(ep.get("answer"), 3000)
        ep["question"], ep["answer"] = question, answer
        if len(question) < 15:
            problems.append("question is too thin to teach from")
        if question.count("?") > 2:
            problems.append("question asks too many things at once; "
                            "one board question per episode")
        if len(answer) < 40:
            problems.append("answer is too thin to teach from or to "
                            "build a your-turn gate on")
        figure = clean_text(ep.get("figure"), 200) or \
            _figure_for(question, answer)
        if figure:
            ep["figure"] = figure
        else:
            ep.pop("figure", None)
        ep["checked"] = not problems
        complaints.extend(f"{ep.get('title') or ep.get('id')}: {p}"
                          for p in problems)
    return complaints


def _series_episodes(job: Job, spec: dict, passages: list[dict],
                     rows: list[dict],
                     complaints: list[str] | None = None,
                     recall: list[dict] | None = None
                     ) -> tuple[list[dict], bool]:
    """(episodes, model_made). With complaints, this is the one
    regeneration the self-check is allowed: same outline ask, with
    the checker's complaints named. It counts inside the job's hard
    model budget like every other call."""
    count = spec.get("count") or DEFAULT_EPISODES
    topic = spec.get("topic") or spec.get("chapter") or job.goal
    fix = ("\nA checker rejected the previous outline for these "
           "reasons; fix every one:\n- " + "\n- ".join(complaints) + "\n"
           if complaints else "")
    try:
        raw = job.call_model([{"role": "user", "content":
            f"Plan a {count}-episode lecture series on {topic} for a JEE "
            "student, grounded in these notes pages. One idea per "
            "episode, in teaching order. Each episode needs ONE clear "
            "question the teacher works through on the board, the full "
            "answer to teach from (maths in $...$), and a figure line "
            "naming what to draw on the board, or an empty string when "
            "no figure helps." + fix + " Reply with ONLY JSON: "
            '{"episodes": [{"title": "...", "question": "...", '
            '"answer": "...", "figure": "..."}]}. '
            "No author names, no links, no citations."
            + _recall_block(recall) + "\n\n"
            + _passage_block(passages)}],
            explainer=complaints is None)
        parsed = _extract_json(raw) or {}
        episodes = []
        for i, ep in enumerate(parsed.get("episodes") or []):
            if not isinstance(ep, dict):
                continue
            question = clean_text(ep.get("question"), 1500)
            answer = clean_text(ep.get("answer"), 3000)
            if question and answer:
                episode = {
                    "id": f"ep-{len(episodes) + 1}",
                    "title": clean_text(ep.get("title"), 80)
                    or f"Episode {len(episodes) + 1}",
                    "question": question, "answer": answer}
                figure = clean_text(ep.get("figure"), 200)
                if figure:
                    episode["figure"] = figure
                episodes.append(episode)
        if episodes:
            return episodes[:MAX_EPISODES], True
    except Exception:
        pass
    if complaints:
        return [], False
    # Fallback: real bank questions as episodes, else notes pages.
    episodes = []
    for row in rows[:count]:
        try:
            q = job.deps.get_question(str(row["qid"])) \
                if job.deps.get_question else None
        except Exception:
            q = None
        if not q or not clean_text(q.get("stemText")):
            continue
        answer = clean_text(q.get("solutionText"), 3000) or \
            f"The correct answer is {clean_text(q.get('answer'), 200)}."
        episodes.append({
            "id": f"ep-{len(episodes) + 1}",
            "title": clean_text(row.get("topic"), 80)
            or f"Episode {len(episodes) + 1}",
            "question": clean_text(q.get("stemText"), 1500),
            "answer": answer})
    if episodes:
        return episodes, False
    for i, p in enumerate(passages[:count]):
        episodes.append({
            "id": f"ep-{i + 1}",
            "title": clean_text(p.get("topic"), 80) or f"Episode {i + 1}",
            "question": f"Explain {clean_text(p.get('topic'), 80) or topic} "
                        "step by step, with the key formula and one "
                        "worked example.",
            "answer": clean_text(p.get("text"), 3000)})
    return episodes, False


def _artefact_title(spec: dict, rows: list[dict]) -> str:
    chapter = spec.get("_chapter") or {}
    where = chapter.get("name") or clean_text(
        spec.get("topic") or spec.get("chapter"), 60)
    kind = spec["kind"]
    if kind == "test":
        return f"{where} — {len(rows)}-question test"
    if kind == "pyq-set":
        return f"{where} — best {len(rows)} PYQs"
    if kind == "pdf":
        return f"{where} — question paper"
    if kind == "revision-sheet":
        return f"{where} — revision sheet"
    if kind == "qis-series":
        return f"{where} — lecture series"
    if kind == "autopsy":
        return f"{where} — autopsy board"
    if kind == "passport":
        return f"{where} — trap passport"
    if kind == "ladder":
        return f"{where} — twin ladder"
    if kind == "echo":
        return f"{where} — echo trail"
    if kind == "challenge":
        return "99 Percentile Challenge"
    return f"{where} — explanation"


# --- artefact kind registry ------------------------------------------------------
# The planner's menu and the executor dispatch in one place. A new
# creative kind slots in with ONE registry entry + ONE build function:
# the planner prompt, plan validation, step derivation, question
# selection, notes reading and explanation batches all follow the
# flags. (Keyword fallback in fallback_plan is the only other place a
# kind may optionally be named, so it also works with a dead lane.)

class _ArtefactFailed(Exception):
    """This one creation could not be made; message is student words."""


@dataclass
class _Ctx:
    job: Job
    spec: dict
    index: int
    rows: list
    pool: int
    artefact: dict
    explanations: dict
    questions: dict
    passages: list
    doc: dict | None = None
    episodes: list | None = None
    recall: list | None = None    # past-chat snippets drawn on
    chapters: list | None = None  # bank chapter list (challenge)
    memory_files: dict | None = None  # study.md etc (challenge)
    # Helpers studio_kinds builders use (kept here so that module
    # never imports this one).
    clean: Callable = clean_text
    extract_json: Callable = _extract_json
    reason_for: Callable = reason_for
    check_episodes: Callable = check_episodes


@dataclass
class KindSpec:
    label: str
    description: str
    build: Callable
    select: bool = False        # pick real bank questions
    needs_rows: bool = False    # fail honestly when the bank has none
    qids: bool = False          # artefact carries the picked qids
    notes: bool = False         # read notes pages as a sub-task
    explanations: bool = False  # explanation batches for picked qids
    write: str | None = None    # "doc" | "series" second-wave sub-task
    check: bool = False         # outline self-check step
    count_default: int = 0
    count_max: int = 0
    # Launch-set kinds: named visible steps + a prebuild that runs
    # before compose and returns the artefact payload to merge.
    steps: tuple = ()
    prebuild: Callable | None = None


def _build_pyq_set(ctx: _Ctx) -> None:
    ctx.artefact["reasons"] = {str(r["qid"]): reason_for(r)
                               for r in ctx.rows}


def _build_test(ctx: _Ctx) -> None:
    _build_pyq_set(ctx)
    ctx.artefact["durationMin"] = ctx.spec.get("durationMin") or \
        max(1, min(180, 2 * len(ctx.rows)))
    ctx.artefact["explanations"] = {
        qid: ctx.explanations[qid] for qid in ctx.artefact["qids"]
        if qid in ctx.explanations}


def _build_pdf(ctx: _Ctx) -> None:
    ctx.artefact["explanations"] = {
        qid: ctx.explanations[qid] for qid in ctx.artefact["qids"]
        if qid in ctx.explanations}
    chapter = ctx.spec.get("_chapter") or {}
    where = chapter.get("name") or "these topics"
    key_lines = []
    for n, qid in enumerate(ctx.artefact["qids"], 1):
        answer = clean_text((ctx.questions.get(qid) or {}).get("answer"),
                            200)
        key_lines.append(
            f"{n}. Answer: {answer or 'see explanation'}\n"
            f"{ctx.explanations.get(qid, '')}".strip())
    ctx.artefact["doc"] = {"sections": [
        {"heading": "About this paper",
         "body": f"{len(ctx.rows)} past-year questions on {where}, "
                 f"picked from a pool of {ctx.pool}. Attempt them "
                 "first, then check the answer key at the end."},
        {"heading": "Questions", "body": "The questions follow below."},
        {"heading": "Answer key and explanations",
         "body": "\n\n".join(key_lines)}]}
    ctx.artefact["citations"] = _citations(ctx.passages) \
        + _recall_citations(ctx.recall)


def _build_revision_sheet(ctx: _Ctx) -> None:
    chapter = ctx.spec.get("_chapter") or {}
    if not chapter:
        raise _ArtefactFailed(
            "I could not find that chapter for a revision sheet. "
            "Try naming it exactly, like \"amines\" or \"rotation\".")
    ctx.artefact["poolCount"] = int(chapter.get("count") or ctx.pool)


def _build_explanation(ctx: _Ctx) -> None:
    ctx.artefact["poolCount"] = len(ctx.passages)
    ctx.artefact["doc"] = ctx.doc or _explanation_doc(
        ctx.job, ctx.spec, ctx.passages, recall=ctx.recall)
    ctx.artefact["citations"] = _citations(ctx.passages) \
        + _recall_citations(ctx.recall)


def _build_qis_series(ctx: _Ctx) -> None:
    episodes = ctx.episodes
    if episodes is None:
        episodes, _ = _series_episodes(ctx.job, ctx.spec, ctx.passages,
                                       ctx.rows, recall=ctx.recall)
        check_episodes(episodes)
    if not episodes:
        raise _ArtefactFailed(
            "I could not build a lecture series on that yet. "
            "Try naming a chapter, like \"rotation\".")
    ctx.artefact["episodes"] = episodes
    if not ctx.artefact["poolCount"]:
        ctx.artefact["poolCount"] = len(ctx.passages)


KIND_REGISTRY: dict[str, KindSpec] = {
    "pyq-set": KindSpec(
        "PYQ set", "a picked set of past-year questions",
        _build_pyq_set, select=True, needs_rows=True, qids=True,
        count_default=DEFAULT_COUNT, count_max=MAX_COUNT),
    "test": KindSpec(
        "test", "a timed test of past-year questions",
        _build_test, select=True, needs_rows=True, qids=True,
        explanations=True,
        count_default=DEFAULT_COUNT, count_max=MAX_COUNT),
    "pdf": KindSpec(
        "question paper",
        "a printable question paper with answer key and explanations",
        _build_pdf, select=True, needs_rows=True, qids=True,
        notes=True, explanations=True,
        count_default=DEFAULT_COUNT, count_max=MAX_COUNT),
    "explanation": KindSpec(
        "explanation", "a written explanation of a topic, from the notes",
        _build_explanation, notes=True, write="doc"),
    "qis-series": KindSpec(
        "lecture series", "a short lecture series, one idea per episode",
        _build_qis_series, select=True, qids=True, notes=True,
        write="series", check=True,
        count_default=DEFAULT_EPISODES, count_max=MAX_EPISODES),
    "revision-sheet": KindSpec(
        "revision sheet", "pointer to a chapter revision sheet",
        _build_revision_sheet),
    "autopsy": KindSpec(
        "autopsy board",
        "investigate why the student keeps losing marks on a topic, "
        "from their real wrong attempts: mistake groups, matching "
        "traps and notes pages, one verdict habit, a repair set and "
        "a walk for the worst group",
        lambda ctx: None, select=True, qids=True,
        steps=(("autopsy-read", "Reading your attempts", "searching"),
               ("autopsy-cluster", "Grouping your mistakes", "thinking"),
               ("autopsy-match", "Matching traps and notes pages",
                "searching"),
               ("autopsy-verdict", "Writing the verdict", "writing"),
               ("autopsy-repair", "Building your repair set",
                "building")),
        prebuild=lambda ctx: _studio_kinds().build_autopsy(ctx)),
    "passport": KindSpec(
        "trap passport",
        "the traps that have actually caught the student, stamped "
        "active/stamped/retired with immunity drill questions for "
        "each active trap",
        lambda ctx: None, select=True, qids=True,
        steps=(("passport-collect",
                "Collecting traps you have fallen for", "searching"),
               ("passport-stamp", "Stamping your passport", "building"),
               ("passport-drills", "Building immunity drills",
                "building")),
        prebuild=lambda ctx: _studio_kinds().build_passport(ctx)),
    "ladder": KindSpec(
        "twin ladder",
        "one question or topic becomes six real dated rungs of the "
        "same idea, easiest first, each with a drill and a walk",
        lambda ctx: None, select=True, qids=True,
        steps=(("ladder-find", "Finding your question's family",
                "searching"),
               ("ladder-order",
                "Ordering the rungs by difficulty", "thinking"),
               ("ladder-walks", "Attaching walks", "drawing")),
        prebuild=lambda ctx: _studio_kinds().build_ladder(ctx)),
    "echo": KindSpec(
        "echo trail",
        "how one question idea echoes across years in disguise: "
        "real questions oldest to newest, disguises named, honest "
        "counts and no prediction",
        lambda ctx: None, select=True, qids=True,
        steps=(("echo-trace", "Tracing this idea through the years",
                "searching"),
               ("echo-disguise", "Mapping its disguises", "thinking"),
               ("echo-pattern", "Reading the pattern", "writing")),
        prebuild=lambda ctx: _studio_kinds().build_echo(ctx)),
    "challenge": KindSpec(
        "99 percentile challenge",
        "a dated plan to the exam (JEE Main January+April sessions "
        "or JEE Advanced in May) weighted to the student's real "
        "weaknesses from saved attempts, study memory and any "
        "chapter they name: daily drills, walks and Concept Sheets, "
        "weekly tests, progress tick-off, refresh reweights it. "
        "Use when the student says they are weak at a chapter, asks "
        "for a challenge or a study plan to the exam",
        lambda ctx: None, select=True, qids=True,
        steps=(("challenge-read",
                "Reading your attempts and study notes", "searching"),
               ("challenge-plan", "Building your dated plan",
                "building"),
               ("challenge-words", "Writing your starting note",
                "writing")),
        prebuild=lambda ctx: _studio_kinds().build_challenge(ctx)),
    "week-ago": KindSpec(
        "week-ago me",
        "finds an old belief from the student's past chats and checks "
        "later real attempts on the same topic: dated quote, correction, "
        "evidence questions. Use for week-ago/past-me/what-did-I-believe asks",
        lambda ctx: None, select=True, qids=True,
        steps=(("weekago-recall", "Finding our past chats", "searching"),
               ("weekago-beliefs", "Finding what you believed", "thinking"),
               ("weekago-check", "Checking what happened later", "checking"),
               ("weekago-write", "Writing your capsules", "writing")),
        prebuild=lambda ctx: _studio_round3().build_week_ago(ctx)),
    "board-replay": KindSpec(
        "board replay",
        "draw the reconstructed wrong path next to the right path for "
        "one real question the student got wrong, gate at the divergence. "
        "Use for draw-my-wrong-solution / replay-my-mistake asks",
        lambda ctx: None, select=True, qids=True,
        steps=(("replay-read", "Reading your saved attempts", "searching"),
               ("replay-slip", "Reconstructing the slip", "thinking"),
               ("replay-board", "Preparing the board replay", "drawing"),
               ("replay-check", "Checking the board", "checking")),
        prebuild=lambda ctx: _studio_round3().build_board_replay(ctx)),
    "constitution": KindSpec(
        "study constitution",
        "drafts the student's editable study constitution from memory "
        "files and real attempt evidence, weakness clauses with pointer qids",
        lambda ctx: None, select=True, qids=True,
        steps=(("const-memory", "Reading what I remember", "searching"),
               ("const-evidence", "Checking the evidence", "checking"),
               ("const-draft", "Drafting your articles", "writing")),
        prebuild=lambda ctx: _studio_round4().build_constitution(ctx)),
    "argument": KindSpec(
        "the argument",
        "tests a challenged memory claim with for/against evidence and "
        "five deciding real questions; memory diff proposed, never silent",
        lambda ctx: None, select=True, qids=True,
        steps=(("arg-claim", "Finding the claim", "searching"),
               ("arg-evidence", "Collecting both sides", "checking"),
               ("arg-deciders", "Choosing deciding questions", "building"),
               ("arg-verdict", "Writing the verdict", "writing")),
        prebuild=lambda ctx: _studio_round4().build_argument(ctx)),
    "memory-pruner": KindSpec(
        "memory cleanup",
        "proposes prune/fix of remembered lines with evidence; student "
        "approves each change, nothing deleted silently",
        lambda ctx: None,
        steps=(("prune-read", "Reading what I remember", "searching"),
               ("prune-scan", "Checking lines against your attempts", "checking"),
               ("prune-words", "Putting reasons in plain words", "writing")),
        prebuild=lambda ctx: _studio_round4().build_memory_pruner(ctx)),
    "overnight": KindSpec(
        "overnight queue",
        "a queue ready for tomorrow from weaknesses and recent wrongs; "
        "honest that nothing runs while the phone sleeps",
        lambda ctx: None, select=True, qids=True,
        steps=(("night-read", "Looking at recent wrongs", "searching"),
               ("night-note", "Writing your dawn note", "writing")),
        prebuild=lambda ctx: _studio_round4().build_overnight(ctx)),
    "page-board": KindSpec(
        "page on the board",
        "draws one notes page on the whiteboard with gates and linked "
        "real PYQs, board payload checked",
        lambda ctx: None, select=True, qids=True, notes=True,
        steps=(("page-find", "Finding that page in your notes", "searching"),
               ("page-outline", "Outlining the board lesson", "writing"),
               ("page-check", "Checking the board", "checking")),
        prebuild=lambda ctx: _studio_round4().build_page_board(ctx)),
    "detour-reel": KindSpec(
        "detour reel",
        "one board episode per slip, built from real wrong attempts "
        "clustered by topic",
        lambda ctx: None, select=True, qids=True,
        steps=(("reel-read", "Gathering your wrong attempts", "searching"),
               ("reel-cluster", "Building one episode per slip", "drawing"),
               ("reel-check", "Checking the boards", "checking")),
        prebuild=lambda ctx: _studio_round4().build_detour_reel(ctx)),
}


def _studio_kinds():
    from . import studio_kinds
    return studio_kinds


def _studio_round3():
    from . import studio_round3
    return studio_round3


def _studio_round4():
    from . import studio_round4
    return studio_round4
KINDS = tuple(KIND_REGISTRY)
_KIND_LABEL = {name: spec.label for name, spec in KIND_REGISTRY.items()}


def _run(job: Job) -> None:
    if not _slots.acquire(blocking=False):
        job._step("plan", "running",
                  "Waiting — two creations are already being made. "
                  "Yours will start next.")
        _slots.acquire()
    try:
        with job._lock:
            job.status = "running"
        _execute(job)
    except Exception as e:  # never leave a job hanging
        for step in job.steps:
            if step["status"] == "running":
                job._step(step["id"], "failed",
                          "This step could not finish.")
        job._finish("failed",
                    error="Something went wrong while making this. "
                          "Please try again.",
                    detail=f"{type(e).__name__}: {e}")
    finally:
        _slots.release()


def _execute(job: Job) -> None:
    job._step("plan", "running", "Understanding what you want…")
    chapters = _chapters(job.deps)
    memory_files: dict[str, str] = {}
    if job.deps.memory_store:
        try:
            memory_files = job.deps.memory_store.read_files() or {}
        except Exception:
            memory_files = {}
    challenge_fields = job.fields.get("challenge") \
        if isinstance(job.fields.get("challenge"), dict) else None
    if challenge_fields is not None:
        # Home entry / Refresh: the student already picked the track
        # (and sent their finished history), so no planning call is
        # spent guessing what they meant.
        track = ("advanced" if str(challenge_fields.get("track")
                                   or "").lower() == "advanced"
                 else "main")
        plan = {"title": "99 Percentile Challenge",
                "artefacts": [{"kind": "challenge", "topic": job.goal,
                               "track": track}]}
    else:
        plan = _plan(job, chapters, memory_files)
    specs = plan["artefacts"]
    _resolve_specs(specs, job.goal, chapters)
    with job._lock:
        job.title = plan["title"]
    # Past-chat recall: look back when the student points at an
    # earlier chat, or whenever the topic words could match one and
    # recall is available. Pointing back while signed out still gets
    # the step — with an honest "sign in" line, never a fake memory.
    past_ref = goal_references_past(job.goal)
    terms = recall_terms(job.goal, specs)
    want_recall = past_ref or bool(job.deps.recall and terms)
    job._set_steps(_steps_for(specs,
                              remember=bool(job.deps.memory_store),
                              recall=want_recall))
    making = ", ".join(_KIND_LABEL[s["kind"]] for s in specs)
    job._step("plan", "done", f"Plan ready: {making}.")

    def has_step(step_id):
        return any(s["id"] == step_id for s in job.steps)

    # -- recall: the student's own past chats -----------------------------------
    recall: list[dict] = []
    if has_step("recall"):
        job._step("recall", "running", "Looking back at your past chats…",
                  activity="searching")
        found = None
        failed = False
        if job.deps.recall and terms:
            try:
                found = job.deps.recall(terms)
            except Exception:
                failed = True
        if found:
            recall = list(found)[:RECALL_MAX_SNIPPETS]
            titles = ", ".join(f"\"{s.get('title')}\""
                               for s in recall[:2])
            job._step("recall", "done",
                      f"Found our earlier chat {titles} — "
                      "building on it.",
                      activity="searching")
        elif failed:
            job._step("recall", "done",
                      "I could not look back at your past chats "
                      "this time, so I am working from your notes.",
                      activity="searching")
        elif found is None and not job.deps.recall:
            job._step("recall", "done",
                      "I can only look back at your past chats when "
                      "you are signed in, so I am working from "
                      "your notes.",
                      activity="searching")
        elif found is None:
            job._step("recall", "done",
                      "I could not look back at your past chats "
                      "this time, so I am working from your notes.",
                      activity="searching")
        else:
            job._step("recall", "done",
                      "Nothing in your past chats matched this "
                      "topic yet.",
                      activity="searching")

    # -- select ---------------------------------------------------------------
    selections: dict[int, tuple[list[dict], int]] = {}
    cache: dict = {}
    if has_step("select"):
        job._step("select", "running",
                  "Looking through the question bank…")
        for i, spec in enumerate(specs):
            if KIND_REGISTRY[spec["kind"]].select:
                selections[i] = _select(job, spec, cache)
        picked_total = len({str(r["qid"]) for rows, _ in
                            selections.values() for r in rows})
        job._step("select", "done",
                  f"Picked {picked_total} real questions from the bank."
                  if picked_total else "Chapter found.")

    # -- prepare: parallel sub-tasks -------------------------------------------
    explanations: dict[str, str] = {}
    questions: dict[str, dict] = {}
    passages_by_spec: dict[int, list[dict]] = {}
    docs_by_spec: dict[int, dict] = {}
    episodes_by_spec: dict[int, list[dict]] = {}
    episodes_model_made: dict[int, bool] = {}
    if has_step("prepare"):
        job._step("prepare", "running",
                  "Working on the pieces side by side…")
        need_explain: list[str] = []
        for i, spec in enumerate(specs):
            if KIND_REGISTRY[spec["kind"]].explanations:
                for row in selections.get(i, ([], 0))[0]:
                    if str(row["qid"]) not in need_explain:
                        need_explain.append(str(row["qid"]))
        futures = []
        with ThreadPoolExecutor(max_workers=6) as pool:
            if need_explain:
                batch_size = -(-len(need_explain)
                               // MAX_EXPLANATION_BATCHES)
                batches = [need_explain[i:i + batch_size]
                           for i in range(0, len(need_explain), batch_size)]
                for n, batch in enumerate(batches[:MAX_EXPLANATION_BATCHES]):
                    futures.append(pool.submit(
                        _explain_batch, job, batch, f"explain-{n + 1}",
                        f"Explanations {n + 1} of {len(batches)}",
                        explanations, questions, recall))
            for i, spec in enumerate(specs):
                if KIND_REGISTRY[spec["kind"]].notes:
                    sub_id = f"notes-{i + 1}"
                    title = "Reading your notes"
                    job._subtask("prepare", sub_id, title, "running",
                                 "Finding the right pages…",
                                 activity="searching")

                    def read_notes(i=i, spec=spec, sub_id=sub_id):
                        found = _passages(job, spec)
                        passages_by_spec[i] = found
                        job._subtask(
                            "prepare", sub_id, title, "done",
                            f"Found {len(found)} useful pages."
                            if found else
                            "No matching notes pages found.",
                            activity="searching")

                    futures.append(pool.submit(read_notes))
            for future in futures:
                future.result()
            # Second wave, still parallel sub-tasks: writing the
            # explanation / outlining the series from the pages read.
            futures = []
            for i, spec in enumerate(specs):
                write_kind = KIND_REGISTRY[spec["kind"]].write
                if not write_kind:
                    continue
                sub_id = f"write-{i + 1}"
                title = ("Writing your explanation"
                         if write_kind == "doc"
                         else "Planning the lecture series")
                activity = "writing" if write_kind == "doc" else "drawing"
                job._subtask("prepare", sub_id, title, "running",
                             "Working from your notes pages…",
                             activity=activity)

                def write(i=i, spec=spec, sub_id=sub_id, title=title,
                          write_kind=write_kind, activity=activity):
                    passages = passages_by_spec.get(i, [])
                    if write_kind == "doc":
                        docs_by_spec[i] = _explanation_doc(
                            job, spec, passages, recall=recall)
                        message = "Explanation written."
                    else:
                        episodes, model_made = _series_episodes(
                            job, spec, passages,
                            selections.get(i, ([], 0))[0],
                            recall=recall)
                        episodes_by_spec[i] = episodes
                        episodes_model_made[i] = model_made
                        message = f"{len(episodes)} episodes planned."
                    job._subtask("prepare", sub_id, title, "done",
                                 message, activity=activity)

                futures.append(pool.submit(write))
            for future in futures:
                future.result()
        job._step("prepare", "done", "All the pieces are ready.")

    # -- check: QIS outline self-check ------------------------------------------
    if has_step("check"):
        job._step("check", "running",
                  "Checking every episode before it is ready…")
        unchecked = 0
        for i, spec in enumerate(specs):
            if not KIND_REGISTRY[spec["kind"]].check:
                continue
            episodes = episodes_by_spec.get(i) or []
            complaints = check_episodes(episodes)
            if complaints and episodes_model_made.get(i):
                # One regeneration with the complaints named, inside
                # the job's hard model budget.
                fixed, _ = _series_episodes(
                    job, spec, passages_by_spec.get(i, []),
                    selections.get(i, ([], 0))[0],
                    complaints=complaints, recall=recall)
                if fixed:
                    episodes = fixed
                    episodes_by_spec[i] = fixed
                    complaints = check_episodes(episodes)
            unchecked += sum(1 for ep in episodes if not ep.get("checked"))
        job._step("check", "done",
                  "Checked each episode: one clear question, a "
                  "teachable answer, figures named."
                  if not unchecked else
                  "Most episodes check out; a few need a closer look "
                  "when you play them.")

    # -- launch-set kinds: their named steps run before compose -------------------
    prebuilt: dict[int, dict] = {}
    prebuild_failures: dict[int, str] = {}
    for i, spec in enumerate(specs):
        kind_spec = KIND_REGISTRY[spec["kind"]]
        if kind_spec.prebuild is None:
            continue
        rows, pool = selections.get(i, ([], 0))
        chapter = spec.get("_chapter") or {}
        provisional: dict[str, Any] = {
            "id": f"{job.id}-{i + 1}", "kind": spec["kind"],
            "title": _artefact_title(spec, rows), "prompt": job.goal,
            "createdAt": int(time.time() * 1000), "poolCount": pool,
            "qids": []}
        if chapter.get("name"):
            provisional["chapterName"] = chapter["name"]
        if spec.get("subject"):
            provisional["subject"] = spec["subject"]
        ctx = _Ctx(job=job, spec=spec, index=i, rows=rows, pool=pool,
                   artefact=provisional, explanations=explanations,
                   questions=questions,
                   passages=passages_by_spec.get(i, []),
                   doc=docs_by_spec.get(i),
                   episodes=episodes_by_spec.get(i), recall=recall,
                   chapters=chapters, memory_files=memory_files)
        try:
            prebuilt[i] = kind_spec.prebuild(ctx) or {}
        except _ArtefactFailed as e:
            prebuild_failures[i] = str(e)
        except Exception:
            prebuild_failures[i] = (
                "I could not build that from your practice yet. "
                "Try naming a chapter, like \"rotation\".")

    # -- compose ------------------------------------------------------------------
    job._step("compose", "running", "Putting your creations together…")
    failures = []
    for i, spec in enumerate(specs):
        kind = spec["kind"]
        kind_spec = KIND_REGISTRY[kind]
        chapter = spec.get("_chapter") or {}
        rows, pool = selections.get(i, ([], 0))
        artefact: dict[str, Any] = {
            "id": f"{job.id}-{i + 1}",
            "kind": kind,
            "title": _artefact_title(spec, rows),
            "prompt": job.goal,
            "createdAt": int(time.time() * 1000),
            "poolCount": pool,
            "qids": [str(r["qid"]) for r in rows] if kind_spec.qids
                    else [],
        }
        if chapter.get("name"):
            artefact["chapterName"] = chapter["name"]
        if spec.get("subject"):
            artefact["subject"] = spec["subject"]
        if i in prebuild_failures:
            failures.append(prebuild_failures[i])
            continue
        if kind_spec.needs_rows and not rows:
            failures.append(
                "I could not find matching questions in the bank for "
                "that. Try naming a chapter, like \"rotation\" or "
                "\"thermodynamics\".")
            continue
        ctx = _Ctx(job=job, spec=spec, index=i, rows=rows, pool=pool,
                   artefact=artefact, explanations=explanations,
                   questions=questions,
                   passages=passages_by_spec.get(i, []),
                   doc=docs_by_spec.get(i),
                   episodes=episodes_by_spec.get(i), recall=recall,
                   chapters=chapters, memory_files=memory_files)
        try:
            if i in prebuilt:
                artefact.update(prebuilt[i])
            kind_spec.build(ctx)
        except _ArtefactFailed as e:
            failures.append(str(e))
            continue
        job._add_artefact(artefact)

    if not job.artefacts:
        job._step("compose", "failed", "Nothing could be made from that.")
        job._finish("failed",
                    error=failures[0] if failures else
                    "I could not make that. Try naming a chapter, like "
                    "\"rotation\" or \"thermodynamics\".")
        return
    job._step("compose", "done",
              f"{len(job.artefacts)} creation"
              f"{'s' if len(job.artefacts) != 1 else ''} ready.")

    # -- remember: per-student memory update --------------------------------------
    if has_step("remember"):
        job._step("remember", "running",
                  "Noting what you worked on…")
        try:
            updated = update_memory_files(memory_files, job.goal,
                                          job.artefacts,
                                          recall=recall or None)
            if len(updated["study.md"]) > _MEMORY_CONDENSE_AT:
                updated["study.md"] = _condense_study(
                    job, updated["study.md"])
            job.deps.memory_store.write_files(updated)
            job._step("remember", "done",
                      "Saved to your memory. You can see, edit or "
                      "delete it any time.")
        except Exception:
            job._step("remember", "failed",
                      "Your creations are ready, but the memory note "
                      "could not be saved this time.")
    job._step("save", "running", "Saving to your Studio…")
    job._step("save", "done", "Saved to your Studio.")
    job._finish("done")


def _condense_study(job: Job, doc: str) -> str:
    """One budgeted model call to condense a long study.md, only
    when it has actually grown long; the deterministic file stands
    when the call fails or the budget is spent. Condensing prunes:
    superseded facts go, no changing numbers are kept."""
    try:
        raw = job.call_model([{"role": "user", "content":
            "Condense this student study notebook page. Keep the "
            "exact section headings, keep every weakness and "
            "pattern, drop repetition and anything superseded, "
            "store no scores or counts that keep changing, stay "
            "under 3000 characters. Reply with ONLY the markdown "
            "page.\n\n" + doc[:8000]}])
        if "## Weaknesses" in raw and "## Patterns" in raw:
            return raw.strip()[:MEMORY_MAX_FILE_CHARS] + "\n"
    except Exception:
        pass
    return doc[:MEMORY_MAX_FILE_CHARS]
