# tests/test_studio_round4.py
from __future__ import annotations
import unittest
from types import SimpleNamespace

from jeeguru.studio_round4 import build_argument, build_constitution


def make_attempt(
    qid,
    *,
    correct,
    checked_at="2026-12-01T00:00:00Z",
    chapter="Rotational Motion",
    topic="Torque",
):
    return {
        "qid": qid,
        "correct": correct,
        "partial": False,
        "timeMs": 90000,
        "checkedAt": checked_at,
        "exam": "JEE Main",
        "year": 2024,
        "subject": "Physics",
        "chapter": chapter,
        "topic": topic,
        "chapterId": "rot",
        "topicId": topic.lower().replace(" ", "-"),
    }


class Round4BuilderTests(unittest.TestCase):
    def ctx(
        self,
        *,
        goal="Make my study constitution",
        memory_files=None,
        attempts=None,
        rows=None,
    ):
        return SimpleNamespace(
            memory_files=memory_files or {},
            attempts=attempts,
            rows=rows or [],
            spec=SimpleNamespace(kind="", chapter="Rotational Motion", subject="Physics", count=12),
            artefact={},
            job=SimpleNamespace(
                goal=goal,
                deps=SimpleNamespace(account_id="acct_test"),
                budget=SimpleNamespace(),
            ),
        )

    def test_constitution_builds_articles_and_pointer_qids(self):
        ctx = self.ctx(
            memory_files={
                "soul.md": "- goal: JEE Advanced with calm repair\n",
                "study.md": "- rule: never mark a topic cured from one correct attempt\n",
            },
            attempts=[
                make_attempt("ROT-1", correct=False, topic="Rolling"),
                make_attempt("ROT-2", correct=False, topic="Rolling"),
                make_attempt("ROT-3", correct=True, topic="Torque"),
            ],
        )

        art = build_constitution(ctx)

        self.assertEqual(art["title"], "Study Constitution")
        self.assertTrue(art["constitutionArticles"])
        self.assertEqual(art["constitutionStats"]["memoryFiles"], 2)
        self.assertEqual(art["constitutionStats"]["attempts"], 3)
        self.assertIn("ROT-1", art["qids"])
        self.assertIn("ROT-2", art["qids"])
        self.assertIn("## constitution", art["memoryNote"])
        self.assertEqual(len(art["doc"]["sections"]), len(art["constitutionArticles"]))

    def test_constitution_memory_thin_is_honest(self):
        ctx = self.ctx(memory_files={}, attempts=[])

        art = build_constitution(ctx)

        self.assertIn("starter", art["honestNote"].lower())
        self.assertEqual(art["constitutionStats"]["memoryFiles"], 0)
        self.assertEqual(art["constitutionStats"]["attempts"], 0)
        self.assertTrue(art["constitutionDiff"])

    def test_argument_finds_claim_and_splits_for_against(self):
        ctx = self.ctx(
            goal="Challenge your memory that I am weak in rotation signs",
            memory_files={
                "study.md": "- Student is weak in rotation signs.\n",
            },
            attempts=[
                make_attempt("ROT-WRONG-1", correct=False, topic="Torque signs"),
                make_attempt("ROT-WRONG-2", correct=False, topic="Rolling signs"),
                make_attempt("ROT-RIGHT-1", correct=True, topic="Torque signs"),
            ],
            rows=[
                {"qid": "ROT-NEW-1", "chapter": "Rotational Motion", "topic": "Torque signs"},
                {"qid": "ROT-NEW-2", "chapter": "Rotational Motion", "topic": "Rolling signs"},
                {"qid": "ROT-NEW-3", "chapter": "Rotational Motion", "topic": "Rotation"},
                {"qid": "ROT-NEW-4", "chapter": "Rotational Motion", "topic": "Torque"},
                {"qid": "ROT-NEW-5", "chapter": "Rotational Motion", "topic": "Rolling"},
                {"qid": "ROT-WRONG-1", "chapter": "Rotational Motion", "topic": "Torque signs"},
            ],
        )

        art = build_argument(ctx)

        self.assertEqual(art["title"], "The Argument")
        self.assertIsNotNone(art["argumentClaim"])
        self.assertEqual(art["argumentClaim"]["file"], "study.md")
        self.assertEqual(len(art["forEvidence"]), 2)
        self.assertEqual(len(art["againstEvidence"]), 1)
        self.assertEqual(len(art["decidingQids"]), 5)
        self.assertNotIn("ROT-WRONG-1", art["decidingQids"])
        self.assertIn("memoryDiff", art)
        self.assertIn("## memory-arguments", art["memoryNote"])

    def test_argument_no_matching_claim_empty_state(self):
        ctx = self.ctx(
            goal="Challenge your memory that I am weak in organic chemistry",
            memory_files={"study.md": "- Student likes rotation.\n"},
            attempts=[make_attempt("ROT-1", correct=False)],
        )

        art = build_argument(ctx)

        self.assertEqual(art["qids"], [])
        self.assertIsNone(art["argumentClaim"])
        self.assertIn("could not find", art["honestNote"].lower())

    def test_argument_no_attempts_is_honest(self):
        ctx = self.ctx(
            goal="Challenge your memory that I am weak in rotation",
            memory_files={"study.md": "- Student is weak in rotation.\n"},
            attempts=[],
        )

        art = build_argument(ctx)

        self.assertEqual(art["qids"], [])
        self.assertEqual(art["forEvidence"], [])
        self.assertIn("no saved attempts", art["honestNote"].lower())

    def test_argument_does_not_use_attempted_rows_as_deciders(self):
        ctx = self.ctx(
            goal="Challenge your memory that I am weak in rotation",
            memory_files={"study.md": "- Student is weak in rotation.\n"},
            attempts=[
                make_attempt("ROT-1", correct=False, topic="Rotation"),
            ],
            rows=[
                {"qid": "ROT-1", "chapter": "Rotational Motion", "topic": "Rotation"},
                {"qid": "ROT-2", "chapter": "Rotational Motion", "topic": "Rotation"},
            ],
        )

        art = build_argument(ctx)

        self.assertEqual(art["decidingQids"], ["ROT-2"])
        self.assertIn("ROT-2", art["qids"])
        self.assertNotIn("ROT-1", art["decidingQids"])


if __name__ == "__main__":
    unittest.main()


"""Contract tests for round-four Studio kinds. Stubbed model + bank,
no index.db, no cloud. Mirrors tests/test_studio_agent.py patterns."""

import sys
import types
import unittest
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import studio_kinds, studio_round4  # noqa: E402


class _FakeJob:
    def __init__(self, deps):
        self.deps = deps
        self.goal = "round4"
        self.steps = []

    def _step(self, sid, status, msg, activity=None):
        self.steps.append({"id": sid, "status": status, "msg": msg})


class _FakeCtx:
    def __init__(self, deps, spec, rows, passages=None, memory_files=None):
        self.job = _FakeJob(deps)
        self.spec = spec
        self.rows = rows
        self.passages = passages or []
        self.recall = None
        self.memory_text = ""
        self.memory_files = memory_files or {}
        self.doc = None
        self.episodes = []
        self.pool = len(rows)

    def clean(self, v, limit=4000):
        if v is None:
            return ""
        s = str(v).strip()
        return s[:limit]

    def reason_for(self, row):
        y = row.get("year")
        return f"{row.get('exam', 'PYQ')} {y}" if y else "from the bank"

    def check_episodes(self, episodes):
        for ep in episodes:
            assert isinstance(ep.get("id"), str) and ep["id"]
            assert isinstance(ep.get("title"), str) and ep["title"]
            assert isinstance(ep.get("question"), str) and ep["question"]
            assert "answer" in ep
            ep["checked"] = True


CHAPTER = {"id": "rotational-motion", "name": "Rotational Motion",
           "subject": "physics", "count": 30}


def _rows(n=6):
    return [{"qid": f"rot-{i:02d}", "exam": "JEE Main", "year": 2024,
             "subject": "physics", "chapterId": "rotational-motion",
             "chapter": "Rotational Motion", "topicId": "rolling",
             "topic": "Rolling", "answer": "C",
             "stemText": "A ring rolls without slipping…"}
            for i in range(1, n + 1)]


def _wrong(qid, correct=False, topic="Rolling", days="2026-12-09"):
    return {"qid": qid, "is_correct": correct, "chapter_id": "rotational-motion",
            "chapter": "Rotational Motion", "topic_id": "rolling",
            "topic": topic, "checked_at": f"{days}T10:00:00Z",
            "subject": "physics", "exam": "JEE Main", "year": 2024,
            "time_spent_ms": 90000}


def _deps(attempts=None, model=None, passages=None, due=None):
    return types.SimpleNamespace(
        chat=model,
        get_meta=lambda: {"chapterDetails": [CHAPTER]},
        get_question=lambda qid: {"qid": qid, "stemText": "A ring rolls…",
                                  "answer": "C", "topic": "Rolling"},
        get_attempts=(lambda: attempts),
        get_traps=lambda c, s: [],
        find_similar=lambda t, k: _rows(k),
        due_cards=(lambda: due) if due is not None else None,
        today=lambda: datetime(2026, 12, 10),
        account_id="acct-1",
    )


def _ctx(deps, passages=None, memory_files=None, chapter=CHAPTER):
    spec = {"kind": "x", "topic": "Rolling", "chapter": chapter["name"],
            "subject": chapter["subject"], "_chapter": chapter, "count": 4}
    return _FakeCtx(deps, spec, _rows(), passages=passages,
                    memory_files=memory_files)


# ---- patch studio_kinds helpers the builders lean on -----------------------

_ORIG = {}
def setUpModule():
    for _n in ("attempts_for", "_in_scope", "_where", "_words",
               "traps_for", "_match_trap", "_question",
               "_repair_rows", "_model_json"):
        _ORIG[_n] = getattr(studio_kinds, _n)
    studio_kinds.attempts_for = lambda ctx: (
        None if ctx.job.deps.get_attempts() is None else
        [studio_kinds.normalise_attempt(r)
         for r in ctx.job.deps.get_attempts()])
    studio_kinds._in_scope = lambda ctx, a: True
    studio_kinds._where = lambda ctx: "Rolling"
    studio_kinds._words = lambda s: set(str(s or "").lower().split())
    studio_kinds.traps_for = lambda ctx, c, s: []
    studio_kinds._match_trap = lambda traps, hay, seen: None
    studio_kinds._question = lambda ctx, qid: ctx.job.deps.get_question(qid)
    studio_kinds._repair_rows = lambda ctx, excl, words, count=5: [
        r for r in ctx.rows if r["qid"] not in excl][:count]
    studio_kinds._model_json = lambda ctx, prompt: {}


# ============================================================================

class MemoryPruner(unittest.TestCase):
    def test_empty_when_no_memory(self):
        art = studio_round4.build_memory_pruner(_ctx(_deps(attempts=[])))
        self.assertEqual(art["proposals"], [])
        self.assertIn("haven't written", art["honestNote"].lower())

    def test_flags_changing_number(self):
        files = {"study.md": "- You have solved 212 PYQs in rotation."}
        art = studio_round4.build_memory_pruner(
            _ctx(_deps(attempts=[]), memory_files=files))
        ops = [p["op"] for p in art["proposals"]]
        self.assertIn("number", ops)

    def test_flags_contradiction_with_evidence(self):
        files = {"study.md": "- weak in rolling, keeps failing."}
        attempts = [_wrong(f"rot-{i:02d}", correct=True) for i in range(1, 7)]
        art = studio_round4.build_memory_pruner(
            _ctx(_deps(attempts=attempts), memory_files=files))
        rew = [p for p in art["proposals"] if p["op"] == "rewrite"]
        self.assertTrue(rew)
        self.assertTrue(all(q.startswith("rot-") for q in rew[0]["evidence"]))

    def test_never_auto_applies(self):
        files = {"study.md": "- weak in rolling\n- weak in rolling"}
        art = studio_round4.build_memory_pruner(
            _ctx(_deps(attempts=[]), memory_files=files))
        # duplicate flagged as remove, but artefact only PROPOSES
        self.assertTrue(any(p["op"] == "remove" for p in art["proposals"]))
        self.assertIn("approve", art["honestNote"].lower())


class Overnight(unittest.TestCase):
    def test_queue_from_wrongs(self):
        attempts = [_wrong("rot-03"), _wrong("rot-04")]
        art = studio_round4.build_overnight(_ctx(_deps(attempts=attempts)))
        self.assertTrue(art["queue"])
        self.assertTrue(art["dawnNote"])
        self.assertIn("nothing runs", art["honestNote"].lower())

    def test_honest_when_unavailable(self):
        art = studio_round4.build_overnight(_ctx(_deps(attempts=None)))
        self.assertIn("signed in", art["honestNote"].lower())

    def test_qids_are_real(self):
        attempts = [_wrong("rot-03")]
        art = studio_round4.build_overnight(_ctx(_deps(attempts=attempts)))
        for qid in art["qids"]:
            self.assertTrue(qid.startswith("rot-"))


class PageBoard(unittest.TestCase):
    def test_builds_episode_from_passage(self):
        passages = [{"text": "Rolling on an incline: v_contact = 0…",
                     "file": "Circular Rolling notes", "page": 7, "score": 9}]
        art = studio_round4.build_page_board(_ctx(_deps(), passages=passages))
        self.assertEqual(len(art["episodes"]), 1)
        self.assertTrue(art["episodes"][0].get("checked"))
        self.assertTrue(art["citations"])
        self.assertIn("p.7", art["citations"][0])
        for qid in art["qids"]:
            self.assertTrue(qid.startswith("rot-"))

    def test_honest_when_page_missing(self):
        art = studio_round4.build_page_board(_ctx(_deps(), passages=[]))
        self.assertEqual(art["episodes"], [])
        self.assertIn("couldn't find", art["honestNote"].lower())

    def test_picks_requested_page_number(self):
        passages = [{"text": "p5 text", "file": "N", "page": 5},
                    {"text": "p7 text wanted", "file": "N", "page": 7}]
        ctx = _ctx(_deps(), passages=passages)
        ctx.spec["page"] = 7
        art = studio_round4.build_page_board(ctx)
        self.assertIn("p.7", art["citations"][0])


class DetourReel(unittest.TestCase):
    def test_clusters_wrongs_by_topic(self):
        attempts = [_wrong("rot-01"), _wrong("rot-02"),
                    _wrong("am-01", topic="Amines")]
        art = studio_round4.build_detour_reel(_ctx(_deps(attempts=attempts)))
        topics = {c["topic"] for c in art["reelClusters"]}
        self.assertIn("Rolling", topics)
        self.assertEqual(len(art["episodes"]), len(art["reelClusters"]))
        self.assertTrue(all(e.get("checked") for e in art["episodes"]))

    def test_cap_episodes(self):
        attempts = [_wrong(f"q-{i}", topic=f"T{i}") for i in range(10)]
        art = studio_round4.build_detour_reel(_ctx(_deps(attempts=attempts)))
        self.assertLessEqual(len(art["episodes"]), 6)

    def test_honest_empty(self):
        art = studio_round4.build_detour_reel(_ctx(_deps(attempts=None)))
        self.assertEqual(art["episodes"], [])
        self.assertIn("signed in", art["honestNote"].lower())

    def test_no_wrong_in_scope(self):
        art = studio_round4.build_detour_reel(
            _ctx(_deps(attempts=[_wrong("rot-01", correct=True)])))
        self.assertEqual(art["episodes"], [])
        self.assertIn("no wrong attempts", art["honestNote"].lower())


if __name__ == "__main__":
    unittest.main()


def tearDownModule():
    for _n, _v in _ORIG.items():
        setattr(studio_kinds, _n, _v)
