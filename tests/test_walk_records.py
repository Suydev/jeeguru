"""Walk-memory tests (walk_records.py + its ask/compaction wiring).

The record is the teacher's memory of a guided walk: what the student
picked at each your-turn gate, where they got stuck, whether they
finished. These tests pin:

* validation — a record without its id or its question is refused;
  malformed gates/detours are dropped individually, the record kept;
  numbers are clamped to their ranges; the outcome is derived from
  reached_end server-side, never trusted from the client;
* the compact context form — gate facts (wrong-then-right, first-try,
  hints), detour facts, and the abandoned wording all appear; the
  block is hard-capped;
* same-question matching — exact normalised match, containment only
  for real-length questions;
* context_for against a fake connection (no database);
* build_messages — the walk block lands in the assembled messages and
  the supplied history object is NOT mutated (the stored chat must
  stay untouched);
* compaction — the fold prompt preserves walk facts and a walk stuck
  point stays pinned across a fold;
* invisibility — no user-facing string in web/src carries mechanism
  language (brief / compact / token / context window / walk record).
  This is the automated gate for Suyash's rule that mechanism stays
  invisible; a failure means a human checks whether the flagged
  string can actually reach the screen.
"""
import copy
import re
import unittest
from pathlib import Path

import walk_records
from jeeguru import compaction


GOOD_RECORD = {
    "recordId": "wr-test-1",
    "walkKey": "wk-abc",
    "chatId": "chat-1",
    "qid": "q-100",
    "questionText": "A block of mass 2 kg slides down an incline of 30 degrees.",
    "reachedEnd": False,
    "furthestPct": 62,
    "lastStep": "Resolving the weight",
    "secondsWatched": 145,
    "gates": [
        {"askId": "s2-ask", "step": "Resolving the weight",
         "prompt": "Component of weight along the incline?",
         "options": ["mg sin 30", "mg cos 30", "mg tan 30"],
         "correctText": "mg sin 30",
         "picked": ["mg cos 30", "mg sin 30"],
         "results": ["Incorrect", "Correct"],
         "firstTryCorrect": False, "hints": 1},
        {"askId": "s4-ask", "step": "Friction direction",
         "prompt": "Which way does friction act?",
         "options": ["Up the incline", "Down the incline"],
         "correctText": "Up the incline",
         "picked": ["Up the incline"], "results": ["Correct"],
         "firstTryCorrect": True, "hints": 0},
    ],
    "detours": [{"step": "Resolving the weight",
                 "title": "Weight components, slowly", "opens": 2}],
    "startedAt": "2026-12-09T10:00:00Z",
    "endedAt": "2026-12-09T10:03:00Z",
}


class ParamsTests(unittest.TestCase):
    def test_good_record(self):
        p = walk_records._params("acct-1", GOOD_RECORD)
        self.assertIsNotNone(p)
        self.assertEqual(p["outcome"], "abandoned")  # reachedEnd False
        self.assertEqual(p["account_id"], "acct-1")
        self.assertEqual(p["chat_id"], "chat-1")
        self.assertEqual(p["qid"], "q-100")
        self.assertEqual(len(p["gates"].obj), 2)
        self.assertEqual(len(p["detours"].obj), 1)
        self.assertIn("block of mass 2 kg", p["question_norm"])

    def test_finished_outcome_derived(self):
        rec = dict(GOOD_RECORD, reachedEnd=True)
        p = walk_records._params("acct-1", rec)
        self.assertEqual(p["outcome"], "finished")
        self.assertTrue(p["reached_end"])

    def test_missing_id_or_question_refused(self):
        self.assertIsNone(walk_records._params(
            "a", dict(GOOD_RECORD, recordId="")))
        self.assertIsNone(walk_records._params(
            "a", dict(GOOD_RECORD, questionText="  ")))
        self.assertIsNone(walk_records._params("a", {}))

    def test_malformed_entries_dropped_record_kept(self):
        rec = dict(GOOD_RECORD, gates=[{"nope": 1}, "junk",
                                       GOOD_RECORD["gates"][0]],
                   detours=[{"step": "x"}, 42, GOOD_RECORD["detours"][0]])
        p = walk_records._params("a", rec)
        self.assertIsNotNone(p)
        self.assertEqual(len(p["gates"].obj), 1)
        self.assertEqual(len(p["detours"].obj), 1)

    def test_numbers_clamped(self):
        rec = dict(GOOD_RECORD, furthestPct=900, secondsWatched=-5,
                   gates=[dict(GOOD_RECORD["gates"][0], hints=99)])
        p = walk_records._params("a", rec)
        self.assertEqual(p["furthest_pct"], 100)
        self.assertEqual(p["seconds_watched"], 0)
        self.assertEqual(p["gates"].obj[0]["hints"], 20)


class FormatContextTests(unittest.TestCase):
    ROW = {
        "id": "wr-test-1", "question_text": GOOD_RECORD["questionText"],
        "reached_end": False, "furthest_pct": 62,
        "last_step": "Resolving the weight", "seconds_watched": 145,
        "gates": GOOD_RECORD["gates"], "detours": GOOD_RECORD["detours"],
    }

    def test_gate_and_detour_facts_present(self):
        text = walk_records.format_context([self.ROW])
        self.assertIn("left this walk", text)                 # abandoned
        self.assertIn("62% through", text)
        self.assertIn("first picked 'mg cos 30' (wrong)", text)
        self.assertIn("then 'mg sin 30' (right)", text)
        self.assertIn("right on the first try", text)
        self.assertIn("1 of 2 gates right on the first try", text)
        self.assertIn("Weight components, slowly", text)      # the detour
        self.assertIn("Stuck:", text)

    def test_finished_wording(self):
        row = dict(self.ROW, reached_end=True)
        self.assertIn("finished this walk",
                      walk_records.format_context([row]))

    def test_unanswered_gate_line(self):
        gate = dict(GOOD_RECORD["gates"][0], picked=[], results=[])
        text = walk_records.format_context([dict(self.ROW, gates=[gate])])
        self.assertIn("did not answer", text)

    def test_block_is_capped(self):
        rows = [dict(self.ROW, id=f"wr-{i}") for i in range(6)]
        text = walk_records.format_context(rows)
        self.assertLessEqual(len(text), 1600)


class MatchTests(unittest.TestCase):
    def test_exact_match(self):
        norm = walk_records._norm("A block of mass 2 kg slides down!")
        self.assertTrue(walk_records._text_matches(norm, {norm}))

    def test_containment_needs_real_length(self):
        long_q = walk_records._norm(
            "A block of mass 2 kg slides down an incline of 30 degrees "
            "find the acceleration of the block")
        short_q = walk_records._norm("find the acceleration")
        self.assertTrue(walk_records._text_matches(long_q, {long_q[:80]}))
        self.assertFalse(walk_records._text_matches(short_q, {long_q}))

    def test_no_match(self):
        self.assertFalse(walk_records._text_matches(
            walk_records._norm("What is torque?"),
            {walk_records._norm("Explain Gauss law for a sphere")}))


class FakeCursor:
    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return self._rows


class FakeCon:
    """Stands in for the psycopg connection: answers by SQL shape."""

    def __init__(self, by_chat, by_qid, recent):
        self.by_chat, self.by_qid, self.recent = by_chat, by_qid, recent

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        if "chat_id = %s" in sql:
            return FakeCursor(self.by_chat)
        if "qid = ANY" in sql:
            return FakeCursor(self.by_qid)
        return FakeCursor(self.recent)


class ContextForTests(unittest.TestCase):
    ROW = dict(FormatContextTests.ROW,
               question_norm=walk_records._norm(GOOD_RECORD["questionText"]),
               ended_at="2026-12-09T10:03:00Z", created_at="2026-12-09T10:03:00Z")

    def _run(self, fake, **kw):
        orig = walk_records.cloud_store.connect
        walk_records.cloud_store.connect = lambda: fake
        try:
            return walk_records.context_for("acct-1", **kw)
        finally:
            walk_records.cloud_store.connect = orig

    def test_chat_match(self):
        fake = FakeCon([self.ROW], [], [])
        out = self._run(fake, chat_id="chat-1")
        self.assertIn("mg cos 30", out)

    def test_qid_match(self):
        fake = FakeCon([], [self.ROW], [])
        out = self._run(fake, qids=["q-100"])
        self.assertIn("mg cos 30", out)

    def test_text_match_via_recent_scan(self):
        fake = FakeCon([], [], [self.ROW])
        out = self._run(fake, question=GOOD_RECORD["questionText"])
        self.assertIn("mg cos 30", out)

    def test_no_match_no_context(self):
        fake = FakeCon([], [], [self.ROW])
        out = self._run(fake, question="Explain the photoelectric effect "
                                        "with Einstein's equation in detail")
        self.assertEqual(out, "")


class RecordGuardTests(unittest.TestCase):
    """The walk_records upsert must never overwrite another account's
    row: the ON CONFLICT branch is guarded by account_id, exactly like
    sync.py's upserts. A record id is client-chosen, so without the
    guard one account could clobber another's walk memory by reusing
    its id. (Behaviour proof is the staging two-account drive; this
    pins the guard in the SQL and the caller's account in the params.)"""

    def test_upsert_guards_on_account_id(self):
        self.assertIn("walk_records.account_id = EXCLUDED.account_id",
                      walk_records._UPSERT)

    def test_record_passes_the_callers_account_id(self):
        seen = {}

        class RecCon:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def execute(self, sql, params=None):
                seen["sql"] = sql
                seen["params"] = params

                class Cur:
                    def fetchone(self):
                        return {"id": "wr-test-1"}

                return Cur()

        orig = walk_records.cloud_store.connect
        walk_records.cloud_store.connect = lambda: RecCon()
        try:
            out = walk_records.record("acct-9", dict(GOOD_RECORD))
        finally:
            walk_records.cloud_store.connect = orig
        self.assertEqual(out, {"ok": True, "stored": 1})
        self.assertEqual(seen["params"]["account_id"], "acct-9")
        self.assertIn("walk_records.account_id = EXCLUDED.account_id",
                      seen["sql"])


class BuildMessagesTests(unittest.TestCase):
    def test_walk_block_present_and_history_untouched(self):
        from jeeguru import webapp
        history = [{"role": "user", "content": "hi"},
                   {"role": "assistant", "content": "hello"}]
        before = copy.deepcopy(history)
        walk_text = walk_records.format_context([FormatContextTests.ROW])
        messages = webapp.build_messages(
            "what did I get wrong in that problem we solved?", history,
            {}, "NOTES", [], walk_context=walk_text)
        joined = "\n".join(m.get("content", "") for m in messages)
        self.assertIn("GUIDED WALK MEMORY", joined)
        self.assertIn("mg cos 30", joined)          # the gate fact
        self.assertIn("Weight components, slowly", joined)  # stuck fact
        self.assertEqual(history, before)           # stored chat untouched

    def test_no_walk_context_no_block(self):
        from jeeguru import webapp
        messages = webapp.build_messages("q", [], {}, "NOTES", [])
        joined = "\n".join(m.get("content", "") for m in messages)
        self.assertNotIn("GUIDED WALK MEMORY", joined)


class CompactionWalkTests(unittest.TestCase):
    def test_fold_prompt_preserves_walk_facts(self):
        prompt = compaction._FOLD_PROMPT
        self.assertIn("guided walk", prompt)
        self.assertIn("stuck point", prompt)

    def test_stuck_point_line_survives_a_fold(self):
        # A walk stuck point the teacher used in an answer is pinned by
        # the answer turn; the pinned union must carry it through a
        # fold untouched (compaction._parse_fold keeps union semantics).
        old_pinned = ["Stuck in the walk: resolving weight into components"]
        # Current-head API (adapted call, same assertion): parse_brief
        # splits the fold reply; _union_pinned carries the old pinned
        # list across the fold untouched.
        folded_brief, reply_pinned = compaction.parse_brief(
            "Topics covered:\n- Inclined planes\n\nFormulas and results "
            "established:\n- a = g sin(theta)\n\nWhat the student got "
            "wrong:\n- Picked mg cos(theta) at the walk's second gate\n\n"
            "What was assigned or practised:\n- The guided walk of the "
            "2 kg block question\n\nOpen threads:\n- Friction next\n\n"
            "Pinned (verbatim):\n- a = g sin(theta)")
        folded_pinned = compaction._union_pinned(old_pinned, reply_pinned)
        self.assertIn("Stuck in the walk: resolving weight into components",
                      folded_pinned)
        self.assertIn("mg cos(theta)", folded_brief)


# --- invisibility gate -------------------------------------------------------
# Mechanism words that must never reach a student's screen. The scan
# covers quoted string literals and JSX text only — identifiers, wire
# keys and comments are code, not UI. The allowlist names the few
# places a banned word legitimately appears inside a string that is
# never rendered (storage keys, internal markers).
BANNED = re.compile(
    r"\b(brief|briefs|compact|compaction|compacted|token|tokens|"
    r"context window|walk record|walk records)\b", re.IGNORECASE)

ALLOWLIST = {
    # IndexedDB store name / localStorage-style keys: never rendered.
    "web/src/lib/chatBrief.ts",
    "web/src/lib/briefStore.ts",
}

STRING_OR_TEXT = re.compile(
    r"'(?:[^'\\\n]|\\.)*'|\"(?:[^\"\\\n]|\\.)*\"|`(?:[^`\\]|\\.)*`|>\s*[^<>{}\n][^<>{}]*<")


class InvisibilityTests(unittest.TestCase):
    def test_no_mechanism_words_in_ui_strings(self):
        web_src = Path(__file__).resolve().parents[1] / "web" / "src"
        if not web_src.is_dir():
            self.skipTest("web source not present in this checkout")
        offenders = []
        for path in sorted(web_src.rglob("*.tsx")) + sorted(web_src.rglob("*.ts")):
            rel = path.relative_to(web_src.parents[1]).as_posix()
            if rel in ALLOWLIST:
                continue
            source = path.read_text(encoding="utf-8", errors="ignore")
            source = re.sub(r"/\*.*?\*/", "", source, flags=re.S)
            for match in STRING_OR_TEXT.finditer(source):
                hit = BANNED.search(match.group(0))
                if hit:
                    offenders.append(f"{rel}: …{match.group(0)[:80]}…")
        self.assertEqual(offenders, [],
                         "mechanism language in a UI string: "
                         + "; ".join(offenders[:10]))

    def test_walk_recorder_never_touches_the_error_log(self):
        web_src = Path(__file__).resolve().parents[1] / "web" / "src"
        recorder = web_src / "lib" / "walkRecord.ts"
        if not recorder.is_file():
            self.skipTest("recorder not present in this checkout")
        self.assertNotIn("errorLog", recorder.read_text(encoding="utf-8"))
        self.assertNotIn("recordModelError",
                         recorder.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
