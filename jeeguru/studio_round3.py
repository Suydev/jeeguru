"""Guru Studio: Board Replay of My Mistake (round-three kind).

The student asks: "Draw my wrong solution on the board next to the
right one." Guru picks the one saved wrong attempt that teaches the
most, reconstructs the single slip from the matching Concept Sheet
trap and the right answer (never claimed as the student's exact
working), and produces a one-episode QIS walk whose question text
asks the board to draw the student's labelled path first, stop at
the divergence with a gate, then draw the right path.

Honest rules carried over from the launch kinds:
- Attempts unavailable (local install, signed out, no cloud) =>
  honest empty state, no guessing which question went wrong.
- No wrong attempt in scope => honest empty state, repair set still
  offered from the real bank.
- The picked-option field is dropped by ``normalise_attempt``, so
  the "slip" is a reconstruction labelled as such, never presented
  as the student's exact working.
- Model is spent once (slip label + divergence sentence); if the
  model fails, deterministic fallback from trap text + correct
  answer takes over.
- QIS self-check runs on the single episode's payload shape and
  the ``checked`` flag is set only when the check ran.
- A ``memoryNote`` pointer (qid, slip label, date) is attached so a
  later memory step can write it into memory.md without storing the
  number or body of the mistake inline.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from . import studio_kinds as sk


# Tunables (kept small — board replay is one mistake, not a report).
_MAX_CANDIDATES = 50     # most recent wrong attempts to score
_REPAIR_COUNT = 5
_SLIP_MAX = 240          # characters, student-facing
_DIVERGENCE_MAX = 400


# --- scoring -----------------------------------------------------------------

_RECENT_WINDOW_DAYS = 30


def _days_ago(iso: str, now: datetime) -> float | None:
    if not iso:
        return None
    try:
        when = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return None
    try:
        return max(0.0, (now - when).total_seconds() / 86400.0)
    except TypeError:
        # Compare naive/aware safely.
        when = when.replace(tzinfo=None)
        return max(0.0, (now.replace(tzinfo=None) - when).total_seconds() / 86400.0)


def _candidate_score(attempt: dict, now: datetime) -> float:
    """Higher = more instructive. Deterministic. Prefers:
    - recent wrong attempts over ancient ones,
    - medium difficulty (teachable) over easy (careless) / hard (over head),
    - attempts with a topic label (we can match a trap),
    - spent-some-time wrongs over 2-second misreads,
    - scored/unique when the bank carries those flags.
    """
    if attempt.get("correct"):
        return -1.0
    days = _days_ago(attempt.get("checkedAt") or "", now)
    recency = 1.0 if days is None else max(0.0, 1.0 - min(days, _RECENT_WINDOW_DAYS) / _RECENT_WINDOW_DAYS)
    diff_bonus = 0.0
    diff = (attempt.get("difficulty") or "").lower()
    # difficulty is not in normalise_attempt, so this only ever kicks in
    # when upstream stubs/tests pass it through. Harmless either way.
    if diff == "medium":
        diff_bonus = 0.5
    elif diff == "hard":
        diff_bonus = 0.25
    time_ms = attempt.get("timeMs") or 0
    try:
        time_ms = int(time_ms)
    except (TypeError, ValueError):
        time_ms = 0
    # Reward 30s..5min, punish sub-5s misread, cap at 10min.
    if time_ms < 5_000:
        time_bonus = -0.2
    elif time_ms < 30_000:
        time_bonus = 0.0
    elif time_ms <= 300_000:
        time_bonus = 0.4
    elif time_ms <= 600_000:
        time_bonus = 0.2
    else:
        time_bonus = 0.0
    topic_bonus = 0.3 if (attempt.get("topic") or attempt.get("topicId")) else 0.0
    return recency * 1.0 + diff_bonus + time_bonus + topic_bonus


def _pick_anchor(attempts: list[dict], now: datetime) -> dict | None:
    wrong = [a for a in attempts if a and not a.get("correct") and a.get("qid")]
    if not wrong:
        return None
    wrong.sort(key=lambda a: (-_candidate_score(a, now),
                              a.get("checkedAt") or "",
                              str(a.get("qid"))))
    return wrong[0]


def _today(ctx) -> datetime:
    deps = ctx.job.deps
    if deps.today is not None:
        try:
            value = deps.today()
            if isinstance(value, datetime):
                return value
            # ``date`` from deps.today -> datetime at midnight.
            return datetime(value.year, value.month, value.day)
        except Exception:
            pass
    return datetime.utcnow()


# --- slip reconstruction -----------------------------------------------------
#
# The normalised attempt does NOT include ``picked`` or ``correct_answer``
# (studio_kinds.normalise_attempt strips them). That is a feature, not a bug:
# the student's option letter is private, and we never reconstruct their
# exact working anyway. What we reconstruct is the ONE slip the Concept
# Sheet trap shows up with on this question — labelled as a reconstruction,
# so no claim is ever made that this was the student's keystroke-for-
# keystroke path.

def _correct_text(question: dict | None) -> str:
    if not question:
        return ""
    for key in ("answer", "answer_text", "answerText"):
        value = question.get(key)
        if value:
            return str(value).strip()
    return ""


def _stem_text(question: dict | None) -> str:
    if not question:
        return ""
    for key in ("stemText", "stem_text", "stem"):
        value = question.get(key)
        if value:
            return str(value)
    return ""


def _solution_text(question: dict | None) -> str:
    if not question:
        return ""
    for key in ("solutionText", "solution_text", "solution"):
        value = question.get(key)
        if value:
            return str(value)
    return ""


def _fallback_slip(ctx, trap: dict | None,
                   anchor: dict, question: dict | None) -> tuple[str, str]:
    """Deterministic slip label + divergence sentence when the model is
    unavailable or returns nothing usable."""
    clean = ctx.clean
    topic = clean(anchor.get("topic") or anchor.get("chapter")
                  or (ctx.spec.get("_chapter") or {}).get("name"), 80)
    if trap and trap.get("text"):
        slip = clean(trap["text"], _SLIP_MAX)
    elif topic:
        slip = (f"Reaching the wrong result on a {topic} question. "
                "No single trap in the sheet matches this question "
                "closely enough to name the exact slip honestly.")
    else:
        slip = ("Reaching the wrong result on this question. "
                "No matching trap in the sheet to name the exact slip.")
    correct = _correct_text(question)
    if correct:
        divergence = (f"The paths split at the step that leads to the "
                      f"correct result ({clean(correct, 60)}). "
                      "Your path ends elsewhere; the right path uses "
                      "the cue above.")
    else:
        divergence = ("The paths split at the step the cue above picks "
                      "out. Your path ends on the wrong result; the "
                      "right path follows the cue.")
    return slip, clean(divergence, _DIVERGENCE_MAX)


_SLIP_PROMPT = """You are preparing a board replay for a JEE student \
who got a real past-year question wrong.

The question (plain words, trimmed):
{stem}

The correct answer: {answer}

A Concept Sheet trap that shows up with questions like this (may be \
empty — then do not invent one):
{trap}

Write plain student words. Do NOT claim this was the student's exact \
working — call it a reconstruction of the one slip the trap shows up \
with. Reply with ONLY JSON, no other words:
{{"slip": "under 220 characters — the one step that goes wrong, named \
in student words",
 "divergence": "one sentence — where the student's path and the right \
path split, naming the step"}}
No author names, no links, no tool or model names."""


def _model_slip(ctx, trap: dict | None, question: dict | None) -> tuple[str, str]:
    clean = ctx.clean
    parsed = sk._model_json(ctx, _SLIP_PROMPT.format(
        stem=clean(_stem_text(question), 1200) or "(stem unavailable)",
        answer=clean(_correct_text(question), 160) or "(answer unavailable)",
        trap=clean((trap or {}).get("text"), 400) or "(no matching trap)"))
    slip = clean(parsed.get("slip"), _SLIP_MAX)
    divergence = clean(parsed.get("divergence"), _DIVERGENCE_MAX)
    return slip, divergence


# --- the episode: one walk, two labelled paths -------------------------------
#
# We cannot change the walk player, so we shape the walk's `question` and
# `answer` so the generated whiteboard lesson draws the student's labelled
# wrong path first, stops at the divergence with a gate, then draws the
# right path. The walk route already supports gates + detours; this is
# just an instruction payload it treats as reference data.

_EPISODE_TITLE = "Draw my wrong path and the right path"


def _episode_question(ctx, anchor: dict, question: dict | None,
                      slip: str, divergence: str) -> str:
    clean = ctx.clean
    stem = clean(_stem_text(question), 1200)
    topic = clean(anchor.get("topic") or anchor.get("chapter"), 80)
    parts = [
        "Board replay of one student mistake.",
        f"Question (past-year, qid {anchor.get('qid')}"
        + (f", topic: {topic}" if topic else "")
        + "):",
        stem or "(stem unavailable — teach from the correct answer below)",
        "",
        "Teach this as TWO labelled paths on the board:",
        "1. Draw 'Your path' first — the reconstructed slip, following "
        "this cue: " + slip,
        "2. Stop at the divergence and ask a 'your turn' gate about "
        "this step: " + divergence,
        "3. On the correct pick, draw 'Right path' and reach the "
        "correct answer. On a wrong pick, use a short detour and "
        "rejoin the right path.",
        "Label both paths on the board. Do not present the wrong "
        "path as the student's exact working — it is a reconstruction.",
    ]
    return clean("\n".join(parts), 3000)


def _episode_answer(ctx, question: dict | None, slip: str,
                    divergence: str) -> str:
    clean = ctx.clean
    correct = clean(_correct_text(question), 200)
    solution = clean(_solution_text(question), 2000)
    parts = []
    if correct:
        parts.append(f"The correct answer is {correct}.")
    if solution:
        parts.append(solution)
    parts.append("Divergence to teach at: " + divergence)
    parts.append("Slip to label on the board as 'Your path': " + slip)
    return clean("\n".join(parts), 3500)


def _build_episode(ctx, anchor: dict, question: dict | None,
                   slip: str, divergence: str) -> dict:
    episode = {
        "id": f"ep-replay-{anchor.get('qid')}",
        "title": _EPISODE_TITLE,
        "question": _episode_question(ctx, anchor, question, slip, divergence),
        "answer": _episode_answer(ctx, question, slip, divergence),
        "qid": str(anchor.get("qid")),
    }
    # Self-check: validate the payload shape via the ctx hook. We only
    # mark ``checked`` when the hook actually ran and did not raise —
    # same honesty contract as the launch kinds' episodes.
    checked = False
    try:
        ctx.check_episodes([episode])
        checked = True
    except Exception:
        checked = False
    # ``check_episodes`` may set episode["checked"] itself; honour it.
    if "checked" not in episode and checked:
        episode["checked"] = True
    return episode


# --- scope helpers -----------------------------------------------------------

def _scope(ctx, attempts: list[dict] | None) -> list[dict]:
    if not attempts:
        return []
    chapter = ctx.spec.get("_chapter") or {}
    if not chapter and not ctx.spec.get("topic"):
        return list(attempts)
    return [a for a in attempts if sk._in_scope(ctx, a)]


def _where(ctx) -> str:
    return sk._where(ctx)


# --- the builder -------------------------------------------------------------

def build_board_replay(ctx) -> dict:
    """Pick the student's most instructive recent wrong attempt and
    build the one-episode board replay. Honest empty states for every
    way the evidence can be thin. Model <=1 call; deterministic
    fallback for everything."""
    job, clean = ctx.job, ctx.clean
    where = _where(ctx)

    # ---- 1. Read saved attempts ------------------------------------------
    job._step("replay-read", "running",
              "Reading your saved attempts…", activity="searching")
    attempts = sk.attempts_for(ctx)
    scoped = _scope(ctx, attempts)
    wrong_scoped = [a for a in scoped if not a.get("correct")]
    attempted_qids = {a["qid"] for a in (attempts or []) if a.get("qid")}

    base: dict[str, Any] = {
        "attemptCount": len(scoped) if attempts is not None else 0,
        "wrongCount": len(wrong_scoped),
        "qids": [],
        "poolCount": ctx.pool or len(ctx.rows),
    }

    # ---- 2. Honest empty states -----------------------------------------
    if attempts is None or not scoped or not wrong_scoped:
        if attempts is None:
            note = ("I cannot read your saved attempts here — that "
                    "needs you signed in. I will not guess which "
                    "question you got wrong. Sign in, practise in "
                    "drills, and this replay will draw the real slip "
                    "next to the right path.")
            source = "unavailable"
        elif not scoped:
            note = (f"You have no saved attempts on {where} yet, so "
                    "there is nothing honest to replay. Attempt a "
                    "few in drills — the replay will then draw the "
                    "real slip beside the right path.")
            source = "no-attempts"
        else:
            note = (f"You have no wrong attempts on {where} saved yet. "
                    "Nothing to replay honestly — here is a repair "
                    "set from the chapter instead.")
            source = "no-wrong"
        job._step("replay-read", "done",
                  "I cannot read saved attempts here — that needs "
                  "you signed in." if attempts is None
                  else f"Read {len(scoped)} attempts on {where}; "
                       f"{len(wrong_scoped)} wrong.",
                  activity="searching")
        for step_id, msg in (
                ("replay-reconstruct",
                 "Nothing to reconstruct — waiting for a real wrong attempt."),
                ("replay-episode",
                 "No board replay built — would need a real wrong attempt."),
                ("replay-check",
                 "Nothing to check — no episode built."),
                ("replay-remember",
                 "Nothing to remember yet.")):
            job._step(step_id, "done", msg, activity="thinking")
        repair = sk._repair_rows(ctx, attempted_qids, sk._words(where),
                                 count=_REPAIR_COUNT)
        return {
            **base,
            "qids": [str(r["qid"]) for r in repair],
            "reasons": {str(r["qid"]): ctx.reason_for(r) for r in repair},
            "slip": {"label": "", "verdict":
                     "No wrong attempt to replay yet.",
                     "source": source},
            "honestNote": note,
            "episodes": [],
        }

    # ---- 3. Pick the most instructive wrong attempt ----------------------
    job._step("replay-read", "done",
              f"Read {len(scoped)} attempts on {where}; "
              f"{len(wrong_scoped)} wrong.",
              activity="searching")
    now = _today(ctx)
    anchor = _pick_anchor(wrong_scoped, now)
    if anchor is None:  # defensive; _pick_anchor returns None only on empty
        return {**base, "slip": {"label": "", "verdict":
                "No wrong attempt to replay yet.", "source": "no-wrong"},
                "honestNote": "No wrong attempt to replay yet.",
                "episodes": []}

    # ---- 4. Reconstruct the slip -----------------------------------------
    job._step("replay-reconstruct", "running",
              "Reconstructing the one slip from the matching trap "
              "and the right answer…", activity="thinking")
    chapter = ctx.spec.get("_chapter") or {}
    traps = sk.traps_for(ctx, chapter.get("name") or anchor.get("chapter") or "",
                         chapter.get("subject") or anchor.get("subject") or "")
    question = sk._question(ctx, str(anchor["qid"]))
    haystack = (sk._words(anchor.get("topic"))
                | sk._slug_words(anchor.get("topicId"))
                | sk._words(anchor.get("chapter"))
                | sk._words((question or {}).get("topic"))
                | sk._words(_stem_text(question))
                | sk._words(_solution_text(question)))
    trap = sk._match_trap(traps, haystack, set())
    slip_source = "matched-trap" if trap else "reconstruction"

    slip, divergence = _model_slip(ctx, trap, question)
    if not slip or not divergence:
        fb_slip, fb_div = _fallback_slip(ctx, trap, anchor, question)
        slip = slip or fb_slip
        divergence = divergence or fb_div
    job._step("replay-reconstruct", "done",
              "Slip reconstructed from the trap and the right answer.",
              activity="thinking")

    # ---- 5. Build the single episode (two labelled paths) ---------------
    job._step("replay-episode", "running",
              "Preparing the board replay — your path then the right path…",
              activity="drawing")
    episode = _build_episode(ctx, anchor, question, slip, divergence)
    job._step("replay-episode", "done",
              "Board replay ready to play.", activity="drawing")

    # ---- 6. Self-check already ran inside _build_episode ----------------
    if episode.get("checked"):
        job._step("replay-check", "done",
                  "Episode payload checked.", activity="checking")
    else:
        job._step("replay-check", "done",
                  "Could not run the payload check this time — "
                  "the board will show the honest status when it plays.",
                  activity="checking")

    # ---- 7. Memory pointer (qid, slip label, date) -----------------------
    date_iso = (anchor.get("checkedAt") or "").split("T", 1)[0] \
        or now.date().isoformat()
    memory_note = {
        "qid": str(anchor["qid"]),
        "slip": clean(slip, 160),
        "date": date_iso,
        "chapter": clean(anchor.get("chapter") or chapter.get("name"), 80),
    }
    job._step("replay-remember", "done",
              "Pointer saved for your memory file (qid, slip, date).",
              activity="thinking")

    # ---- 8. Anchor card + repair set ------------------------------------
    rows_by_qid = {str(r["qid"]): r for r in ctx.rows}
    anchor_row = rows_by_qid.get(str(anchor["qid"]))
    if not anchor_row and question:
        anchor_row = {
            "qid": anchor["qid"], "exam": question.get("exam"),
            "year": question.get("year"),
            "session": question.get("session"),
            "shift": question.get("shift"),
            "difficulty": question.get("difficulty"),
            "topic": question.get("topic"),
            "chapter": question.get("chapter"),
        }
    anchor_card = sk.card(ctx, anchor_row) if anchor_row else {
        "qid": str(anchor["qid"]),
        "label": "Past-year question (details unavailable here)",
        "topic": clean(anchor.get("topic"), 80),
        "chapter": clean(anchor.get("chapter"), 80),
        "year": anchor.get("year") or None,
        "exam": clean(anchor.get("exam"), 40) or None,
        "session": None, "shift": None, "difficulty": None,
    }
    repair = sk._repair_rows(ctx, attempted_qids | {str(anchor["qid"])},
                             sk._words(anchor_card.get("topic") or where)
                             | sk._words(where),
                             count=_REPAIR_COUNT)

    verdict = (f"The one step that went wrong on "
               f"{anchor_card.get('topic') or anchor_card.get('chapter') or where}. "
               "Play the replay to see your path next to the right path.")
    honest = ("The wrong path on the board is a reconstruction from "
              "the trap that shows up with this question and the "
              "right answer — not your exact working. Your option "
              "letter is not saved.")

    return {
        **base,
        "anchor": anchor_card,
        "slip": {"label": slip, "verdict": verdict, "source": slip_source},
        "divergence": divergence,
        "episodes": [episode],
        "qids": [str(r["qid"]) for r in repair],
        "reasons": {str(r["qid"]): ctx.reason_for(r) for r in repair},
        "memoryNote": memory_note,
        "honestNote": honest,
    }


# --- Week-Ago Me (Fable round 3) -------------------------------------------
import json as _json_wa
from datetime import timezone as _tz_wa

BELIEF_MARKERS = (
    "i think",
    "i thought",
    "i feel",
    "i assumed",
    "i always",
    "i never",
    "so ",
    "so,",
    "so this",
    "does that mean",
    "that means",
    "this means",
    "can i say",
    "basically",
    "right?",
    "isn't it",
    "is it true",
    "always",
    "never",
    "must be",
    "will be",
    "won't",
    "cannot",
    "can't",
)

ASSISTANT_PREFIXES = (
    "assistant:",
    "teacher:",
    "jee guru:",
    "guru:",
    "ai:",
)

STUDENT_PREFIXES = (
    "student:",
    "user:",
    "me:",
    "you:",
)


def build_week_ago(ctx: Any) -> Dict[str, Any]:
    """
    Build the Week-Ago Me artefact.

    Expected context fields, all optional except ctx.job.goal:
    - ctx.job.goal
    - ctx.job.deps.account_id
    - ctx.spec.topic / ctx.spec.chapter / ctx.spec.count
    - ctx.recall: list[{title,date,text,chatId,seq}]
    - ctx.memory_text
    - ctx.attempts or ctx.attempt_rows, otherwise attempts_for(ctx) is tried

    Returns fields merged into ctx.artefact by the Studio agent.
    """
    goal = _get_nested(ctx, ("job", "goal"), "") or ""
    terms = _goal_terms(ctx)
    title_area = _title_area(ctx, terms)

    recall, recall_unavailable = _get_recall(ctx, terms)
    recall_count = len(recall)

    if recall_unavailable:
        return _empty_result(
            title=f"Week-Ago Me — {title_area}",
            recall_count=0,
            belief_count=0,
            evidence_count=0,
            honest_note=(
                "I could not search past chats right now. Try again after chat "
                "history is available on this account."
            ),
            starter_action="Ask one doubt on this topic today, then return after a few PYQs.",
        )

    if not recall:
        return _empty_result(
            title=f"Week-Ago Me — {title_area}",
            recall_count=0,
            belief_count=0,
            evidence_count=0,
            honest_note=(
                f"I could not find past chats for {title_area}. "
                "There is nothing old to compare yet."
            ),
            starter_action=(
                f"Ask one real doubt on {title_area}, then attempt a few linked PYQs."
            ),
        )

    belief_candidates = _extract_beliefs(recall, terms)
    if not belief_candidates:
        return _empty_result(
            title=f"Week-Ago Me — {title_area}",
            recall_count=recall_count,
            belief_count=0,
            evidence_count=0,
            honest_note=(
                f"I found chats on {title_area}, but no clear belief statement like "
                "“always”, “never”, “so this means…” or “right?”"
            ),
            starter_action=(
                f"Ask a belief-shaped doubt, for example: "
                f"“Is this always true in {title_area}?”"
            ),
        )

    attempts, attempts_unavailable = _get_attempts(ctx)
    if attempts_unavailable:
        return _empty_result(
            title=f"Week-Ago Me — {title_area}",
            recall_count=recall_count,
            belief_count=len(belief_candidates),
            evidence_count=0,
            honest_note=(
                "I found old belief statements, but your later attempt history is "
                "not available right now, so I cannot prove what happened after them."
            ),
            starter_action="Open this again after attempt history is available.",
            sample_belief=belief_candidates[0],
        )

    attempts = attempts or []
    if not attempts:
        return _empty_result(
            title=f"Week-Ago Me — {title_area}",
            recall_count=recall_count,
            belief_count=len(belief_candidates),
            evidence_count=0,
            honest_note=(
                "I found old belief statements, but no later PYQ attempts on this "
                "account yet."
            ),
            starter_action=f"Attempt 3 real PYQs on {title_area}, then reopen this.",
            sample_belief=belief_candidates[0],
        )

    cards = _join_beliefs_to_attempts(belief_candidates, attempts, terms)
    if not cards:
        return _empty_result(
            title=f"Week-Ago Me — {title_area}",
            recall_count=recall_count,
            belief_count=len(belief_candidates),
            evidence_count=0,
            honest_note=(
                "I found old belief statements, but no later PYQ attempt on the "
                "same chapter or topic yet."
            ),
            starter_action=f"Attempt 3 real PYQs on {title_area}, then reopen this.",
            sample_belief=belief_candidates[0],
        )

    # Highest-value cards first: wrong-later, mixed-later, then right-later.
    cards.sort(key=_card_sort_key)
    cards = cards[:3]

    model_cards = _model_word_cards(ctx, cards, title_area)
    capsules = _finalise_capsules(cards, model_cards)

    qids: List[str] = []
    reasons: Dict[str, str] = {}
    for capsule in capsules:
        for ev in capsule.get("evidence", []):
            qid = str(ev.get("qid") or "").strip()
            if not qid:
                continue
            if qid not in qids:
                qids.append(qid)
            area = capsule.get("area") or title_area
            reasons[qid] = f"Later evidence for an older chat belief on {area}"

    memory_note = _memory_note(capsules)

    verdict = _verdict(capsules, title_area)
    habit = _habit(capsules)

    return {
        "title": f"Week-Ago Me — {title_area}",
        "poolCount": recall_count,
        "qids": qids,
        "reasons": reasons,
        "capsules": capsules,
        "recallCount": recall_count,
        "beliefCount": len(belief_candidates),
        "evidenceCount": len(qids),
        "honestNote": (
            f"I found {len(capsules)} old belief card"
            f"{'' if len(capsules) == 1 else 's'} with later PYQ evidence."
        ),
        "starterAction": "Practise the evidence qids, then reopen this card.",
        "memoryNote": memory_note,
        "verdict": verdict,
        "habit": habit,
    }


def _empty_result(
    *,
    title: str,
    recall_count: int,
    belief_count: int,
    evidence_count: int,
    honest_note: str,
    starter_action: str,
    sample_belief: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    capsules: List[Dict[str, Any]] = []
    if sample_belief:
        capsules.append(
            {
                "id": sample_belief.get("id") or "sample-belief",
                "area": sample_belief.get("area"),
                "quoteText": sample_belief.get("quoteText") or "",
                "quoteKind": sample_belief.get("quoteKind") or "verbatim",
                "date": sample_belief.get("date"),
                "chatId": sample_belief.get("chatId"),
                "chatTitle": sample_belief.get("chatTitle"),
                "seq": sample_belief.get("seq"),
                "correction": "No later PYQ evidence found yet.",
                "signal": "no-later",
                "evidence": [],
            }
        )

    return {
        "title": title,
        "poolCount": recall_count,
        "qids": [],
        "reasons": {},
        "capsules": capsules,
        "recallCount": recall_count,
        "beliefCount": belief_count,
        "evidenceCount": evidence_count,
        "honestNote": honest_note,
        "starterAction": starter_action,
        "memoryNote": "",
        "verdict": honest_note,
        "habit": "",
    }


def _goal_terms(ctx: Any) -> List[str]:
    raw: List[str] = []

    for path in (
        ("spec", "topic"),
        ("spec", "chapter"),
        ("artefact", "chapterName"),
        ("artefact", "subject"),
    ):
        value = _get_nested(ctx, path, "")
        if value:
            raw.append(str(value))

    goal = _get_nested(ctx, ("job", "goal"), "") or ""
    raw.extend(_extract_goal_phrases(str(goal)))

    cleaned: List[str] = []
    seen = set()
    for item in raw:
        for part in re.split(r"[,/|]+", item):
            term = _clean_term(part)
            if len(term) < 3:
                continue
            if term in seen:
                continue
            seen.add(term)
            cleaned.append(term)

    return cleaned[:8]


def _extract_goal_phrases(goal: str) -> List[str]:
    g = goal.lower()
    # Prefer explicit "on X", "about X", "for X".
    matches = re.findall(
        r"\b(?:on|about|for|in)\s+([a-z][a-z0-9\s-]{2,40})(?:[?.!,]|$)",
        g,
        flags=re.I,
    )
    if matches:
        return matches

    # Fallback: remove Studio command words and keep useful nouns.
    stop = {
        "what",
        "did",
        "i",
        "believe",
        "wrong",
        "week",
        "ago",
        "me",
        "show",
        "that",
        "was",
        "were",
        "month",
        "past",
        "chat",
        "chats",
        "the",
        "a",
        "an",
    }
    words = [
        w
        for w in re.findall(r"[a-z][a-z0-9-]+", g)
        if len(w) > 2 and w not in stop
    ]
    if words:
        return [" ".join(words[:4])]
    return []


def _title_area(ctx: Any, terms: Sequence[str]) -> str:
    chapter = _get_nested(ctx, ("spec", "chapter"), "") or _get_nested(
        ctx, ("artefact", "chapterName"), ""
    )
    topic = _get_nested(ctx, ("spec", "topic"), "")
    if topic:
        return _titlecase(str(topic))
    if chapter:
        return _titlecase(str(chapter))
    if terms:
        return _titlecase(terms[0])
    return "this topic"


def _get_recall(ctx: Any, terms: Sequence[str]) -> Tuple[List[Dict[str, Any]], bool]:
    existing = getattr(ctx, "recall", None)
    if isinstance(existing, list):
        return [_normalise_recall_item(x) for x in existing if isinstance(x, dict)], False

    account_id = _get_nested(ctx, ("job", "deps", "account_id"), None)
    if not account_id:
        return [], True

    try:
        # Lazy import avoids a top-level cycle: studio_agent imports this builder
        # when registering the kind, but this call runs later during job execution.
        from .studio_agent import search_past_chats  # type: ignore

        found = search_past_chats(account_id, list(terms))
        if found is None:
            return [], True
        return [_normalise_recall_item(x) for x in found if isinstance(x, dict)], False
    except Exception:
        return [], True


def _normalise_recall_item(item: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "title": str(item.get("title") or "Past chat"),
        "date": str(item.get("date") or ""),
        "text": str(item.get("text") or ""),
        "chatId": str(item.get("chatId") or item.get("chat_id") or ""),
        "seq": item.get("seq"),
    }


def _extract_beliefs(
    recall: Sequence[Dict[str, Any]], terms: Sequence[str]
) -> List[Dict[str, Any]]:
    candidates: List[Dict[str, Any]] = []
    seen_quotes = set()

    for idx, item in enumerate(recall):
        lines = _candidate_lines(item.get("text") or "")
        for line_no, line in enumerate(lines):
            clean = _strip_speaker(line)
            if not clean:
                continue
            if clean.lower() in seen_quotes:
                continue
            if not _looks_like_student_belief(clean):
                continue

            score = _belief_score(clean, terms)
            if score <= 0:
                continue

            seen_quotes.add(clean.lower())
            area = _best_area(clean, terms)
            candidates.append(
                {
                    "id": f"belief-{idx}-{line_no}",
                    "area": _titlecase(area) if area else None,
                    "quoteText": clean,
                    "quoteKind": "verbatim",
                    "date": item.get("date") or "",
                    "chatId": item.get("chatId") or "",
                    "chatTitle": item.get("title") or "Past chat",
                    "seq": item.get("seq"),
                    "score": score,
                }
            )

    candidates.sort(key=lambda x: (-int(x.get("score") or 0), str(x.get("date") or "")))
    return candidates[:12]


def _candidate_lines(text: str) -> List[str]:
    text = _clean_text(text)
    if not text:
        return []

    raw_lines = [x.strip() for x in text.splitlines() if x.strip()]
    lines: List[str] = []

    for raw in raw_lines:
        if len(raw) <= 260:
            lines.append(raw)
            continue
        # Long transcript paragraph: split into sentence-like chunks.
        parts = re.split(r"(?<=[?.!])\s+", raw)
        lines.extend([p.strip() for p in parts if p.strip()])

    # If the snippet came as a single paragraph without punctuation line breaks.
    if len(lines) <= 1 and len(text) > 260:
        parts = re.split(r"(?<=[?.!])\s+", text)
        lines = [p.strip() for p in parts if p.strip()]

    return [x for x in lines if 12 <= len(x) <= 260]


def _looks_like_student_belief(line: str) -> bool:
    low = line.lower().strip()
    if low.startswith(ASSISTANT_PREFIXES):
        return False

    # If explicit speaker label exists and it is not student/user, skip.
    if ":" in low[:18] and not low.startswith(STUDENT_PREFIXES):
        return False

    # Remove student prefix before marker checks.
    low2 = _strip_speaker(low)

    if any(marker in low2 for marker in BELIEF_MARKERS):
        return True

    # A question framed as an assertion often captures the student's mental model.
    if low2.endswith("?") and any(
        word in low2
        for word in ("friction", "torque", "equilibrium", "constant", "always", "same")
    ):
        return True

    return False


def _belief_score(line: str, terms: Sequence[str]) -> int:
    low = line.lower()
    score = 1

    if "always" in low or "never" in low:
        score += 4
    if "right?" in low or "isn't" in low or "is it true" in low:
        score += 3
    if "so " in low or "that means" in low or "does that mean" in low:
        score += 2
    if "i think" in low or "i thought" in low or "i assumed" in low:
        score += 2

    for term in terms:
        if term and term.lower() in low:
            score += 4

    return score


def _get_attempts(ctx: Any) -> Tuple[List[Dict[str, Any]], bool]:
    direct = getattr(ctx, "attempts", None)
    if isinstance(direct, list):
        return [_normalise_attempt_wa(x) for x in direct if isinstance(x, dict)], False

    direct = getattr(ctx, "attempt_rows", None)
    if isinstance(direct, list):
        return [_normalise_attempt_wa(x) for x in direct if isinstance(x, dict)], False

    try:
        from .studio_kinds import attempts_for  # type: ignore

        rows = attempts_for(ctx)
        if rows is None:
            return [], True
        return [_normalise_attempt_wa(x) for x in rows if isinstance(x, dict)], False
    except Exception:
        return [], True


def _normalise_attempt_wa(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "qid": str(row.get("qid") or ""),
        "correct": row.get("correct"),
        "partial": row.get("partial"),
        "timeMs": row.get("timeMs"),
        "checkedAt": row.get("checkedAt") or row.get("checked_at") or "",
        "exam": row.get("exam"),
        "year": row.get("year"),
        "subject": row.get("subject"),
        "chapterId": row.get("chapterId"),
        "chapter": row.get("chapter"),
        "topicId": row.get("topicId"),
        "topic": row.get("topic"),
    }


def _join_beliefs_to_attempts(
    beliefs: Sequence[Dict[str, Any]],
    attempts: Sequence[Dict[str, Any]],
    terms: Sequence[str],
) -> List[Dict[str, Any]]:
    cards: List[Dict[str, Any]] = []

    for belief in beliefs:
        date = _parse_dt(belief.get("date"))
        area_terms = _area_terms_for_belief(belief, terms)

        evidence: List[Dict[str, Any]] = []
        for attempt in attempts:
            qid = str(attempt.get("qid") or "").strip()
            if not qid:
                continue

            if not _same_area(attempt, area_terms):
                continue

            checked_at = _parse_dt(attempt.get("checkedAt"))
            if date and checked_at and checked_at <= date:
                continue

            # If chat has a parseable date but attempt does not, do not claim "later".
            if date and not checked_at:
                continue

            evidence.append(attempt)

        if not evidence:
            continue

        evidence.sort(key=_attempt_sort_key)
        evidence = evidence[:3]

        wrong = sum(1 for x in evidence if x.get("correct") is False)
        right = sum(1 for x in evidence if x.get("correct") is True)
        signal = "mixed-later"
        if wrong and not right:
            signal = "wrong-later"
        elif right and not wrong:
            signal = "right-later"

        cards.append(
            {
                "belief": belief,
                "evidence": evidence,
                "wrong": wrong,
                "right": right,
                "signal": signal,
            }
        )

    return cards


def _area_terms_for_belief(
    belief: Dict[str, Any], fallback_terms: Sequence[str]
) -> List[str]:
    terms: List[str] = []
    area = belief.get("area")
    if area:
        terms.extend(_split_terms(str(area)))
    terms.extend(fallback_terms)
    cleaned: List[str] = []
    seen = set()
    for term in terms:
        t = _clean_term(term)
        if len(t) < 3 or t in seen:
            continue
        seen.add(t)
        cleaned.append(t)
    return cleaned


def _same_area(attempt: Dict[str, Any], terms: Sequence[str]) -> bool:
    if not terms:
        return True

    text = " ".join(
        str(attempt.get(key) or "")
        for key in ("subject", "chapter", "topic", "chapterId", "topicId")
    ).lower()

    if not text.strip():
        return False

    for term in terms:
        t = term.lower().strip()
        if not t:
            continue
        if t in text:
            return True
        # Handle "rotation" vs "rotational".
        if t.endswith("ion") and (t + "al") in text:
            return True
        if t.endswith("al") and t[:-2] in text:
            return True

    return False


def _model_word_cards(
    ctx: Any, cards: Sequence[Dict[str, Any]], title_area: str
) -> Dict[str, Dict[str, str]]:
    if getattr(ctx, "disable_model", False):
        return {}

    compact_cards = []
    for card in cards:
        belief = card["belief"]
        compact_cards.append(
            {
                "id": belief["id"],
                "quote": belief.get("quoteText"),
                "area": belief.get("area") or title_area,
                "signal": card.get("signal"),
                "evidence": [
                    {
                        "qid": ev.get("qid"),
                        "correct": ev.get("correct"),
                        "exam": ev.get("exam"),
                        "year": ev.get("year"),
                        "chapter": ev.get("chapter"),
                        "topic": ev.get("topic"),
                    }
                    for ev in card.get("evidence", [])
                ],
            }
        )

    prompt = (
        "Write short grounded labels for Week-Ago Me cards. "
        "Do not invent facts, qids, dates, or quotes. "
        "Use only the JSON below. Return JSON only: "
        '{"cards":[{"id":"...","correction":"one plain sentence","title":"2-5 words"}]}\n\n'
        + json.dumps({"topic": title_area, "cards": compact_cards}, ensure_ascii=False)
    )

    try:
        from .studio_kinds import _model_json  # type: ignore

        result = _model_json(ctx, prompt)
    except Exception:
        result = None

    if not isinstance(result, dict):
        return {}

    out: Dict[str, Dict[str, str]] = {}
    for item in result.get("cards") or []:
        if not isinstance(item, dict):
            continue
        cid = str(item.get("id") or "")
        if not cid:
            continue
        correction = _safe_sentence(str(item.get("correction") or ""))
        title = _safe_sentence(str(item.get("title") or ""))
        if correction or title:
            out[cid] = {"correction": correction, "title": title}
    return out


def _finalise_capsules(
    cards: Sequence[Dict[str, Any]], model_cards: Dict[str, Dict[str, str]]
) -> List[Dict[str, Any]]:
    capsules: List[Dict[str, Any]] = []

    for idx, card in enumerate(cards):
        belief = card["belief"]
        cid = str(belief.get("id") or f"belief-{idx}")
        model = model_cards.get(cid) or {}
        correction = model.get("correction") or _fallback_correction(card)
        area = belief.get("area") or _area_from_evidence(card.get("evidence") or [])

        capsules.append(
            {
                "id": cid,
                "area": area,
                "title": model.get("title") or _fallback_title(card),
                "quoteText": belief.get("quoteText") or "",
                "quoteKind": belief.get("quoteKind") or "verbatim",
                "date": belief.get("date") or "",
                "chatId": belief.get("chatId") or "",
                "chatTitle": belief.get("chatTitle") or "Past chat",
                "seq": belief.get("seq"),
                "correction": correction,
                "signal": card.get("signal") or "mixed-later",
                "evidence": [
                    _evidence_payload(ev) for ev in (card.get("evidence") or [])
                ],
            }
        )

    return capsules


def _fallback_correction(card: Dict[str, Any]) -> str:
    signal = card.get("signal")
    if signal == "wrong-later":
        return (
            "Your later work did not support this belief yet. Re-open the linked "
            "question and check the idea again."
        )
    if signal == "right-later":
        return (
            "Your later attempts suggest this belief was repaired. Keep the linked "
            "questions as proof."
        )
    return (
        "Your later attempts were mixed, so this belief is not settled yet. Practise "
        "the linked evidence questions."
    )


def _fallback_title(card: Dict[str, Any]) -> str:
    signal = card.get("signal")
    if signal == "wrong-later":
        return "Belief still leaking"
    if signal == "right-later":
        return "Belief repaired"
    return "Belief not settled"


def _evidence_payload(ev: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "qid": ev.get("qid"),
        "correct": ev.get("correct"),
        "partial": ev.get("partial"),
        "timeMs": ev.get("timeMs"),
        "checkedAt": ev.get("checkedAt"),
        "exam": ev.get("exam"),
        "year": ev.get("year"),
        "subject": ev.get("subject"),
        "chapter": ev.get("chapter"),
        "topic": ev.get("topic"),
    }


def _memory_note(capsules: Sequence[Dict[str, Any]]) -> str:
    if not capsules:
        return ""

    today = datetime.now(timezone.utc).date().isoformat()
    lines = ["## beliefs-corrected", ""]
    for capsule in capsules:
        chat_id = capsule.get("chatId") or "unknown-chat"
        seq = capsule.get("seq")
        source = f"chat:{chat_id}"
        if seq is not None:
            source += f"#seq:{seq}"

        qids = [
            str(ev.get("qid"))
            for ev in capsule.get("evidence", [])
            if ev.get("qid")
        ]
        area = capsule.get("area") or "unknown area"

        lines.append(f"- last-updated: {today}")
        lines.append(f"  source: {source}")
        lines.append(f"  area: {area}")
        lines.append("  evidence-qids:")
        if qids:
            for qid in qids:
                lines.append(f"    - {qid}")
        else:
            lines.append("    - none-yet")
        lines.append(f"  status: {capsule.get('signal') or 'needs-review'}")
        lines.append("")

    return "\n".join(lines).rstrip()


def _verdict(capsules: Sequence[Dict[str, Any]], title_area: str) -> str:
    wrong = sum(1 for c in capsules if c.get("signal") == "wrong-later")
    mixed = sum(1 for c in capsules if c.get("signal") == "mixed-later")
    right = sum(1 for c in capsules if c.get("signal") == "right-later")

    if wrong:
        return (
            f"I found {wrong} old belief on {title_area} that later PYQs still "
            "challenged."
        )
    if mixed:
        return (
            f"I found {mixed} old belief on {title_area} that is still not settled."
        )
    if right:
        return (
            f"I found {right} old belief on {title_area} that later PYQs suggest "
            "you repaired."
        )
    return f"I found no later evidence for old beliefs on {title_area}."


def _habit(capsules: Sequence[Dict[str, Any]]) -> str:
    areas: Dict[str, int] = {}
    for capsule in capsules:
        area = str(capsule.get("area") or "").strip()
        if not area:
            continue
        areas[area] = areas.get(area, 0) + 1
    if not areas:
        return ""
    area, count = sorted(areas.items(), key=lambda x: (-x[1], x[0]))[0]
    if count <= 1:
        return f"Watch old assumptions on {area}."
    return f"Repeated old assumptions are clustering around {area}."


def _card_sort_key(card: Dict[str, Any]) -> Tuple[int, int, str]:
    signal_rank = {"wrong-later": 0, "mixed-later": 1, "right-later": 2}
    signal = str(card.get("signal") or "mixed-later")
    wrong = int(card.get("wrong") or 0)
    date = str((card.get("belief") or {}).get("date") or "")
    return (signal_rank.get(signal, 9), -wrong, date)


def _attempt_sort_key(attempt: Dict[str, Any]) -> Tuple[int, str]:
    correct = attempt.get("correct")
    # Wrong first, then partial, then right.
    if correct is False:
        rank = 0
    elif attempt.get("partial"):
        rank = 1
    elif correct is True:
        rank = 2
    else:
        rank = 3
    return (rank, str(attempt.get("checkedAt") or ""))


def _area_from_evidence(evidence: Sequence[Dict[str, Any]]) -> Optional[str]:
    for ev in evidence:
        topic = ev.get("topic")
        if topic:
            return _titlecase(str(topic))
        chapter = ev.get("chapter")
        if chapter:
            return _titlecase(str(chapter))
    return None


def _best_area(line: str, terms: Sequence[str]) -> Optional[str]:
    low = line.lower()
    for term in terms:
        t = term.lower().strip()
        if t and t in low:
            return term
    return terms[0] if terms else None


def _strip_speaker(line: str) -> str:
    s = line.strip()
    s = re.sub(r"^(student|user|me|you)\s*:\s*", "", s, flags=re.I).strip()
    return s.strip(" \t-“”\"")


def _clean_text(text: str) -> str:
    # Author/YouTube stripping is also handled globally. This keeps the builder safe
    # if a snippet arrives before global cleaning.
    text = re.sub(r"https?://(?:www\.)?youtube\.com/\S+", "", text, flags=re.I)
    text = re.sub(r"youtube\.com/\S+", "", text, flags=re.I)
    return text.replace("\u200b", "").strip()


def _safe_sentence(text: str) -> str:
    text = _clean_text(text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > 220:
        text = text[:217].rstrip() + "..."
    return text


def _parse_dt(value: Any) -> Optional[datetime]:
    if not value:
        return None
    s = str(value).strip()
    if not s:
        return None

    try:
        # Handles 2026-12-10T17:21:00Z and date-only strings.
        iso = s.replace("Z", "+00:00")
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        pass

    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        try:
            return datetime(
                int(m.group(1)),
                int(m.group(2)),
                int(m.group(3)),
                tzinfo=timezone.utc,
            )
        except Exception:
            return None

    return None


def _clean_term(term: str) -> str:
    term = term.lower()
    term = re.sub(r"[^a-z0-9\s-]+", " ", term)
    term = re.sub(r"\s+", " ", term).strip()
    return term


def _split_terms(value: str) -> List[str]:
    return [_clean_term(x) for x in re.split(r"[,/|]+", value) if _clean_term(x)]


def _titlecase(value: str) -> str:
    v = re.sub(r"\s+", " ", str(value).strip())
    if not v:
        return v
    small = {"and", "or", "of", "the", "in", "on", "to", "for"}
    words = []
    for i, word in enumerate(v.split(" ")):
        lw = word.lower()
        if i and lw in small:
            words.append(lw)
        else:
            words.append(word[:1].upper() + word[1:])
    return " ".join(words)


def _get_nested(obj: Any, path: Sequence[str], default: Any = None) -> Any:
    cur = obj
    for key in path:
        if isinstance(cur, dict):
            cur = cur.get(key, default)
        else:
            cur = getattr(cur, key, default)
        if cur is default:
            return default
    return cur
