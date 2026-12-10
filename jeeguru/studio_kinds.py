"""The four launch-set Studio kinds (brainstorm 2026-12-10 21:48 IST):
Autopsy Board, Trap Passport, Twin Ladder, Echo Trail.

Everything here is deterministic first: real saved attempts, real
Concept Sheet traps, real bank questions. The model is spent only on
words (a verdict, captions, disguise names) inside the job's existing
hard budget, and every model step has a plain deterministic fallback,
so a dead lane still produces an honest artefact. Counts are the real
counts; when there is not enough real evidence the artefact says so
plainly and offers a repair/starter set instead of inventing a story.

Trap source: the Concept Sheets' ``remember`` lines (the trap table)
in ``concept_notes.json``, plus topic-level sheets in
``concept_topics.json`` when that file is present, joined to bank
chapters through ``concept_links.json`` (``bankChapter``). A trap is
only ever matched to an attempt when their words genuinely overlap —
wording everywhere is "shows up with", never "caused by", because a
question can carry several traps and the student may have tripped
only one.

Attempts source: the account's ``pyq_attempts`` rows (attempts.py
record shape), read with the account id bound in the query and
checked again in Python, exactly like past-chat recall. Signed out /
local install / no cloud: attempts are unavailable (None) and the
artefacts say so instead of pretending to remember.
"""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

MIN_WRONG_FOR_AUTOPSY = 3
MAX_CLUSTERS = 4
MAX_STAMPS = 12
REPAIR_COUNT = 5
LADDER_RUNGS = 6
ECHO_MAX = 10

_STOP = {
    "the", "and", "for", "with", "that", "this", "from", "when",
    "then", "than", "into", "your", "you", "are", "not", "but",
    "all", "any", "can", "has", "have", "will", "would", "one",
    "two", "per", "its", "it", "is", "in", "on", "of", "to", "a",
    "an", "be", "by", "or", "as", "at", "if", "so", "no", "do",
}
_DIFF_RANK = {"easy": 0, "medium": 1, "hard": 2}


# --- attempts (account-scoped) -------------------------------------------------

def load_attempts(account_id: str, *, connect=None,
                  limit: int = 2000) -> list[dict] | None:
    """This student's saved attempts, newest first, or None when
    unavailable (no account, local install, no cloud database).
    ``connect`` is injectable for tests (cloud_store.connect shape)."""
    if not account_id or account_id == "local":
        return None
    if connect is None:
        try:
            import cloud_store
        except Exception:
            return None
        if not cloud_store.configured():
            return None
        connect = cloud_store.connect
    try:
        with connect() as con:
            rows = con.execute(
                "SELECT account_id, qid, is_correct, is_partial, "
                "time_spent_ms, checked_at, exam, year, subject, "
                "chapter_id, topic_id, picked, correct_answer "
                "FROM pyq_attempts WHERE account_id = %(account_id)s "
                "ORDER BY checked_at DESC LIMIT %(limit)s",
                {"account_id": account_id, "limit": int(limit)}).fetchall()
    except Exception:
        return None
    out = []
    for row in rows or []:
        # Defence in depth behind the SQL, like recall: another
        # account's row can never reach an artefact.
        if str(row.get("account_id") or "") != str(account_id):
            continue
        out.append(normalise_attempt(row))
    return out


def normalise_attempt(row: dict) -> dict:
    """One attempt in the shape the builders use, from either a
    pyq_attempts row or a client AttemptRecord (tests / stubs)."""
    def pick(*keys):
        for key in keys:
            if row.get(key) not in (None, ""):
                return row[key]
        return None
    correct = pick("is_correct", "isCorrect", "correct")
    return {
        "qid": str(pick("qid") or ""),
        "correct": bool(correct),
        "partial": bool(pick("is_partial", "isPartial")),
        "timeMs": pick("time_spent_ms", "timeSpentMs") or 0,
        "checkedAt": str(pick("checked_at", "checkedAt") or ""),
        "exam": str(pick("exam") or ""),
        "year": pick("year") or 0,
        "subject": str(pick("subject") or ""),
        "chapterId": str(pick("chapter_id", "chapterId") or ""),
        "chapter": str(pick("chapter") or ""),
        "topicId": str(pick("topic_id", "topicId") or ""),
        "topic": str(pick("topic") or ""),
    }


def attempts_for(ctx) -> list[dict] | None:
    """Attempts via the injected dep, else the account-bound loader.
    None = unavailable; [] = read fine, nothing saved yet."""
    deps = ctx.job.deps
    raw = None
    if deps.get_attempts is not None:
        try:
            raw = deps.get_attempts()
        except Exception:
            raw = None
    elif deps.account_id:
        raw = load_attempts(deps.account_id)
    if raw is None:
        return None
    return [normalise_attempt(r) for r in raw
            if isinstance(r, dict) and r.get("qid")]


# --- traps (Concept Sheet remember lines) ---------------------------------------

_TRAPS_CACHE: list[dict] | None = None


def _read_json(name: str) -> dict:
    try:
        raw = json.loads((Path(__file__).with_name(name))
                         .read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return raw if isinstance(raw, dict) else {}


def all_traps() -> list[dict]:
    """Every Concept Sheet trap: chapter sheets + topic sheets when
    present. Each trap knows its notes chapter, its bank chapter
    (the verified concept_links join) and its page when the sheet
    carries one (patterns do; remember lines usually do not, and we
    never invent a page)."""
    global _TRAPS_CACHE
    if _TRAPS_CACHE is not None:
        return _TRAPS_CACHE
    notes = _read_json("concept_notes.json")
    links = _read_json("concept_links.json")
    topics = _read_json("concept_topics.json")
    out: list[dict] = []
    seen: set[tuple[str, str]] = set()

    def add(text, chapter, subject, topic, page, bank_chapter):
        text = str(text or "").strip()
        if not text:
            return
        key = (str(bank_chapter or chapter).lower(), text.lower())
        if key in seen:
            return
        seen.add(key)
        out.append({
            "id": f"trap-{len(out) + 1}",
            "text": text,
            "chapter": str(chapter or ""),
            "subject": str(subject or ""),
            "topic": str(topic or ""),
            "page": page if isinstance(page, int) else None,
            "bankChapter": str(bank_chapter or ""),
        })

    for file, note in notes.items():
        if not isinstance(note, dict):
            continue
        link = links.get(file) or {}
        bank_chapter = link.get("bankChapter") or ""
        for line in note.get("remember") or []:
            add(line, note.get("chapter"), note.get("subject"),
                note.get("topic"), None, bank_chapter)
    for file, data in topics.items():
        if not isinstance(data, dict):
            continue
        link = links.get(file) or {}
        bank_chapter = link.get("bankChapter") or ""
        note = notes.get(file) or {}
        for topic in data.get("topics") or []:
            if not isinstance(topic, dict):
                continue
            for line in topic.get("remember") or []:
                add(line, note.get("chapter") or topic.get("name"),
                    note.get("subject"), topic.get("name")
                    or topic.get("bankTopic"), None, bank_chapter)
    _TRAPS_CACHE = out
    return out


def traps_for(ctx, chapter_name: str = "",
              subject: str = "") -> list[dict]:
    """Traps for one bank chapter (or all when no chapter named),
    via the injected dep or the Concept Sheet data."""
    deps = ctx.job.deps
    if deps.get_traps is not None:
        try:
            rows = deps.get_traps(chapter_name, subject) or []
        except Exception:
            rows = []
        return [dict(r) for r in rows if isinstance(r, dict)
                and r.get("text")]
    rows = all_traps()
    if not chapter_name:
        return list(rows)
    wanted = chapter_name.lower()
    matched = [t for t in rows
               if (t.get("bankChapter") or "").lower() == wanted
               or (t.get("chapter") or "").lower() == wanted]
    if matched:
        return matched
    # Notes chapter names differ from bank names ("Rotation:
    # Instantaneous Axis…" vs "Rotational Motion"); word overlap is
    # the honest fallback, and only with a real shared word.
    words = _words(chapter_name)
    return [t for t in rows
            if words & _words(t.get("bankChapter") or "")
            or words & _words(t.get("chapter") or "")]


# --- shared helpers ---------------------------------------------------------------

def _words(text: Any) -> set[str]:
    return {w for w in re.split(r"[^a-z0-9]+", str(text or "").lower())
            if len(w) >= 3 and w not in _STOP and not w.isdigit()}


def _slug_words(text: Any) -> set[str]:
    return _words(str(text or "").replace("-", " ").replace("_", " "))


def _question(ctx, qid: str) -> dict | None:
    try:
        q = ctx.job.deps.get_question(qid) \
            if ctx.job.deps.get_question else None
    except Exception:
        q = None
    return q if isinstance(q, dict) else None


def _row_ok(row: dict) -> bool:
    if row.get("unscored") or row.get("gapFlags") or row.get("gap_flags"):
        return False
    answer = str(row.get("answer") or row.get("answer_text") or "")
    return answer.strip().lower() != "bonus"


def card(ctx, row: dict) -> dict:
    """One real bank question as a student-facing card."""
    clean = ctx.clean
    exam = clean(row.get("exam"), 40)
    year = row.get("year") or None
    session = clean(row.get("session"), 30)
    shift = clean(row.get("shift"), 30)
    diff = str(row.get("difficulty") or "").lower()
    bits = []
    if exam and year:
        bits.append(f"{exam} {year}")
    elif year:
        bits.append(str(year))
    elif exam:
        bits.append(exam)
    if session:
        bits.append(session)
    if shift:
        bits.append(f"shift {shift}" if shift.isdigit() else shift)
    if diff in _DIFF_RANK:
        bits.append(diff)
    return {
        "qid": str(row["qid"]),
        "exam": exam, "year": year, "session": session or None,
        "shift": shift or None,
        "difficulty": diff if diff in _DIFF_RANK else None,
        "topic": clean(row.get("topic"), 80),
        "chapter": clean(row.get("chapter"), 80),
        "label": " · ".join(bits) or "Past-year question",
    }


def _similar(ctx, text: str, limit: int = 30) -> list[dict]:
    deps = ctx.job.deps
    rows: list[dict] = []
    if deps.find_similar is not None:
        try:
            rows = deps.find_similar(text, limit) or []
        except Exception:
            rows = []
    elif deps.search_questions is not None and text.strip():
        try:
            rows = deps.search_questions(text, limit) or []
        except Exception:
            rows = []
    out, seen = [], set()
    for row in rows:
        if not isinstance(row, dict) or not row.get("qid"):
            continue
        qid = str(row["qid"])
        if qid in seen or not _row_ok(row):
            continue
        seen.add(qid)
        out.append(row)
    return out


def _model_json(ctx, prompt: str) -> dict:
    try:
        raw = ctx.job.call_model([{"role": "user", "content": prompt}])
        return ctx.extract_json(raw) or {}
    except Exception:
        return {}


def _where(ctx) -> str:
    chapter = ctx.spec.get("_chapter") or {}
    return chapter.get("name") or ctx.clean(
        ctx.spec.get("topic") or ctx.spec.get("chapter"), 60) \
        or "your practice"


def _in_scope(ctx, attempt: dict) -> bool:
    chapter = ctx.spec.get("_chapter") or {}
    if not chapter:
        return True
    if attempt["chapterId"] and chapter.get("id") and \
            attempt["chapterId"].lower() == str(chapter["id"]).lower():
        return True
    names = _words(chapter.get("name"))
    if names and names & (_slug_words(attempt["chapterId"])
                          | _words(attempt["chapter"])):
        return True
    topic = _words(ctx.spec.get("topic"))
    return bool(topic and topic & (_slug_words(attempt["topicId"])
                                   | _words(attempt["topic"])))


def _match_trap(traps: list[dict], haystack_words: set[str],
                used: set[str]) -> dict | None:
    """Best trap whose words genuinely overlap the question/topic.
    Two shared distinctive words minimum — below that, no match is
    claimed at all."""
    best, best_score = None, 1
    for trap in traps:
        if trap["id"] in used:
            continue
        score = len(_words(trap["text"]) & haystack_words)
        if score > best_score:
            best, best_score = trap, score
    return best


def _trap_view(ctx, trap: dict | None) -> dict | None:
    if not trap:
        return None
    view = {
        "text": ctx.clean(trap.get("text"), 500),
        "chapter": ctx.clean(trap.get("chapter"), 80),
        "topic": ctx.clean(trap.get("topic"), 80),
    }
    if trap.get("page"):
        view["page"] = trap["page"]
        view["notesPage"] = f"{view['chapter'] or 'Your notes'} " \
                            f"· p.{trap['page']}"
    return view


def _episode_for(ctx, qid: str, title: str) -> dict | None:
    """One lazy QIS episode for a real question (plays through the
    existing walk route, generated on play — never pre-generated)."""
    q = _question(ctx, qid)
    if not q or not ctx.clean(q.get("stemText") or q.get("stem_text")):
        return None
    answer = ctx.clean(q.get("solutionText") or q.get("solution_text"),
                       3000) or (
        f"The correct answer is "
        f"{ctx.clean(q.get('answer') or q.get('answer_text'), 200)}.")
    episode = {
        "id": f"ep-{qid}",
        "title": ctx.clean(title, 80) or "Walk through it",
        "question": ctx.clean(q.get("stemText") or q.get("stem_text"),
                              1500),
        "answer": answer,
        "qid": qid,
    }
    ctx.check_episodes([episode])
    return episode


def _repair_rows(ctx, attempted: set[str], prefer_words: set[str],
                 count: int = REPAIR_COUNT) -> list[dict]:
    pool = [r for r in ctx.rows if _row_ok(r)
            and str(r["qid"]) not in attempted]
    if len(pool) < count:
        extra = _similar(ctx, ctx.spec.get("topic")
                         or ctx.spec.get("chapter") or ctx.job.goal, 30)
        seen = {str(r["qid"]) for r in pool}
        pool += [r for r in extra if str(r["qid"]) not in seen
                 and str(r["qid"]) not in attempted]
    pool.sort(key=lambda r: (
        -len(prefer_words & (_words(r.get("topic"))
                             | _words(r.get("chapter")))),
        not r.get("_unique"),
        _DIFF_RANK.get(str(r.get("difficulty") or "").lower(), 1),
        -(r.get("year") or 0), str(r["qid"])))
    return pool[:count]


# --- 1. Autopsy Board --------------------------------------------------------------

def build_autopsy(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    where = _where(ctx)
    job._step("autopsy-read", "running", "Reading your saved attempts…",
              activity="searching")
    attempts = attempts_for(ctx)
    scoped = [a for a in attempts or [] if _in_scope(ctx, a)]
    wrong = [a for a in scoped if not a["correct"]]
    attempted_qids = {a["qid"] for a in attempts or []}
    slow = [a for a in scoped if a["correct"]
            and (a["timeMs"] or 0) >= 180_000]
    if attempts is None:
        job._step("autopsy-read", "done",
                  "I cannot read saved attempts here — that needs "
                  "you signed in.", activity="searching")
    else:
        job._step("autopsy-read", "done",
                  f"Read {len(scoped)} saved attempts on {where}: "
                  f"{len(wrong)} wrong.", activity="searching")

    repair = _repair_rows(ctx, attempted_qids, _words(where))
    base = {
        "attemptCount": len(scoped), "wrongCount": len(wrong),
        "slowCount": len(slow),
        "qids": [str(r["qid"]) for r in repair],
        "reasons": {str(r["qid"]): ctx.reason_for(r) for r in repair},
        "poolCount": ctx.pool or len(ctx.rows),
    }

    if attempts is None or len(wrong) < MIN_WRONG_FOR_AUTOPSY:
        # Honest empty state: never invent attempts or a verdict.
        if attempts is None:
            note = ("I cannot see your saved attempts here, so I will "
                    "not guess why marks are going. Sign in and "
                    "practise in drills, and this board will "
                    "investigate from your real wrong answers. "
                    "Meanwhile, here is a repair set from the chapter.")
            verdict = "Not enough evidence yet — no verdict from me."
        elif not scoped:
            note = (f"You have no saved attempts on {where} yet, so "
                    "there is nothing honest to investigate. Attempt "
                    "this repair set in a drill, and the board will "
                    "cluster your real mistakes next time.")
            verdict = "No attempts yet — nothing to autopsy."
        else:
            note = (f"Only {len(wrong)} wrong "
                    f"{'attempt' if len(wrong) == 1 else 'attempts'} "
                    f"on {where} so far — too few to name a habit "
                    "honestly. Here is a repair set from the chapter; "
                    "a few more real attempts and the pattern will "
                    "show itself.")
            verdict = "Too few wrong attempts to name a habit yet."
        for step_id, title in (("autopsy-cluster", "Grouping"),
                               ("autopsy-match", "Matching"),
                               ("autopsy-verdict", "Verdict")):
            job._step(step_id, "done",
                      "Waiting for more of your real attempts.",
                      activity="thinking")
        job._step("autopsy-repair", "running",
                  "Building your repair set…", activity="building")
        episodes = []
        if repair:
            ep = _episode_for(ctx, str(repair[0]["qid"]),
                              "Start the repair here")
            if ep:
                episodes.append(ep)
        job._step("autopsy-repair", "done",
                  f"{len(repair)} real questions ready to repair with.",
                  activity="building")
        return {**base, "verdict": verdict, "habit": "",
                "honestNote": note, "clusters": [],
                "repairQids": base["qids"], "episodes": episodes}

    # Cluster wrong attempts by topic (deterministic counting).
    job._step("autopsy-cluster", "running",
              "Grouping your mistakes by what they share…",
              activity="thinking")
    groups: dict[str, list[dict]] = defaultdict(list)
    for attempt in wrong:
        key = attempt["topic"] or attempt["topicId"].replace("-", " ") \
            or attempt["chapter"] or attempt["chapterId"].replace("-", " ") \
            or where
        groups[clean(key, 80).title() if key.islower() else clean(key, 80)] \
            .append(attempt)
    ranked = sorted(groups.items(), key=lambda kv: -len(kv[1]))
    clusters_raw = ranked[:MAX_CLUSTERS]
    rest = sum(len(v) for _, v in ranked[MAX_CLUSTERS:])
    job._step("autopsy-cluster", "done",
              f"{len(wrong)} wrong attempts fall into "
              f"{len(ranked)} groups.", activity="thinking")

    # Match each cluster to a Concept Sheet trap + notes page.
    job._step("autopsy-match", "running",
              "Matching each group to the trap that shows up with it…",
              activity="searching")
    chapter = ctx.spec.get("_chapter") or {}
    traps = traps_for(ctx, chapter.get("name") or "",
                      chapter.get("subject") or "")
    rows_by_qid = {str(r["qid"]): r for r in ctx.rows}
    clusters = []
    used_traps: set[str] = set()
    for i, (title, members) in enumerate(clusters_raw):
        evidence_qids = []
        for a in members:
            if a["qid"] not in evidence_qids:
                evidence_qids.append(a["qid"])
        haystack = _words(title) | _words(where)
        evidence = []
        for qid in evidence_qids[:4]:
            row = rows_by_qid.get(qid)
            q = _question(ctx, qid)
            if q:
                haystack |= _words(q.get("topic")) \
                    | _words(q.get("stemText") or q.get("stem_text"))
                if not row:
                    row = {"qid": qid, "exam": q.get("exam"),
                           "year": q.get("year"),
                           "session": q.get("session"),
                           "shift": q.get("shift"),
                           "difficulty": q.get("difficulty"),
                           "topic": q.get("topic"),
                           "chapter": q.get("chapter")}
            if row:
                evidence.append(card(ctx, row))
        trap = _match_trap(traps, haystack, used_traps)
        if trap:
            used_traps.add(trap["id"])
        clusters.append({
            "id": f"cluster-{i + 1}",
            "title": title,
            "count": len(members),
            "evidenceQids": evidence_qids,
            "evidence": evidence,
            "trap": _trap_view(ctx, trap),
            "explanation": (
                f"{len(members)} of your {len(wrong)} wrong attempts "
                f"on {where} are on {title}."
                + (" The trap below shows up with questions like "
                   "these." if trap else
                   " No single trap in the sheet matches these "
                   "closely enough to name honestly.")),
        })
    job._step("autopsy-match", "done",
              "Traps matched where the sheet really covers them.",
              activity="searching")

    # One model call: cluster naming + verdict, grounded in counts.
    job._step("autopsy-verdict", "running",
              "Writing the verdict from the evidence…",
              activity="writing")
    worst = clusters[0]
    habit = (f"Questions on {worst['title']} — {worst['count']} of "
             f"your {len(wrong)} wrong attempts on {where}")
    verdict = (f"The habit costing you most here: {habit}. "
               "Fix that group first; the repair set below starts "
               "there.")
    facts = "\n".join(
        f"- {c['id']}: {c['title']}, {c['count']} wrong attempts"
        + (f", trap that shows up with it: {c['trap']['text']}"
           if c["trap"] else ", no matching trap in the sheet")
        for c in clusters)
    parsed = _model_json(ctx,
        "You are investigating why a JEE student keeps losing marks "
        f"on {where}. Real counts from their saved attempts "
        f"({len(scoped)} attempts, {len(wrong)} wrong"
        + (f", {len(slow)} right but slow" if slow else "") + "):\n"
        + facts + "\nWrite plain student words. Say a trap \"shows "
        "up with\" these questions, never that it caused the mistake. "
        "Reply with ONLY JSON: {\"verdict\": \"2-3 sentences naming "
        "the one habit costing most marks, with the count\", "
        "\"habit\": \"that habit in under 12 words\", \"clusters\": "
        "{\"cluster-1\": \"one plain sentence on this group\"}}. "
        "No author names, no links, no tool or model names.")
    if clean(parsed.get("verdict")):
        verdict = clean(parsed["verdict"], 700)
    if clean(parsed.get("habit")):
        habit = clean(parsed["habit"], 160)
    for cluster in clusters:
        line = clean((parsed.get("clusters") or {}).get(cluster["id"]),
                     400)
        if line:
            cluster["explanation"] = line
    job._step("autopsy-verdict", "done", "Verdict written.",
              activity="writing")

    job._step("autopsy-repair", "running",
              "Building your repair set…", activity="building")
    repair = _repair_rows(ctx, attempted_qids,
                          _words(worst["title"]) | _words(where))
    episodes = []
    if worst["evidenceQids"]:
        ep = _episode_for(
            ctx, worst["evidenceQids"][0],
            f"Walk through the worst group: {worst['title']}")
        if ep:
            episodes.append(ep)
    job._step("autopsy-repair", "done",
              f"{len(repair)} repair questions and a walk for the "
              "worst group.", activity="building")
    note = ""
    if rest:
        note = (f"{rest} more wrong attempts sit in smaller groups "
                "not shown as their own cards.")
    return {
        **base, "verdict": verdict, "habit": habit,
        "honestNote": note, "clusters": clusters,
        "qids": [str(r["qid"]) for r in repair],
        "repairQids": [str(r["qid"]) for r in repair],
        "reasons": {str(r["qid"]): ctx.reason_for(r) for r in repair},
        "episodes": episodes,
    }


# --- 2. Trap Passport ---------------------------------------------------------------

def _days_between(a: str, b: str) -> float | None:
    from datetime import datetime
    def parse(value):
        try:
            return datetime.fromisoformat(
                str(value).replace("Z", "+00:00"))
        except ValueError:
            return None
    da, db = parse(a), parse(b)
    if da is None or db is None:
        return None
    return abs((db - da).total_seconds()) / 86400.0


def build_passport(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    chapter = ctx.spec.get("_chapter") or {}
    where = _where(ctx) if chapter else "all your practice"
    job._step("passport-collect", "running",
              "Collecting the traps that have caught you…",
              activity="searching")
    attempts = attempts_for(ctx)
    scoped = [a for a in attempts or [] if _in_scope(ctx, a)]
    traps = traps_for(ctx, chapter.get("name") or "",
                      chapter.get("subject") or "")
    attempted_qids = {a["qid"] for a in attempts or []}

    # Attribute each attempt to at most one trap, only on real word
    # overlap with the question's topic/stem. Unmatched wrong
    # attempts are counted honestly, never forced onto a trap.
    per_trap: dict[str, dict] = {}
    unmatched_wrong = 0
    question_cache: dict[str, dict | None] = {}
    for attempt in scoped:
        qid = attempt["qid"]
        if qid not in question_cache:
            question_cache[qid] = _question(ctx, qid)
        q = question_cache[qid] or {}
        haystack = _words(attempt["topic"]) \
            | _slug_words(attempt["topicId"]) \
            | _words(q.get("topic")) \
            | _words(q.get("stemText") or q.get("stem_text"))
        trap = _match_trap(traps, haystack, set())
        if trap is None:
            if not attempt["correct"]:
                unmatched_wrong += 1
            continue
        entry = per_trap.setdefault(trap["id"], {
            "trap": trap, "fallen": [], "escaped": []})
        entry["escaped" if attempt["correct"] else "fallen"] \
            .append(attempt)
    fallen_traps = [e for e in per_trap.values() if e["fallen"]]
    job._step("passport-collect", "done",
              f"{len(fallen_traps)} traps have caught you in "
              f"{len(scoped)} saved attempts."
              if attempts is not None else
              "I cannot read saved attempts here — that needs you "
              "signed in.", activity="searching")

    job._step("passport-stamp", "running", "Stamping your passport…",
              activity="building")
    stamps = []
    for entry in fallen_traps:
        fallen = sorted(entry["fallen"], key=lambda a: a["checkedAt"])
        last_fallen = fallen[-1]
        escapes_after = [a for a in entry["escaped"]
                         if a["checkedAt"] > last_fallen["checkedAt"]]
        spaced = [a for a in escapes_after
                  if (_days_between(last_fallen["checkedAt"],
                                    a["checkedAt"]) or 0) >= 7]
        if len(escapes_after) >= 2 and spaced:
            state = "retired"
        elif escapes_after:
            state = "stamped"
        else:
            state = "active"
        trap = entry["trap"]
        stamps.append({
            "id": trap["id"], "state": state,
            "trap": _trap_view(ctx, trap),
            "fallenCount": len(fallen),
            "escapedCount": len(entry["escaped"]),
            "lastFallenAt": last_fallen["checkedAt"][:10],
            "evidenceQids": list(dict.fromkeys(
                a["qid"] for a in fallen)),
            "drillQids": [], "drill": [],
            "_sort": (state == "retired", -len(fallen),
                      last_fallen["checkedAt"]),
        })
    stamps.sort(key=lambda s: s["_sort"])
    stamps = stamps[:MAX_STAMPS]
    counts = Counter(s["state"] for s in stamps)
    job._step("passport-stamp", "done",
              f"{counts.get('active', 0)} active, "
              f"{counts.get('stamped', 0)} stamped, "
              f"{counts.get('retired', 0)} retired.",
              activity="building")

    # Immunity drill queue per active/stamped trap: real unattempted
    # questions whose topic words match the trap, else chapter rows.
    job._step("passport-drills", "running",
              "Building immunity drills for each active trap…",
              activity="building")
    pool = [r for r in ctx.rows if _row_ok(r)
            and str(r["qid"]) not in attempted_qids]
    used: set[str] = set()
    reasons: dict[str, str] = {}
    for stamp in stamps:
        if stamp["state"] == "retired":
            continue
        trap_words = _words((stamp["trap"] or {}).get("text")) \
            | _words((stamp["trap"] or {}).get("topic"))
        trap_chapters = {(stamp["trap"] or {}).get("chapter", "").lower()}
        in_chapter = [r for r in pool
                      if str(r.get("chapter") or "").lower()
                      in trap_chapters]
        # No chapter named and no pool row from the trap's chapter:
        # an empty drill queue is honest; unrelated questions are not.
        source = in_chapter or (pool if chapter else [])
        ranked = sorted(
            (r for r in source if str(r["qid"]) not in used),
            key=lambda r: (
                -len(trap_words & (_words(r.get("topic"))
                                   | _words(r.get("chapter")))),
                not r.get("_unique"),
                _DIFF_RANK.get(str(r.get("difficulty") or "").lower(), 1),
                -(r.get("year") or 0), str(r["qid"])))
        for row in ranked[:3]:
            qid = str(row["qid"])
            used.add(qid)
            stamp["drillQids"].append(qid)
            stamp["drill"].append(card(ctx, row))
            reasons[qid] = "Immunity drill · " + ctx.reason_for(row)
    for stamp in stamps:
        stamp.pop("_sort", None)
    job._step("passport-drills", "done",
              f"{len(used)} immunity questions queued.",
              activity="building")

    if attempts is None:
        note = ("I cannot see your saved attempts here, so no trap "
                "has been stamped — that would be inventing. Sign in "
                "and practise, and traps that catch you will collect "
                "here with drills to retire them.")
    elif not stamps:
        note = (f"No trap has caught you in your saved attempts on "
                f"{where} yet — an empty passport, honestly. "
                "Attempt the starter set below; when a trap catches "
                "you, it gets stamped here.")
    elif unmatched_wrong:
        note = (f"{unmatched_wrong} wrong attempts could not be "
                "matched to one sheet trap closely enough, so they "
                "are not stamped — no forced matches.")
    else:
        note = ""
    encouragement = ""
    if stamps:
        parsed = _model_json(ctx,
            "One plain, warm sentence for a JEE student whose trap "
            f"passport shows {counts.get('active', 0)} active traps, "
            f"{counts.get('stamped', 0)} stamped (escaped once) and "
            f"{counts.get('retired', 0)} retired (escaped twice, "
            "spaced out). No fake praise, no author names, no links. "
            "Reply with ONLY JSON: {\"line\": \"...\"}.")
        encouragement = clean(parsed.get("line"), 300)
    starter = []
    if not stamps:
        starter = _repair_rows(ctx, attempted_qids, _words(where))
        for row in starter:
            reasons[str(row["qid"])] = ctx.reason_for(row)
    qids = [qid for s in stamps for qid in s["drillQids"]] or \
        [str(r["qid"]) for r in starter]
    return {
        "stamps": stamps,
        "stampCounts": {"active": counts.get("active", 0),
                        "stamped": counts.get("stamped", 0),
                        "retired": counts.get("retired", 0)},
        "attemptCount": len(scoped),
        "unmatchedWrong": unmatched_wrong,
        "honestNote": note, "encouragement": encouragement,
        "qids": qids[:24], "reasons": reasons,
        "poolCount": ctx.pool or len(ctx.rows),
    }


# --- 3. Twin Ladder -------------------------------------------------------------------

def _anchor(ctx, attempts: list[dict] | None) -> dict | None:
    """The question the ladder climbs to: one the student named, else
    their most recent wrong attempt in scope, else the hardest
    picked row. Always a real bank question."""
    spec_qid = str(ctx.spec.get("qid") or "").strip()
    candidates = [spec_qid] if spec_qid else []
    candidates += re.findall(r"\bqid[:\s]+([A-Za-z0-9][\w-]*)",
                             ctx.job.goal, re.IGNORECASE)
    for qid in candidates:
        q = _question(ctx, qid)
        if q:
            return {"qid": qid, "exam": q.get("exam"),
                    "year": q.get("year"), "session": q.get("session"),
                    "shift": q.get("shift"),
                    "difficulty": q.get("difficulty"),
                    "topic": q.get("topic"), "chapter": q.get("chapter"),
                    "stemText": q.get("stemText") or q.get("stem_text")}
    for attempt in attempts or []:
        if not attempt["correct"] and _in_scope(ctx, attempt):
            q = _question(ctx, attempt["qid"])
            if q:
                return {"qid": attempt["qid"], "exam": q.get("exam"),
                        "year": q.get("year"),
                        "session": q.get("session"),
                        "shift": q.get("shift"),
                        "difficulty": q.get("difficulty"),
                        "topic": q.get("topic"),
                        "chapter": q.get("chapter"),
                        "stemText": q.get("stemText")
                        or q.get("stem_text")}
    if ctx.rows:
        return max(ctx.rows, key=lambda r: (
            _DIFF_RANK.get(str(r.get("difficulty") or "").lower(), 1),
            r.get("year") or 0))
    return None


def build_ladder(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    where = _where(ctx)
    job._step("ladder-find", "running",
              "Finding your question's family in the bank…",
              activity="searching")
    attempts = attempts_for(ctx)
    anchor = _anchor(ctx, attempts)
    query = ""
    if anchor:
        query = clean(anchor.get("stemText") or anchor.get("stem_text"),
                      400) or clean(anchor.get("topic"), 120)
    query = query or ctx.spec.get("topic") or ctx.spec.get("chapter") \
        or job.goal
    candidates = [dict(r, _similar=True)
                  for r in _similar(ctx, query, 40)]
    seen = {str(r["qid"]) for r in candidates}
    for row in ctx.rows:
        if str(row["qid"]) not in seen and _row_ok(row):
            candidates.append(row)
            seen.add(str(row["qid"]))
    if anchor:
        candidates = [r for r in candidates
                      if str(r["qid"]) != str(anchor["qid"])]
    pool = len(candidates) + (1 if anchor else 0)
    job._step("ladder-find", "done",
              f"{pool} real questions in this family.",
              activity="searching")

    job._step("ladder-order", "running",
              "Ordering the rungs from warm-up to the top…",
              activity="thinking")
    anchor_words = _words(anchor.get("topic")) if anchor else set()
    def closeness(row):
        return -len(anchor_words & (_words(row.get("topic"))
                                    | _words(row.get("chapter"))))
    def diff(row):
        return _DIFF_RANK.get(str(row.get("difficulty") or "").lower(), 1)
    want = LADDER_RUNGS - 1 if anchor else LADDER_RUNGS
    anchor_diff = diff(anchor) if anchor else 2
    easier = [r for r in candidates if diff(r) <= anchor_diff]
    ranked = sorted(easier or candidates,
                    key=lambda r: (not r.get("_similar"), closeness(r),
                                   diff(r),
                                   -(r.get("year") or 0), str(r["qid"])))
    picked = ranked[:want]
    rungs_rows = sorted(picked, key=lambda r: (diff(r),
                                               r.get("year") or 0,
                                               str(r["qid"])))
    if anchor:
        rungs_rows.append(anchor)
    rungs = []
    for i, row in enumerate(rungs_rows):
        rung = card(ctx, row)
        rung["rung"] = i + 1
        rung["isAnchor"] = bool(anchor
                               and str(row["qid"]) == str(anchor["qid"]))
        rung["caption"] = (
            "The top rung — the question itself."
            if rung["isAnchor"] else
            f"Rung {i + 1}: same idea, {rung['label']}.")
        rungs.append(rung)
    if rungs:
        parsed = _model_json(ctx,
            f"A ladder of real JEE questions on {where}, easiest "
            "first. Write one short caption per rung saying what "
            "this rung adds (a new twist, a harder disguise), in "
            "plain student words. Rungs:\n" + "\n".join(
                f"- {r['qid']}: {r['label']}, topic {r['topic'] or where}"
                for r in rungs)
            + "\nReply with ONLY JSON mapping each qid to its "
              "caption. No author names, no links.")
        for rung in rungs:
            caption = clean(parsed.get(rung["qid"]), 220)
            if caption:
                rung["caption"] = caption
    job._step("ladder-order", "done",
              f"{len(rungs)} rungs, easiest first.",
              activity="thinking")

    job._step("ladder-walks", "running",
              "Attaching a walk to every rung…", activity="drawing")
    episodes = []
    for rung in rungs:
        ep = _episode_for(ctx, rung["qid"],
                          f"Rung {rung['rung']} — walk through it")
        if ep:
            episodes.append(ep)
    job._step("ladder-walks", "done",
              f"{len(episodes)} walks ready, made when you play them.",
              activity="drawing")
    note = ""
    if len(rungs) < LADDER_RUNGS:
        note = (f"Only {len(rungs)} real rungs found in the bank for "
                "this idea — shown honestly, not padded with made-up "
                "questions.")
    return {
        "rungs": rungs,
        "anchorQid": str(anchor["qid"]) if anchor else None,
        "honestNote": note,
        "qids": [r["qid"] for r in rungs],
        "reasons": {r["qid"]: r["caption"] for r in rungs},
        "episodes": episodes,
        "poolCount": pool,
    }


# --- 4. Echo Trail ----------------------------------------------------------------------

def build_echo(ctx) -> dict:
    job, clean = ctx.job, ctx.clean
    where = _where(ctx)
    job._step("echo-trace", "running",
              "Tracing this idea through the years…",
              activity="searching")
    attempts = attempts_for(ctx)
    anchor = _anchor(ctx, attempts)
    query = ""
    if anchor:
        query = clean(anchor.get("stemText") or anchor.get("stem_text"),
                      400) or clean(anchor.get("topic"), 120)
    query = query or ctx.spec.get("topic") or ctx.spec.get("chapter") \
        or job.goal
    candidates = [dict(r, _similar=True)
                  for r in _similar(ctx, query, 40)]
    seen = {str(r["qid"]) for r in candidates}
    for row in ctx.rows:
        if str(row["qid"]) not in seen and _row_ok(row):
            candidates.append(row)
            seen.add(str(row["qid"]))
    # Deterministic gate: same chapter/topic words as the anchor (or
    # the named topic). The rest are rejected as a different skeleton
    # and counted, not silently dropped.
    gate_words = (_words(anchor.get("topic")) if anchor else set()) \
        | _words(ctx.spec.get("topic")) | _words(where)
    kept, rejected = [], 0
    for row in candidates:
        if gate_words and not (gate_words & (_words(row.get("topic"))
                                             | _words(row.get("chapter")))):
            rejected += 1
            continue
        kept.append(row)
    kept.sort(key=lambda r: (not r.get("_similar"),
                             not r.get("_unique"),
                             -(r.get("year") or 0), str(r["qid"])))
    kept = kept[:ECHO_MAX]
    kept.sort(key=lambda r: ((r.get("year") or 9999),
                             str(r.get("session") or ""),
                             str(r["qid"])))
    pool = len(candidates)
    job._step("echo-trace", "done",
              f"{len(kept)} echoes kept, {rejected} set aside as a "
              "different idea.", activity="searching")

    job._step("echo-disguise", "running",
              "Naming each disguise…", activity="thinking")
    attempt_state = {}
    for attempt in attempts or []:
        attempt_state.setdefault(
            attempt["qid"],
            "right" if attempt["correct"] else "wrong")
    echoes = []
    for row in kept:
        echo = card(ctx, row)
        echo["disguise"] = (f"Same idea, {echo['label']} costume"
                            + (f" — {echo['topic']}"
                               if echo["topic"] else "") + ".")
        if echo["qid"] in attempt_state:
            echo["attemptState"] = attempt_state[echo["qid"]]
        echoes.append(echo)
    if echoes:
        parsed = _model_json(ctx,
            f"These real JEE questions echo one idea on {where} "
            "across years. For each, name the disguise in one plain "
            "sentence: what stayed the same, what changed (diagram, "
            "constraint, numbers, added concept). If one is clearly "
            "a different idea, mark it reject. Questions:\n"
            + "\n".join(
                f"- {e['qid']}: {e['label']}, topic {e['topic'] or where}"
                for e in echoes)
            + "\nReply with ONLY JSON: {\"echoes\": {\"<qid>\": "
              "\"disguise sentence\"}, \"reject\": [\"<qid>\"]}. "
              "No author names, no links.")
        reject = {str(q) for q in parsed.get("reject") or []}
        named = parsed.get("echoes") or {}
        survivors = []
        for echo in echoes:
            if echo["qid"] in reject and len(echoes) - len(reject) >= 2:
                rejected += 1
                continue
            line = clean(named.get(echo["qid"]), 300)
            if line:
                echo["disguise"] = line
            survivors.append(echo)
        echoes = survivors
    job._step("echo-disguise", "done", "Disguises named.",
              activity="thinking")

    job._step("echo-pattern", "running",
              "Reading the pattern across the years…",
              activity="writing")
    years = Counter(e["year"] for e in echoes if e["year"])
    year_rows = [{"year": y, "count": years[y]}
                 for y in sorted(years)]
    span = (f"{min(years)}–{max(years)}" if len(years) > 1
            else str(next(iter(years), "")))
    summary = (
        f"This idea echoes in {len(echoes)} real questions"
        + (f" from {span}" if span else "")
        + ". The costume changes; the skeleton underneath stays "
          "the same — learn to spot the skeleton and the year stops "
          "mattering.")
    if echoes:
        parsed = _model_json(ctx,
            f"Summarise the pattern of this JEE idea on {where} "
            f"across {len(echoes)} real questions"
            + (f" ({span})" if span else "")
            + ", in 2-3 plain sentences for a student. Honest "
              "weighting only: describe how often it has appeared, "
              "never predict it will appear again. Reply with ONLY "
              "JSON: {\"summary\": \"...\"}. No author names, no links.")
        if clean(parsed.get("summary")):
            summary = clean(parsed["summary"], 700)
    weighting_note = (
        "Counts are this trail only — how often the idea has "
        "appeared before, not a prediction for your paper.")
    job._step("echo-pattern", "done", "Pattern written.",
              activity="writing")
    note = ""
    if len(echoes) < 3:
        note = (f"Only {len(echoes)} real "
                f"{'echo' if len(echoes) == 1 else 'echoes'} found "
                "for this idea — shown honestly, not padded.")
    return {
        "echoes": echoes,
        "patternSummary": summary,
        "weighting": {"years": year_rows, "note": weighting_note},
        "rejectedCount": rejected,
        "honestNote": note,
        "qids": [e["qid"] for e in echoes],
        "reasons": {e["qid"]: e["disguise"] for e in echoes},
        "poolCount": pool,
    }
