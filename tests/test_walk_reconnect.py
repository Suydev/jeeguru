"""Walk reconnect/continue contract (Suyash, 2026-12-10: "connection
should reconnect or continue if I cancel and re-press the walkthrough
button").

- A second press while generation runs JOINS it: one generation total,
  both students get the finished walk, the joiner sees stage messages.
- A dropped student connection (stage sink raising BrokenPipe) never
  kills generation: it finishes, caches, and a re-press serves the
  cached walk with no regeneration.
No network and no real LLM are touched.
"""
import json
import sys
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'tests'))

from jeeguru import llm, retrieve, walk  # noqa: E402
from test_walk import PART1, PART2, PASSAGES, _good  # noqa: E402


class WalkReconnectTests(unittest.TestCase):
    def setUp(self):
        self._configured = llm.configured
        self._complete = llm.complete
        self._diagrams_for = retrieve.diagrams_for
        retrieve.diagrams_for = lambda passages: []
        llm.configured = lambda cfg=None: True
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete
        retrieve.diagrams_for = self._diagrams_for

    def _slow_fake(self, calls, delay=0.35):
        def fake(messages, cfg=None, max_tokens=None):
            calls.append(1)
            time.sleep(delay)
            if 'PART 1' in messages[0]['content']:
                return json.dumps(PART1)
            if 'PART 2' in messages[0]['content']:
                return json.dumps(PART2)
            return json.dumps(_good())
        return fake

    def test_repress_joins_running_generation_no_duplicate(self):
        calls = []
        llm.complete = self._slow_fake(calls)
        results, stages = {}, []

        def press(name, **kw):
            results[name] = walk.generate_walk(
                'unique q reconnect join', 'ans', PASSAGES, [], cfg={}, **kw)

        leader = threading.Thread(target=press, args=('first',))
        leader.start()
        time.sleep(0.15)  # generation is under way; student re-presses
        joiner = threading.Thread(
            target=press, args=('second',),
            kwargs={'on_stage': lambda stage, msg: stages.append(msg)})
        joiner.start()
        leader.join(10)
        joiner.join(10)
        self.assertFalse(leader.is_alive() or joiner.is_alive())
        # One chunked generation (part 1 + part 2) served both presses.
        self.assertEqual(len(calls), 2)
        self.assertEqual([s['id'] for s in results['first']['steps']],
                         [s['id'] for s in results['second']['steps']])
        self.assertTrue(stages, 'joiner received stage messages')

    def test_dropped_connection_generation_finishes_and_caches(self):
        calls = []
        llm.complete = self._slow_fake(calls, delay=0.05)

        def dead_sink(stage, message):
            raise BrokenPipeError('student connection dropped')

        w = walk.generate_walk('unique q reconnect drop', 'ans', PASSAGES,
                               [], cfg={}, on_stage=dead_sink)
        self.assertTrue(w['steps'])
        self.assertEqual(len(calls), 2)
        # Re-press after the drop: finished walk from cache, no regen.
        w2 = walk.generate_walk('unique q reconnect drop', 'ans', PASSAGES,
                                [], cfg={})
        self.assertEqual(len(calls), 2)
        self.assertEqual([s['id'] for s in w2['steps']],
                         [s['id'] for s in w['steps']])

    def test_walk_for_request_repress_serves_cache_without_search(self):
        calls = []
        llm.complete = self._slow_fake(calls, delay=0.05)
        body = {'question': 'unique q reconnect request', 'answer': 'ans',
                'passages': PASSAGES}
        walk.walk_for_request(body, cfg={})
        self.assertEqual(len(calls), 2)
        # No passages supplied on the re-press: cache answers before
        # any notes search or regeneration.
        w = walk.walk_for_request(
            {'question': 'unique q reconnect request', 'answer': 'ans'},
            cfg={})
        self.assertEqual(len(calls), 2)
        self.assertTrue(w['steps'])


if __name__ == '__main__':
    unittest.main()
