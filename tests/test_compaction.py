"""Compaction (context-side only) + lifted reading caps.

Pins Suyash's 2026-12-09 orders:
- The teacher's reading caps are lifted: config top_k 200, passages at
  FULL text, diagrams up to the configured ceiling (300, not 6) —
  admitted until the active model's input budget fills
  (jeeguru.llm.limits).
- Compaction changes only what is SENT to the model. The stored chat
  is never touched: assemble_history must not mutate the history it is
  given, and the brief is a derived cache (browser-owned on device;
  server-side only as a safety net for brief-less requests).
- Anti-double-compaction: when a browser brief is present, the server
  never squeezes the covered turns again — it may only trim the newer
  tail, oldest-first, and the brief text passes through untouched.
- Failure safety: if the fold call fails, the ask still goes out with
  the most recent turns that fit.
"""
import copy
import sqlite3
import tempfile
import unittest
import unittest.mock
from pathlib import Path

from jeeguru import compaction, config, retrieve, webapp


def _turns(n_pairs, chars=300):
    out = []
    for i in range(n_pairs):
        out.append({"role": "user", "content": f"question {i} " + "q" * chars})
        out.append({"role": "assistant",
                    "content": f"answer {i} " + "a" * chars})
    return out


CFG = {
    "history_recent_messages": 6,
    "history_compact_min_chars": 2000,
    "history_brief_max_chars": 2400,
    "history_sent_max_chars": 30000,
}


class FoldTests(unittest.TestCase):
    def test_fold_prompt_carries_turns_and_preservation_rules(self):
        seen = {}

        def stub_chat(messages, temperature=0.0, max_tokens=0):
            seen["messages"] = messages
            return ("## Topics covered\n- thermodynamics\n\n"
                    "## Pinned (verbatim)\n- W = nRT ln(V2/V1)\n")

        brief, pinned = compaction.fold_brief(
            "", [], _turns(3), stub_chat, CFG)
        prompt = seen["messages"][-1]["content"]
        self.assertIn("question 0", prompt)
        self.assertIn("answer 2", prompt)
        self.assertIn("What the student got wrong", prompt)
        self.assertIn("word-for-word", prompt)
        self.assertIn("thermodynamics", brief)
        self.assertEqual(pinned, ["W = nRT ln(V2/V1)"])

    def test_pinned_items_survive_a_fold_that_drops_them(self):
        def stub_chat(messages, temperature=0.0, max_tokens=0):
            return "## Topics covered\n- rotation\n"  # no pinned section

        brief, pinned = compaction.fold_brief(
            "## Topics covered\n- thermo\n\n"
            "## Pinned (verbatim)\n- E = mc^2\n",
            ["E = mc^2"], _turns(2), stub_chat, CFG)
        self.assertIn("E = mc^2", pinned)
        self.assertIn("E = mc^2", brief)  # re-appended verbatim by code

    def test_fold_failure_raises_so_the_route_can_answer_honestly(self):
        def bad_chat(messages, temperature=0.0, max_tokens=0):
            raise RuntimeError("lane down")

        with self.assertRaises(RuntimeError):
            compaction.fold_brief("", [], _turns(2), bad_chat, CFG)


class AssembleTests(unittest.TestCase):
    def test_short_history_goes_verbatim(self):
        hist = _turns(2)
        msgs, meta = compaction.assemble_history(hist, CFG)
        self.assertEqual([m["content"] for m in msgs],
                         [h["content"] for h in hist])
        self.assertEqual(meta["owner"], "none")
        self.assertFalse(meta["compacted"])

    def test_browser_brief_is_never_resqueezed(self):
        brief = ("## Topics covered\n- electrostatics\n\n"
                 "## Pinned (verbatim)\n- F = kq1q2/r^2\n")
        tail = _turns(40, chars=900)  # way over the sent ceiling
        snapshot = copy.deepcopy(tail)
        msgs, meta = compaction.assemble_history(
            tail, CFG, brief=brief, pinned=["F = kq1q2/r^2"],
            chat=None)
        self.assertEqual(meta["owner"], "browser")
        # The brief text passes through verbatim (behind the fixed
        # intro line) — never re-summarised or re-worded server-side.
        joined = "\n".join(m["content"] for m in msgs)
        self.assertIn(brief.strip(), joined)
        # The tail was trimmed oldest-first to the ceiling: the newest
        # turn survives, the oldest does not.
        self.assertIn("question 39", joined)
        self.assertNotIn("question 0 q", joined)
        tail_total = sum(len(m["content"]) for m in msgs[2:])
        self.assertLessEqual(tail_total, CFG["history_sent_max_chars"])
        # The caller's history object is untouched.
        self.assertEqual(tail, snapshot)

    def test_server_fold_when_no_brief_and_over_ceiling(self):
        hist = _turns(30, chars=1200)
        snapshot = copy.deepcopy(hist)

        def stub_chat(messages, temperature=0.0, max_tokens=0):
            return ("## Topics covered\n- optics\n\n"
                    "## Pinned (verbatim)\n- 1/f = 1/v + 1/u\n")

        msgs, meta = compaction.assemble_history(hist, CFG, chat=stub_chat)
        self.assertEqual(meta["owner"], "server")
        self.assertTrue(meta["compacted"])
        joined = "\n".join(m["content"] for m in msgs)
        self.assertIn("optics", joined)
        self.assertIn("question 29", joined)  # newest verbatim
        self.assertNotIn("question 0", joined)  # oldest folded away
        self.assertEqual(hist, snapshot)  # stored chat untouched

    def test_lane_failure_falls_back_to_recent_turns(self):
        hist = _turns(30, chars=1200)

        def bad_chat(messages, temperature=0.0, max_tokens=0):
            raise RuntimeError("429")

        msgs, meta = compaction.assemble_history(hist, CFG, chat=bad_chat)
        self.assertEqual(meta["owner"], "fallback")
        joined = "\n".join(m["content"] for m in msgs)
        self.assertIn("question 29", joined)
        total = sum(len(m["content"]) for m in msgs)
        self.assertLessEqual(total, CFG["history_sent_max_chars"])


class BuildMessagesIntegrationTests(unittest.TestCase):
    def test_brief_reaches_the_teach_prompt(self):
        brief = "## Topics covered\n- electrostatics\n"
        msgs = webapp.build_messages(
            "next question", _turns(2), {}, "", [],
            history_brief=brief, history_pinned=["F = kq1q2/r^2"])
        joined = "\n".join(m["content"] for m in msgs)
        self.assertIn("electrostatics", joined)
        self.assertIn("F = kq1q2/r^2", joined)
        self.assertIn("question 1", joined)

    def test_history_messages_are_no_longer_cut_at_4000(self):
        long_answer = "x" * 6000
        hist = [{"role": "user", "content": "q"},
                {"role": "assistant", "content": long_answer}]
        msgs = webapp.build_messages("next", hist, {}, "", [])
        self.assertIn(long_answer,
                      [m["content"] for m in msgs])


class LiftedCapsTests(unittest.TestCase):
    def test_config_defaults(self):
        # Suyash's ceilings (2026-12-09): 200 passages, 300 diagrams —
        # admitted until the active model's input budget fills
        # (jeeguru.llm.limits), never beyond its window.
        d = config.DEFAULTS
        self.assertEqual(d["top_k"], 200)
        self.assertEqual(d["diagram_limit"], 300)

    def test_passage_reaches_context_at_full_text(self):
        marker = "MARKER_AT_2000"
        text = "a" * 1990 + marker + "b" * 400  # > the old 1,200 trim
        hit = {"file": "f.pdf", "topic": "t", "page": 3, "text": text,
               "score": 1.0}
        ctx = webapp.context_from_passages("q", [hit])
        self.assertIn(marker, ctx)
        self.assertIn(text, ctx)

    def test_build_context_full_text_by_default(self):
        hit = {"file": "f.pdf", "topic": "t", "page": 1,
               "text": "z" * 5000, "score": 1.0}
        self.assertIn("z" * 5000, retrieve.build_context([hit]))

    def test_diagrams_beyond_six_up_to_the_ceiling(self):
        with tempfile.TemporaryDirectory() as td:
            db = Path(td) / "index.db"
            conn = sqlite3.connect(db)
            conn.execute(
                "CREATE TABLE diagrams (file TEXT, page INTEGER, "
                "path TEXT)")
            # Stored pages are 0-based in the index; hits are 1-based.
            rows = [("f.pdf", p - 1, f"diagrams/img{p}.png")
                    for p in range(1, 31)]
            conn.executemany("INSERT INTO diagrams VALUES (?,?,?)", rows)
            conn.commit()
            conn.close()
            hits = [{"file": "f.pdf", "page": p} for p in range(1, 31)]
            real_connect = sqlite3.connect

            def fake_connect():
                con = real_connect(db)
                con.row_factory = sqlite3.Row
                return con

            with unittest.mock.patch.object(retrieve, "connect",
                                            fake_connect):
                diags = retrieve.diagrams_for(hits)
            self.assertGreater(len(diags), 6)   # the old cap
            # The ceiling is now 300 (Suyash, 2026-12-09), so all 30
            # fixture diagrams come through — the ceiling no longer
            # binds below it.
            self.assertEqual(len(diags), 30)


if __name__ == "__main__":
    unittest.main()
