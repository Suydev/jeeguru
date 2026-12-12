"""Walk generation budget: retry-once, salvage floor, prompt diet, provider idle timeout
and the walk-only no-fallback flag. Loopback only; no real LLM."""
import json, sys, threading, time, unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from jeeguru import llm, walk  # noqa: E402
from jeeguru.llm.providers.openai_compat import OpenAICompatibleProvider  # noqa: E402

PASSAGES = [{'file': 'N.pdf', 'page': i, 'text': 'x' * 2000} for i in range(1, 11)]
_GATE = {'id': 'g', 'type': 'your-turn', 'prompt': 'Pick one?',
         'options': ['a', 'b'], 'correctIndex': 0}
TWO = {'reading': {'lines': [{'id': 'r1', 'role': 'given', 'text': 'given data'},
                             {'id': 'r2', 'role': 'find', 'text': 'find this'}]},
       'steps': [{'id': 's1', 'lines': [{'role': 'given', 'text': 'a'}], 'gate': dict(_GATE, id='g1')},
                 {'id': 's2', 'lines': [{'role': 'derivation', 'text': 'b'}], 'gate': dict(_GATE, id='g2')}]}
ONE = {'steps': [{'id': 's1', 'lines': [{'role': 'given', 'text': 'a'}]}]}


class GenerateBudgetTests(unittest.TestCase):
    def setUp(self):
        self._c, self._k = llm.configured, llm.complete
        llm.configured = lambda cfg=None: True
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured, llm.complete = self._c, self._k

    def test_retry_once_with_reduced_prompt(self):
        # Chunked generation: part 1's first attempt fails, its own
        # diet-plan retry (smaller prompt, same chunk cap) succeeds,
        # then part 2 completes the walk. The retry is per chunk now —
        # a failed chunk never re-runs a whole-lesson generation.
        calls = []
        def fake(messages, cfg=None, max_tokens=None):
            calls.append((messages, max_tokens, cfg))
            if len(calls) == 1: raise RuntimeError('provider timeout')
            return json.dumps(TWO)
        llm.complete = fake
        # The stale llm_max_tokens rides along in cfg on purpose: the
        # walk budgets must DERIVE from the model's limits and ignore it.
        gen_cfg = {'llm_max_tokens': 6144}
        w = walk.generate_walk('budget q retry', 'ans', PASSAGES, [], cfg=gen_cfg)
        self.assertEqual(len(w['steps']), 4)
        self.assertEqual(len(calls), 3)
        self.assertLess(len(calls[1][0][1]['content']),
                        len(calls[0][0][1]['content']))
        self.assertEqual((calls[0][1], calls[1][1], calls[2][1]),
                         (walk.walk_chunk1_tokens(gen_cfg, calls[0][0]),
                          walk.walk_chunk1_tokens(gen_cfg, calls[1][0]),
                          walk.walk_chunk2_tokens(gen_cfg, calls[2][0])))
        for _, _, cfg in calls:
            self.assertEqual(cfg['llm_retries'], 0)
            self.assertTrue(cfg['llm_no_complete_fallback'])

    def test_two_failures_give_plain_502_message(self):
        calls = []
        def fake(messages, cfg=None, max_tokens=None):
            calls.append(1); raise RuntimeError('boom')
        llm.complete = fake
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk('budget q fail', 'ans', PASSAGES, [], cfg={})
        self.assertEqual(str(cm.exception), 'The walk could not be generated this time.')
        # chunked tries part 1 on both plans (2 calls), then each
        # single-call strategy once (2 more) — all inside the budget.
        self.assertEqual(len(calls), 4)

    def test_single_step_is_not_salvaged(self):
        llm.complete = lambda messages, cfg=None, max_tokens=None: json.dumps(ONE)
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk('budget q one step', 'ans', PASSAGES, [], cfg={})
        self.assertIn('No usable steps', str(cm.exception))

    def test_prompt_diet(self):
        full = walk.build_walk_messages('q', 'A' * 9000, PASSAGES, [], {})[1]['content']
        small = walk.build_walk_messages('q', 'A' * 9000, PASSAGES, [], {}, passage_limit=4,
                                         passage_chars=500, answer_chars=3000)[1]['content']
        self.assertEqual(full.count('[N.pdf | p.'), 8)
        self.assertEqual(small.count('[N.pdf | p.'), 4)
        self.assertIn('A' * 4500, full); self.assertNotIn('A' * 4501, full)
        self.assertNotIn('x' * 501, small)

    def test_bad_page_does_not_crash_prompt(self):
        bad = [{'file': 'N.pdf', 'page': 'nope', 'text': 't'}] + PASSAGES[:1]
        msg = walk.build_walk_messages('q', 'a', bad, [{'file': 'N.pdf', 'page': 1}], {})[1]['content']
        self.assertIn('N.pdf p.1', msg)

    def test_walk_resets_bounded_llm_singleton(self):
        resets = []
        original = llm.reset_manager
        self.addCleanup(lambda: setattr(llm, 'reset_manager', original))
        llm.reset_manager = lambda: resets.append(1)
        llm.complete = lambda messages, cfg=None, max_tokens=None: json.dumps(TWO)
        walk.generate_walk('budget q reset singleton', 'ans', PASSAGES, [], cfg={'llm_max_tokens': 6144})
        # one reset per generation call; chunked generation makes two
        self.assertEqual(resets, [1, 1])


class _H(BaseHTTPRequestHandler):
    mode = 'steady'; posts = 0
    def log_message(self, *a): pass
    def do_POST(self):
        type(self).posts += 1
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
        try:
            if not body.get('stream'):
                out = json.dumps({'choices': [{'message': {'content': 'FALLBACK'}}]}).encode()
                self.send_response(200); self.send_header('Content-Length', str(len(out)))
                self.end_headers(); self.wfile.write(out); return
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            if type(self).mode == 'steady':
                for _ in range(6):
                    self.wfile.write(b'data: {"choices":[{"delta":{"content":"x"}}]}\n\n'); self.wfile.flush()
                    time.sleep(0.4)
                self.wfile.write(b'data: [DONE]\n\n')
            else:  # stall: headers, then silence past the read timeout
                self.wfile.flush(); time.sleep(3)
        except Exception:
            pass


class DeadlineCfgTests(unittest.TestCase):
    def test_deadline_becomes_total_timeout(self):
        cfg = walk._walk_llm_cfg({}, deadline=walk._clock() + 40)
        self.assertLessEqual(cfg['llm_total_timeout'], 40)
        self.assertLessEqual(cfg['llm_read_timeout'], 40)
        self.assertLessEqual(cfg['llm_first_event_timeout'], 40)

    def test_spent_budget_fails_plain_not_silent(self):
        orig_c, orig_k = llm.configured, llm.complete
        llm.configured = lambda cfg=None: True
        llm.complete = lambda messages, cfg=None, max_tokens=None: (_ for _ in ()).throw(RuntimeError('slow'))
        try:
            with self.assertRaises(RuntimeError) as cm:
                walk.generate_walk('budget q spent', 'ans', PASSAGES, [],
                                   cfg={'llm_walk_total_budget': 0.01})
            self.assertEqual(str(cm.exception),
                             'The walk could not be generated this time.')
        finally:
            llm.configured, llm.complete = orig_c, orig_k


class ProviderBudgetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(('127.0.0.1', 0), _H)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = 'http://127.0.0.1:%d/v1' % cls.srv.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def _run(self, mode, **cfg):
        _H.mode, _H.posts = mode, 0
        p = OpenAICompatibleProvider({'base_url': self.base, 'model': 'm', 'llm_retries': 0,
                                      'proxy': '', **cfg})
        return ''.join(p.stream_chat([{'role': 'user', 'content': 'hi'}], 0.2, 8))

    def test_healthy_long_stream_not_cut_by_first_event_timeout(self):
        self.assertEqual(self._run('steady', first_event_timeout=1), 'x' * 6)

    def test_read_timeout_applies_and_default_keeps_fallback(self):
        t0 = time.time()
        self.assertEqual(self._run('stall', connect_timeout=10, read_timeout=1), 'FALLBACK')
        self.assertEqual(_H.posts, 2)
        self.assertLess(time.time() - t0, 2.5)  # read_timeout, not the 3 s server stall, ended the read

    def test_first_event_timeout_bounds_the_wait_for_the_first_event(self):
        # Headers, then silence before any data: first_event_timeout (1 s) ends it
        # well before the 3 s server stall, and the default fallback answers.
        t0 = time.time()
        self.assertEqual(
            self._run('stall', connect_timeout=10, read_timeout=30, first_event_timeout=1),
            'FALLBACK')
        self.assertLess(time.time() - t0, 2.5)
        self.assertEqual(_H.posts, 2)

    def test_total_timeout_caps_slow_drip_stream(self):
        # Silent-vanish regression (2026-12-12): idle timeouts alone let
        # a slow-drip stream pass the client abort + platform kill with
        # no walk and no error. The total deadline must cut it.
        t0 = time.time()
        with self.assertRaises(Exception) as cm:
            self._run('steady', llm_total_timeout=1, llm_no_complete_fallback=True)
        self.assertIn('total stream timeout', str(cm.exception))
        self.assertLess(time.time() - t0, 2.0)

    def test_walk_flag_skips_fallback(self):
        with self.assertRaises(Exception):
            self._run('stall', connect_timeout=10, read_timeout=1, llm_no_complete_fallback=True)
        self.assertEqual(_H.posts, 1)


if __name__ == '__main__':
    unittest.main()
