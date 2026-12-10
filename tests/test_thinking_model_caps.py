"""Model-derived token budgets — regression gate for the silent agent death.

A reasoning-heavy model spends part of its output budget on hidden
reasoning BEFORE any visible text exists. With fixed small caps
(planner 400, re-plan 400, follow-up rewrite 220, walk chunks
1800/4096 — and config.json's llm_max_tokens 512 on the teach path)
the budget was gone before a single plan/walk character was produced:
the provider returned nothing, the manager raised "no provider
produced output", the agent loop caught it quietly, and every ask
silently dropped to the plain fallback path — no error anywhere.
Proven live on meta/muse-ember-1.1:free (planner at 400 -> the exact
failure; the same call at 8000 -> a clean plan in seconds).

The fix is derivation, not a bigger fixed number (Suyash, 2026-12-09:
"no cap on tokens — as per the context window it's treated"): every
budget now comes from jeeguru.llm.limits — the ACTIVE model's own
maximum output, or its window minus the call's input. The stubs below
behave like that reasoning model: any call whose cap fits inside the
hidden-reasoning budget produces NO output (the manager's raise is
mirrored); a derived budget answers normally. The real code paths must
survive the stub, and the caps they pass must be seen to be the
derived values.
"""
import inspect
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru import advanced_retrieve, agent_teacher, llm, walk, webapp  # noqa: E402
from jeeguru.llm import limits  # noqa: E402

# Hidden reasoning the stub burns before it can emit anything.
REASONING_BUDGET = 2000

# The CRAG grader is an LLM call in production; the planner tests pin
# it to UNASSESSED (in setUp, restored in tearDown) so the loop's own
# logic decides satisfaction — the same pin as the v2 stub gate.
def _pin_crag():
    orig = advanced_retrieve.crag_grade_passages
    advanced_retrieve.crag_grade_passages = (  # noqa: E731
        lambda q, passages, cfg: {"label": "UNASSESSED", "grades": [],
                                  "should_rewrite": False})
    return orig

PLAN_JSON = json.dumps({
    "need": "gather",
    "steps": [{"tool": "search_notes", "args": {"query": "torque disc"}}]})

_GATE = {'id': 'g', 'type': 'your-turn', 'prompt': 'Pick one?',
         'options': ['a', 'b'], 'correctIndex': 0}
WALK_JSON = json.dumps({
    'reading': {'lines': [{'id': 'r1', 'role': 'given', 'text': 'given data'},
                          {'id': 'r2', 'role': 'find', 'text': 'find this'}]},
    'steps': [{'id': 's1', 'lines': [{'role': 'given', 'text': 'a'}],
               'gate': dict(_GATE, id='g1')},
              {'id': 's2', 'lines': [{'role': 'derivation', 'text': 'b'}],
               'gate': dict(_GATE, id='g2')}]})

PASSAGES = [{'file': 'N.pdf', 'page': i, 'text': 'x' * 2000}
            for i in range(1, 11)]


def _notes_hit(name, args, timeout_s=8):
    if name == "search_notes":
        return {"ok": True, "passages": [
            {"file": "N.pdf", "page": 1, "text": "Torque is I alpha."}]}
    return {"ok": True}


class PlannerCapTests(unittest.TestCase):
    def setUp(self):
        self._orig_crag = _pin_crag()
        self.addCleanup(setattr, advanced_retrieve, "crag_grade_passages",
                        self._orig_crag)

    def _run(self, chat):
        orig = agent_teacher.tools.execute
        orig_diagrams = agent_teacher.retrieve.diagrams_for
        agent_teacher.tools.execute = _notes_hit
        # No index DB in the test tree; diagram lookup is not what is
        # under test here.
        agent_teacher.retrieve.diagrams_for = lambda passages: []
        try:
            events = []
            res = agent_teacher.run_agent(
                "Explain torque for a disc rotating about a fixed axis",
                {}, chat,
                on_event=lambda ev, data: events.append((ev, data)))
            return res, events
        finally:
            agent_teacher.tools.execute = orig
            agent_teacher.retrieve.diagrams_for = orig_diagrams

    def test_planner_survives_a_thinking_model(self):
        calls = []

        def thinking_chat(messages, temperature=0.0, max_tokens=None):
            calls.append((messages, max_tokens))
            if (max_tokens or 0) <= REASONING_BUDGET:
                # What the provider/manager pair did on the real lane:
                # reasoning ate the budget, no output was produced.
                raise RuntimeError("no provider produced output")
            return PLAN_JSON

        res, events = self._run(thinking_chat)
        self.assertIsNotNone(res, "agent died silently on a thinking model")
        # The cap the planner passed is the DERIVED budget for its own
        # messages — not a fixed constant.
        self.assertEqual(calls[0][1],
                         agent_teacher.plan_max_tokens({}, calls[0][0]))
        self.assertGreater(calls[0][1], REASONING_BUDGET)
        plan_events = [d for ev, d in events if ev == "agent_plan"]
        self.assertTrue(plan_events)
        self.assertEqual(plan_events[0].get("source"), "model")

    def test_old_cap_reproduces_the_silent_death(self):
        # Control: clamp the cap to the old 400 and the same stub kills
        # the agent exactly as production did (run_agent returns None).
        def clamped_chat(messages, temperature=0.0, max_tokens=None):
            if 400 <= REASONING_BUDGET:
                raise RuntimeError("no provider produced output")
            return PLAN_JSON

        res, _ = self._run(clamped_chat)
        self.assertIsNone(res)


class RewriteCapTests(unittest.TestCase):
    def test_followup_rewrite_survives_a_thinking_model(self):
        calls = []
        orig = webapp._agent_chat

        def fake_agent_chat(cfg):
            def chat(messages, temperature=0.0, max_tokens=None):
                if max_tokens is None:
                    max_tokens = webapp._agent_max_tokens(cfg, messages)
                calls.append((messages, max_tokens))
                if (max_tokens or 0) <= REASONING_BUDGET:
                    return ""  # reasoning ate the budget: no rewrite
                return "Explain torque for a disc in more depth"
            return chat

        webapp._agent_chat = fake_agent_chat
        try:
            history = [
                {"role": "user", "content": "Explain torque for a disc"},
                {"role": "assistant", "content": "Torque is I alpha..."},
            ]
            effective, contextualized = webapp._effective_question(
                "go more deep", history, {"_byo": {"model": "stub"}},
                "auto")
        finally:
            webapp._agent_chat = orig
        self.assertTrue(contextualized)
        self.assertEqual(effective, "Explain torque for a disc in more depth")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][1],
                         webapp._agent_max_tokens({"_byo": {"model": "stub"}},
                                                  calls[0][0]))
        self.assertGreater(calls[0][1], REASONING_BUDGET)


class WalkCapTests(unittest.TestCase):
    def setUp(self):
        self._c, self._k = llm.configured, llm.complete
        llm.configured = lambda cfg=None: True
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured, llm.complete = self._c, self._k

    def test_chunked_walk_survives_a_thinking_model(self):
        calls = []

        def thinking_complete(messages, cfg=None, max_tokens=None):
            calls.append((messages, max_tokens))
            if (max_tokens or 0) <= REASONING_BUDGET:
                return ""  # reasoning ate the budget: no walk JSON
            return WALK_JSON

        llm.complete = thinking_complete
        w = walk.generate_walk('thinking q caps', 'ans', PASSAGES, [],
                               cfg={})
        self.assertEqual(len(w['steps']), 4)
        # The chunked strategy carried it (not a later fallback), and
        # every generation cap on the path is the derived budget for
        # its own messages, clearing the reasoning budget.
        self.assertEqual(calls[0][1],
                         walk.walk_chunk1_tokens({}, calls[0][0]))
        self.assertTrue(all((c or 0) > REASONING_BUDGET for _, c in calls),
                        calls)


class DerivationTests(unittest.TestCase):
    """The budgets ARE the model's own limits, on every path."""

    STUB_CFG = {"llm_base_url": "http://stub.invalid/v1",
                "llm_model": "stub-model", "llm_api_key": "x"}

    def setUp(self):
        self._orig_fetch = limits._fetch_metadata
        limits._fetch_metadata = lambda base, model, key: (
            1_048_576, 524_288, "stub metadata")
        limits._clear_cache()
        self.addCleanup(self._restore)

    def _restore(self):
        limits._fetch_metadata = self._orig_fetch
        limits._clear_cache()

    def test_every_path_derives_the_models_maximum_output(self):
        cfg = dict(self.STUB_CFG)
        self.assertEqual(agent_teacher.plan_max_tokens(cfg), 524_288)
        self.assertEqual(webapp._agent_max_tokens(cfg), 524_288)
        self.assertEqual(webapp._max_tokens(cfg), 524_288)
        self.assertEqual(walk.walk_chunk1_tokens(cfg), 524_288)
        self.assertEqual(walk.walk_chunk2_tokens(cfg), 524_288)
        self.assertEqual(walk.walk_full_tokens(cfg), 524_288)
        self.assertEqual(walk.walk_retry_tokens(cfg), 524_288)

    def test_the_stale_512_no_longer_starves_the_teach_path(self):
        # The poisoned config value rides along in cfg and is ignored:
        # the derived teach budget clears the reasoning budget by far.
        cfg = {"llm_max_tokens": 512}
        self.assertGreater(webapp._max_tokens(cfg), REASONING_BUDGET)
        self.assertGreater(webapp._agent_max_tokens(cfg), REASONING_BUDGET)
        self.assertGreater(walk.walk_full_tokens(cfg), REASONING_BUDGET)

    def test_agent_chat_default_derives(self):
        # The injected callable's own default is what any caller that
        # does not pass a cap rides on; it must derive, not sit fixed.
        src = inspect.getsource(webapp._agent_chat)
        self.assertIn("max_tokens=None", src)
        self.assertIn("_agent_max_tokens(cfg, messages)", src)


if __name__ == "__main__":
    unittest.main()
