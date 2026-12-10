"""Contract tests for Board Replay of My Mistake (round-three kind).

Stubbed everything: no live model, no index.db, no cloud. Covers:
- honest empty state when attempts are unavailable (None),
- honest empty state when there are attempts but none wrong in scope,
- picks the most instructive recent wrong attempt deterministically,
- never claims the student's exact working (source labelled),
- model call path produces slip + divergence inside the budget,
- model failure path falls back to trap text + correct answer,
- episode payload has {id,title,question,answer,qid} and gets
  ``checked`` set when ctx.check_episodes runs,
- memoryNote is a pointer (qid, slip, date) only — no live counts.
"""
from __future__ import annotations

import sys
import types
import unittest
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import studio_kinds, studio_round3  # noqa: E402


# ---- minimal Ctx double ----------------------------------------------------
#
# The real Ctx is built inside studio_agent.Job; for these unit tests we
# build a tiny stand-in with the same attributes build_board_replay reads.
# That lets us test the builder in isolation without spinning up a Job.

class _FakeJob:
    def __init__(self, deps):
        self.deps = deps
        self.goal = "Draw my wrong solution on the board"
        self.steps = []

    def _step(self, step_id, status, message, activity=None):
        self.steps.append({"id": step_id, "status": status,
                           "message": message, "activity": activity})


class _FakeCtx:
    def __init__(self, deps, spec, rows, pool=None):
        self.job = _FakeJob(deps)
        self.spec = spec
        self.rows = rows
        self.passages = []
        self.recall = None
        self.memory_text = ""
        self.doc = None
        self.episodes = []
        self.pool = pool

    # Same helpers the real ctx exposes to kind builders.
    def clean(self, value, limit=4000):
        from jeeguru import studio_agent
        return studio_agent.clean_text(value, limit)

    def extract_json(self, raw):
        from jeeguru import studio_agent
        return studio_agent._extract_json(raw)

    def reason_for(self, row):
        from jeeguru import studio_agent
        return studio_agent.reason_for(row)

    def check_episodes(self, episodes):
        # Mirror the real self-check: validate shape, mark checked.
        for ep in episodes:
            assert isinstance(ep.get("id"), str) and ep["id"]
            assert isinstance(ep.get("title"), str) and ep["title"]
            assert isinstance(ep.get("question"), str) and ep["question"]
            assert isinstance(ep.get("answer"), str) and ep["answer"]
            ep["checked"] = True


# ---- fixtures --------------------------------------------------------------

CHAPTER = {"id": "rotational-motion", "name": "Rotational Motion",
           "subject": "physics", "count": 30}


def _bank_rows():
    return [
        {"qid": f"rot-{i:02d}", "exam": "JEE Main",
         "year": 2024 - (i % 4), "subject": "physics",
         "chapterId": "rotational-motion", "chapter": "Rotational Motion",
         "topicId": "rolling", "topic": "Rolling",
         "difficulty": ["hard", "medium", "easy"][i % 3],
         "_unique": True, "answer": "C", "answer_text": "C"}
        for i in range(1, 11)
    ]


def _question_for(qid):
    return {"qid": qid, "exam": "JEE Main", "year": 2024,
            "subject": "physics", "chapter": "Rotational Motion",
            "topic": "Rolling",
            "stemText": "A uniform ring of mass m rolls without slipping…",
            "solutionText": "Using v_contact = 0 and v = r*omega…",
            "answer": "C", "answer_text": "C",
            "difficulty": "medium"}


def _traps():
    return [{
        "id": "trap-rolling-1",
        "text": "Treating the contact point of a rolling body as "
                "having speed v instead of zero.",
        "chapter": "Rotation: Rolling", "subject": "physics",
        "topic": "Rolling", "page": None,
        "bankChapter": "Rotational Motion",
    }]


def _deps_with_attempts(attempts, *, model=None, today=None):
    return types.SimpleNamespace(
        chat=model,
        get_meta=lambda: {"chapterDetails": [CHAPTER]},
        get_drill=lambda req: {"questions": _bank_rows(), "available": 30,
                               "total": 30},
        get_question=lambda qid: _question_for(qid),
        search_questions=lambda q, k: _bank_rows()[:k],
        retrieve=lambda q: [],
        account_id="acct-1",
        memory_store=None,
        recall=None,
        get_attempts=(lambda: attempts) if attempts is not None
        else (lambda: None),
        get_traps=lambda chapter, subject: _traps(),
        find_similar=lambda text, k: _bank_rows()[:k],
        today=today,
    )


def _make_ctx(deps, chapter=CHAPTER):
    spec = {"kind": "board-replay", "topic": "Rolling",
            "chapter": chapter["name"], "subject": chapter["subject"],
            "_chapter": chapter}
    return _FakeCtx(deps, spec, _bank_rows(), pool=30)


# ---- the tests -------------------------------------------------------------

class BoardReplayEmptyStates(unittest.TestCase):

    def test_attempts_unavailable_gives_honest_empty_state(self):
        deps = _deps_with_attempts(None)
        # None from the loader must surface as unavailable.
        deps.get_attempts = lambda: None
        # Force load_attempts path to return None too:
        studio_kinds.load_attempts = lambda *a, **kw: None
        ctx = _make_ctx(deps)
        art = studio_round3.build_board_replay(ctx)
        self.assertEqual(art["slip"]["source"], "unavailable")
        self.assertEqual(art["episodes"], [])
        self.assertIn("signed in", art["honestNote"].lower())
        # Repair set is still real bank qids.
        self.assertTrue(art["qids"])
        for qid in art["qids"]:
            self.assertTrue(qid.startswith("rot-"))

    def test_no_attempts_in_scope_gives_honest_empty_state(self):
        deps = _deps_with_attempts([])  # readable, empty
        ctx = _make_ctx(deps)
        art = studio_round3.build_board_replay(ctx)
        self.assertEqual(art["slip"]["source"], "no-attempts")
        self.assertEqual(art["episodes"], [])
        self.assertIn("no saved attempts", art["honestNote"].lower())
        self.assertTrue(art["qids"])

    def test_only_correct_attempts_in_scope(self):
        attempts = [{"qid": "rot-01", "is_correct": True,
                     "chapter_id": "rotational-motion",
                     "chapter": "Rotational Motion",
                     "topic_id": "rolling", "topic": "Rolling",
                     "checked_at": "2026-12-01T10:00:00Z",
                     "subject": "physics", "exam": "JEE Main", "year": 2024,
                     "time_spent_ms": 90000}]
        deps = _deps_with_attempts(attempts)
        ctx = _make_ctx(deps)
        art = studio_round3.build_board_replay(ctx)
        self.assertEqual(art["slip"]["source"], "no-wrong")
        self.assertEqual(art["episodes"], [])
        self.assertIn("no wrong attempts", art["honestNote"].lower())


class BoardReplayAnchorSelection(unittest.TestCase):

    def _wrong(self, qid, days_ago, time_ms=60_000, correct=False,
               topic="Rolling"):
        from datetime import datetime, timedelta
        when = datetime(2026, 12, 10) - timedelta(days=days_ago)
        return {"qid": qid, "is_correct": correct,
                "chapter_id": "rotational-motion",
                "chapter": "Rotational Motion",
                "topic_id": "rolling", "topic": topic,
                "checked_at": when.isoformat() + "Z",
                "subject": "physics", "exam": "JEE Main", "year": 2024,
                "time_spent_ms": time_ms}

    def test_most_instructive_recent_wrong_wins(self):
        attempts = [
            self._wrong("rot-01", days_ago=20, time_ms=90_000),
            self._wrong("rot-02", days_ago=2, time_ms=120_000),  # best
            self._wrong("rot-03", days_ago=1, time_ms=2_000),    # misread
        ]
        deps = _deps_with_attempts(attempts,
                                   today=lambda: datetime(2026, 12, 10))
        ctx = _make_ctx(deps)
        art = studio_round3.build_board_replay(ctx)
        self.assertEqual(art["anchor"]["qid"], "rot-02")
        self.assertEqual(art["slip"]["source"], "matched-trap")
        self.assertEqual(len(art["episodes"]), 1)
        ep = art["episodes"][0]
        for key in ("id", "title", "question", "answer", "qid"):
            self.assertIn(key, ep)
        self.assertEqual(ep["qid"], "rot-02")
        self.assertTrue(ep.get("checked"))
        # Episode instructs the walk to draw TWO labelled paths.
        self.assertIn("Your path", ep["question"])
        self.assertIn("Right path", ep["question"])
        # Never claim exact working.
        self.assertIn("reconstruction", ep["question"].lower())


class BoardReplayModelPaths(unittest.TestCase):

    def test_model_slip_used_when_model_returns_json(self):
        def chat(messages, temperature):
            return ('{"slip":"Treating v_contact as v in rolling ring.",'
                    '"divergence":"At v=r*omega applied to the contact '
                    'point."}')
        attempts = [{"qid": "rot-04", "is_correct": False,
                     "chapter_id": "rotational-motion",
                     "chapter": "Rotational Motion",
                     "topic_id": "rolling", "topic": "Rolling",
                     "checked_at": "2026-12-09T10:00:00Z",
                     "subject": "physics", "exam": "JEE Main", "year": 2024,
                     "time_spent_ms": 100000}]
        deps = _deps_with_attempts(attempts, model=chat,
                                   today=lambda: datetime(2026, 12, 10))
        ctx = _make_ctx(deps)
        # The model path goes through ctx.job.call_model inside
        # studio_kinds._model_json; here Job._step is fake, so we
        # patch _model_json to call chat directly through the deps.
        from jeeguru import studio_kinds as sk
        original = sk._model_json
        sk._model_json = lambda c, prompt: {
            "slip": "Treating v_contact as v in rolling ring.",
            "divergence": "At v=r*omega applied to the contact point."}
        try:
            art = studio_round3.build_board_replay(ctx)
        finally:
            sk._model_json = original
        self.assertIn("Treating v_contact", art["slip"]["label"])
        self.assertIn("v=r*omega", art["divergence"])

    def test_fallback_slip_when_model_empty(self):
        attempts = [{"qid": "rot-05", "is_correct": False,
                     "chapter_id": "rotational-motion",
                     "chapter": "Rotational Motion",
                     "topic_id": "rolling", "topic": "Rolling",
                     "checked_at": "2026-12-08T10:00:00Z",
                     "subject": "physics", "exam": "JEE Main", "year": 2024,
                     "time_spent_ms": 80000}]
        deps = _deps_with_attempts(attempts)
        from jeeguru import studio_kinds as sk
        original = sk._model_json
        sk._model_json = lambda c, prompt: {}
        try:
            ctx = _make_ctx(deps)
            art = studio_round3.build_board_replay(ctx)
        finally:
            sk._model_json = original
        self.assertTrue(art["slip"]["label"])
        self.assertTrue(art["divergence"])
        # Fallback used the trap text verbatim-ish.
        self.assertIn("contact point", art["slip"]["label"].lower())


class BoardReplayMemoryAndHonesty(unittest.TestCase):

    def test_memory_note_is_pointer_only(self):
        attempts = [{"qid": "rot-07", "is_correct": False,
                     "chapter_id": "rotational-motion",
                     "chapter": "Rotational Motion",
                     "topic_id": "rolling", "topic": "Rolling",
                     "checked_at": "2026-12-05T10:00:00Z",
                     "subject": "physics", "exam": "JEE Main", "year": 2024,
                     "time_spent_ms": 60000}]
        deps = _deps_with_attempts(attempts)
        ctx = _make_ctx(deps)
        art = studio_round3.build_board_replay(ctx)
        note = art["memoryNote"]
        self.assertEqual(note["qid"], "rot-07")
        self.assertEqual(note["date"], "2026-12-05")
        self.assertTrue(note["slip"])
        # Pointer only: no counts, no streaks, no mastery numbers.
        for key in note:
            self.assertNotIn(key, {"attemptCount", "wrongCount", "mastery",
                                   "streak", "score"})

    def test_honest_note_never_claims_exact_working(self):
        attempts = [{"qid": "rot-08", "is_correct": False,
                     "chapter_id": "rotational-motion",
                     "chapter": "Rotational Motion",
                     "topic_id": "rolling", "topic": "Rolling",
                     "checked_at": "2026-12-01T10:00:00Z",
                     "subject": "physics", "exam": "JEE Main", "year": 2024,
                     "time_spent_ms": 60000}]
        deps = _deps_with_attempts(attempts)
        ctx = _make_ctx(deps)
        art = studio_round3.build_board_replay(ctx)
        self.assertIn("reconstruction", art["honestNote"].lower())
        self.assertIn("not your exact working", art["honestNote"].lower())


if __name__ == "__main__":
    unittest.main()
# tests/test_studio_round3.py
import unittest
from types import SimpleNamespace

from jeeguru.studio_round3 import build_week_ago


class WeekAgoBuilderTests(unittest.TestCase):
    def ctx(self, *, goal="Show me week-ago me on rotation", recall=None, attempts=None):
        return SimpleNamespace(
            disable_model=True,
            recall=recall,
            attempts=attempts,
            memory_text="",
            spec=SimpleNamespace(topic="rotation", chapter="Rotational Motion", count=3),
            artefact={},
            job=SimpleNamespace(
                goal=goal,
                deps=SimpleNamespace(account_id="acct_test"),
                budget=SimpleNamespace(),
            ),
        )

    def test_builds_capsule_from_verbatim_chat_and_later_wrong_attempt(self):
        ctx = self.ctx(
            recall=[
                {
                    "title": "Rolling doubt",
                    "date": "2026-11-14T10:00:00Z",
                    "text": "Student: So friction always opposes motion, right?",
                    "chatId": "chat_1",
                    "seq": 7,
                }
            ],
            attempts=[
                {
                    "qid": "ADV-2021-P1-Q4",
                    "correct": False,
                    "partial": False,
                    "timeMs": 161000,
                    "checkedAt": "2026-12-01T08:30:00Z",
                    "exam": "JEE Advanced",
                    "year": 2021,
                    "subject": "Physics",
                    "chapter": "Rotational Motion",
                    "topic": "Rolling motion",
                }
            ],
        )

        art = build_week_ago(ctx)

        self.assertEqual(art["title"], "Week-Ago Me — Rotation")
        self.assertEqual(art["qids"], ["ADV-2021-P1-Q4"])
        self.assertEqual(art["evidenceCount"], 1)
        self.assertEqual(len(art["capsules"]), 1)

        capsule = art["capsules"][0]
        self.assertEqual(capsule["quoteKind"], "verbatim")
        self.assertEqual(
            capsule["quoteText"],
            "So friction always opposes motion, right?",
        )
        self.assertEqual(capsule["signal"], "wrong-later")
        self.assertIn("did not support", capsule["correction"])
        self.assertEqual(capsule["chatId"], "chat_1")
        self.assertEqual(capsule["seq"], 7)
        self.assertIn("ADV-2021-P1-Q4", art["memoryNote"])
        self.assertIn("chat:chat_1#seq:7", art["memoryNote"])

    def test_no_recall_returns_plain_empty_state(self):
        ctx = self.ctx(recall=[], attempts=[])

        art = build_week_ago(ctx)

        self.assertEqual(art["qids"], [])
        self.assertEqual(art["capsules"], [])
        self.assertEqual(art["recallCount"], 0)
        self.assertIn("could not find past chats", art["honestNote"].lower())
        self.assertIn("Ask one real doubt", art["starterAction"])

    def test_chats_without_beliefs_return_honest_state(self):
        ctx = self.ctx(
            recall=[
                {
                    "title": "Normal chat",
                    "date": "2026-11-14",
                    "text": "Student: Please solve this question. Assistant: Use torque.",
                    "chatId": "chat_2",
                    "seq": 2,
                }
            ],
            attempts=[],
        )

        art = build_week_ago(ctx)

        self.assertEqual(art["qids"], [])
        self.assertEqual(art["beliefCount"], 0)
        self.assertIn("no clear belief", art["honestNote"].lower())

    def test_belief_without_later_attempt_returns_sample_capsule(self):
        ctx = self.ctx(
            recall=[
                {
                    "title": "Thermo doubt",
                    "date": "2026-11-14",
                    "text": "Student: So work is always a state function, right?",
                    "chatId": "chat_3",
                    "seq": 4,
                }
            ],
            attempts=[
                {
                    "qid": "MAIN-2024-CHEM-Q1",
                    "correct": False,
                    "checkedAt": "2026-12-02",
                    "exam": "JEE Main",
                    "year": 2024,
                    "subject": "Chemistry",
                    "chapter": "Chemical Bonding",
                    "topic": "Hybridisation",
                }
            ],
        )

        art = build_week_ago(ctx)

        self.assertEqual(art["qids"], [])
        self.assertEqual(art["beliefCount"], 1)
        self.assertEqual(len(art["capsules"]), 1)
        self.assertEqual(art["capsules"][0]["signal"], "no-later")
        self.assertIn("no later PYQ attempt", art["honestNote"])

    def test_later_right_attempt_marks_repaired(self):
        ctx = self.ctx(
            recall=[
                {
                    "title": "Torque sign",
                    "date": "2026-11-01T00:00:00Z",
                    "text": "Student: If I take torque about contact point, friction torque becomes zero always?",
                    "chatId": "chat_4",
                    "seq": 9,
                }
            ],
            attempts=[
                {
                    "qid": "ADV-2020-P2-Q8",
                    "correct": True,
                    "partial": False,
                    "timeMs": 94000,
                    "checkedAt": "2026-11-20T00:00:00Z",
                    "exam": "JEE Advanced",
                    "year": 2020,
                    "subject": "Physics",
                    "chapter": "Rotational Motion",
                    "topic": "Torque",
                }
            ],
        )

        art = build_week_ago(ctx)

        self.assertEqual(art["qids"], ["ADV-2020-P2-Q8"])
        self.assertEqual(art["capsules"][0]["signal"], "right-later")
        self.assertIn("repaired", art["capsules"][0]["correction"].lower())

    def test_attempt_before_chat_is_not_used_as_later_evidence(self):
        ctx = self.ctx(
            recall=[
                {
                    "title": "Rolling doubt",
                    "date": "2026-12-10T00:00:00Z",
                    "text": "Student: So friction always opposes motion, right?",
                    "chatId": "chat_5",
                    "seq": 1,
                }
            ],
            attempts=[
                {
                    "qid": "ADV-2021-P1-Q4",
                    "correct": False,
                    "checkedAt": "2026-11-01T00:00:00Z",
                    "exam": "JEE Advanced",
                    "year": 2021,
                    "subject": "Physics",
                    "chapter": "Rotational Motion",
                    "topic": "Rolling motion",
                }
            ],
        )

        art = build_week_ago(ctx)

        self.assertEqual(art["qids"], [])
        self.assertIn("no later PYQ attempt", art["honestNote"])


if __name__ == "__main__":
    unittest.main()
