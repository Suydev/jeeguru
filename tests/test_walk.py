"""Contract tests for the generated Interactive Solution walk (schema v2).

Covers the honest-rules layer (normalise_walk), citation extraction, request
validation, generate_walk with a stubbed LLM, and the unchanged 400/501/502
route mapping. No network and no real LLM are touched.
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeerag import llm, walk  # noqa: E402

FENCE = '`' * 3
PASSAGES = [
    {'file': 'NOTES.pdf', 'page': 4, 'text': 'friction excerpt'},
    {'file': 'NOTES.pdf', 'page': 7, 'text': 'normal reaction excerpt'},
]
DIAGRAMS = [
    {'file': 'NOTES.pdf', 'page': 4, 'path': 'data/diagrams/d1.png',
     'url': '/diagrams/d1.png'},
]
PAYLOAD = {
    'totalSteps': 2,
    'opening': {'intro': 'Let us solve it.'},
    'steps': [
        {'id': 's1', 'title': 'Given',
         'lines': [{'id': 's1-l1', 'role': 'given',
                    'text': 'Draw the FBD (NOTES.pdf, p.4).', 'tex': 'N = mg',
                    'narration': 'Draw the free body diagram.'}],
         'diagram': {'file': 'NOTES.pdf', 'page': 4, 'caption': 'Block'},
         'stuck': {'lineId': 's1-l1', 'title': 'Why draw it?',
                   'body': 'It separates the forces.'},
         'gate': {'id': 'g1', 'type': 'your-turn', 'prompt': 'What balances N?',
                  'options': ['mg', 'mu N', 'zero'], 'correctIndex': 0,
                  'wrongExplanation': 'Look perpendicular to the plane.'}},
        {'id': 's2',
         'lines': [{'id': 's2-l1', 'role': 'derivation',
                    'text': 'Resolve along the plane (OTHER.pdf, p.1).',
                    'tex': 'F = ma', 'referBackLineId': 's1-l1'},
                   {'id': 's2-l2', 'role': 'key-point',
                    'text': 'Draw forces before equations.'}],
         'diagram': {'file': 'NOTES.pdf', 'page': 99}},
        {'id': 'blank', 'lines': [{'role': 'given', 'text': '   '}]},
    ],
    'keyPoints': ['Draw the FBD.'],
    'insight': 'Start from forces.',
    'notes': {'answer': 'A', 'method': 'Resolve forces', 'keyFormula': 'F = ma',
              'keyPoints': ['Draw the FBD.']},
}


def _copy():
    return json.loads(json.dumps(PAYLOAD))


class CiteReTests(unittest.TestCase):
    def test_plain_text_citations_extracted(self):
        text = ('See (11 FRICTION NOTES T25J1-min.pdf, p.4) and then '
                '(ROTATION.pdf, p. 12) for this.')
        self.assertEqual(walk._CITE_RE.findall(text),
                         [('11 FRICTION NOTES T25J1-min.pdf', '4'),
                          ('ROTATION.pdf', '12')])

    def test_non_citations_ignored(self):
        self.assertEqual(walk._CITE_RE.findall('f(x) is (roughly) p.4-ish'), [])


class NormaliseWalkTests(unittest.TestCase):
    def test_full_payload_normalised(self):
        w = walk.normalise_walk(PAYLOAD, 'Why does the block slip?', PASSAGES,
                                DIAGRAMS, 'wid1',
                                attempt={'markedAnswer': 'B',
                                         'correctAnswer': 'A', 'correct': False})
        self.assertEqual(w['schemaVersion'], 2)
        self.assertEqual(w['walkId'], 'wid1')
        # the blank-line step is dropped, never padded
        self.assertEqual([s['id'] for s in w['steps']], ['s1', 's2'])
        # real diagram resolved to its URL; invented page dropped
        self.assertEqual(w['steps'][0]['diagram']['src'], '/diagrams/d1.png')
        self.assertEqual(w['steps'][0]['diagram']['caption'], 'Block')
        self.assertNotIn('diagram', w['steps'][1])
        # evidence only from pages really in the passages
        self.assertEqual(w['evidence'], [{'file': 'NOTES.pdf', 'page': 4}])
        # roles survive, refer-back to a real line survives
        self.assertEqual(w['steps'][0]['lines'][0]['role'], 'given')
        self.assertEqual(w['steps'][1]['lines'][0]['referBackLineId'], 's1-l1')
        # gate and per-step detour
        self.assertEqual(w['steps'][0]['gate']['correctIndex'], 0)
        self.assertEqual(w['steps'][0]['gate']['id'], 'g1')
        self.assertEqual(w['steps'][0]['stuck']['lineId'], 's1-l1')
        # attempt echoed because the request carried it
        self.assertIn('You marked B', w['opening']['attemptEcho'])
        self.assertEqual(w['opening']['attempt']['correctAnswer'], 'A')
        self.assertEqual(w['notes']['method'], 'Resolve forces')
        self.assertEqual(w['notes']['evidence'], w['evidence'])
        self.assertEqual(w['ending']['confidencePrompt'], 'How sure are you now?')
        self.assertNotIn('nextQuestion', w['ending'])

    def test_attempt_never_fabricated(self):
        w = walk.normalise_walk(PAYLOAD, 'q', PASSAGES, DIAGRAMS, 'wid')
        self.assertNotIn('attempt', w['opening'])
        self.assertNotIn('attemptEcho', w['opening'])
        w = walk.normalise_walk(PAYLOAD, 'q', PASSAGES, DIAGRAMS, 'wid',
                                attempt={'garbage': 1})
        self.assertNotIn('attemptEcho', w['opening'])

    def test_bad_gates_dropped(self):
        bad = [
            {'type': 'your-turn', 'prompt': 'p', 'options': ['one'], 'correctIndex': 0},
            {'type': 'your-turn', 'prompt': 'p', 'options': ['a', 'b'], 'correctIndex': 7},
            {'type': 'your-turn', 'prompt': 'p', 'options': ['a', 'b']},
            {'type': 'mystery', 'prompt': 'p'},
        ]
        for gate in bad:
            p = _copy()
            p['steps'][0]['gate'] = gate
            w = walk.normalise_walk(p, 'q', PASSAGES, DIAGRAMS, 'w')
            self.assertNotIn('gate', w['steps'][0], gate)

    def test_check_in_needs_no_options(self):
        p = _copy()
        p['steps'][0]['gate'] = {'type': 'check-in', 'prompt': 'Clear so far?'}
        w = walk.normalise_walk(p, 'q', PASSAGES, DIAGRAMS, 'w')
        self.assertEqual(w['steps'][0]['gate']['type'], 'check-in')
        self.assertNotIn('options', w['steps'][0]['gate'])

    def test_unknown_role_and_refs_corrected(self):
        p = _copy()
        p['steps'][0]['lines'][0]['role'] = 'purple'
        p['steps'][0]['lines'][0]['referBackLineId'] = 'invented'
        p['steps'][0]['stuck']['lineId'] = 'invented'
        s = walk.normalise_walk(p, 'q', PASSAGES, DIAGRAMS, 'w')['steps'][0]
        self.assertEqual(s['lines'][0]['role'], 'derivation')
        self.assertNotIn('referBackLineId', s['lines'][0])
        self.assertEqual(s['stuck']['lineId'], 's1-l1')

    def test_evidence_fallback_to_passage_pages(self):
        payload = {'steps': [{'id': 's1', 'lines': [{'role': 'derivation',
                                                     'text': 'No cites here.'}]}]}
        w = walk.normalise_walk(payload, 'q', PASSAGES, DIAGRAMS, 'wid5')
        self.assertEqual(w['evidence'], [{'file': 'NOTES.pdf', 'page': 4},
                                         {'file': 'NOTES.pdf', 'page': 7}])

    def test_no_steps_raises(self):
        with self.assertRaises(ValueError):
            walk.normalise_walk({'steps': []}, 'q', PASSAGES, DIAGRAMS, 'w')
        with self.assertRaises(ValueError):
            walk.normalise_walk({'steps': [{'lines': [{'text': ' '}]}]}, 'q',
                                PASSAGES, DIAGRAMS, 'w')
        with self.assertRaises(ValueError):
            walk.normalise_walk(None, 'q', PASSAGES, DIAGRAMS, 'w')


class LoadsTests(unittest.TestCase):
    def test_fenced_and_prose_wrapped_json(self):
        self.assertEqual(walk._loads(FENCE + 'json\n{"a": 1}\n' + FENCE), {'a': 1})
        self.assertEqual(walk._loads('Here you go: {"a": 2} done'), {'a': 2})
        self.assertIsNone(walk._loads('no json at all'))
        self.assertIsNone(walk._loads(''))


class PromptTests(unittest.TestCase):
    def test_prompt_carries_contract_and_attempt(self):
        msgs = walk.build_walk_messages('q', 'a', PASSAGES, DIAGRAMS, {},
                                        attempt={'markedAnswer': 'B'})
        text = ' '.join(m['content'] for m in msgs)
        for word in ('lines', 'narration', 'your-turn', 'check-in', 'stuck',
                     'key-point', 'NOTES.pdf p.4', '"markedAnswer": "B"'):
            self.assertIn(word, text)
        msgs = walk.build_walk_messages('q', 'a', PASSAGES, [], {})
        self.assertIn('STUDENT ATTEMPT: (none)', msgs[1]['content'])


class WalkForRequestValidationTests(unittest.TestCase):
    def test_missing_question_and_answer(self):
        for body in ({}, {'question': 'q'}, {'answer': 'a'}):
            with self.assertRaises(ValueError):
                walk.walk_for_request(body, cfg={})


class GenerateWalkStubbedTests(unittest.TestCase):
    def setUp(self):
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete

    def test_no_llm_raises_sentinel(self):
        llm.configured = lambda cfg=None: False
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk('unique q no-llm', 'ans', PASSAGES, DIAGRAMS, cfg={})
        self.assertEqual(str(cm.exception), 'no_llm')

    def test_truncation_flagged(self):
        llm.configured = lambda cfg=None: True
        p = _copy()
        p['totalSteps'] = 5
        llm.complete = lambda messages, cfg=None, max_tokens=None: json.dumps(p)
        w = walk.generate_walk('unique q trunc', 'ans', PASSAGES, DIAGRAMS, cfg={})
        self.assertEqual(len(w['steps']), 2)
        self.assertTrue(w['truncated'])
        self.assertEqual(w['expectedSteps'], 5)
        self.assertIn('stopped', w['truncatedMessage'])

    def test_unreadable_output_raises_plain_message(self):
        llm.configured = lambda cfg=None: True
        llm.complete = lambda messages, cfg=None, max_tokens=None: 'I cannot help with that.'
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk('unique q garbage', 'ans', PASSAGES, DIAGRAMS, cfg={})
        self.assertIn('could not read', str(cm.exception))

    def test_walk_for_request_with_supplied_passages_and_attempt(self):
        llm.configured = lambda cfg=None: True
        seen = {}

        def fake(messages, cfg=None, max_tokens=None):
            seen['user'] = messages[1]['content']
            return json.dumps(PAYLOAD)
        llm.complete = fake
        w = walk.walk_for_request(
            {'question': 'unique q supplied passages', 'answer': 'a worked answer',
             'passages': PASSAGES, 'attempt': {'markedAnswer': 'C'}}, cfg={})
        self.assertEqual([s['id'] for s in w['steps']], ['s1', 's2'])
        self.assertEqual(w['question'], 'unique q supplied passages')
        self.assertIn('You marked C', w['opening']['attemptEcho'])
        self.assertIn('"markedAnswer": "C"', seen['user'])

    def test_cache_separates_attempts(self):
        llm.configured = lambda cfg=None: True
        calls = []
        llm.complete = lambda messages, cfg=None, max_tokens=None: (
            calls.append(1) or json.dumps(PAYLOAD))
        walk.generate_walk('unique q cache', 'ans', PASSAGES, [], cfg={})
        walk.generate_walk('unique q cache', 'ans', PASSAGES, [], cfg={})
        walk.generate_walk('unique q cache', 'ans', PASSAGES, [], cfg={},
                           attempt={'markedAnswer': 'D'})
        self.assertEqual(len(calls), 2)


BYO_CFG = {'base_url': 'https://provider.example/v1', 'api_key': 'sk-test-key',
           'format': 'openai-chat', 'model': 'student-model'}


class _FakeManager:
    def __init__(self, text=None, exc=None):
        self.text = text
        self.exc = exc
        self.calls = []

    def complete(self, messages, temperature=None, max_tokens=None):
        self.calls.append((messages, max_tokens))
        if self.exc:
            raise self.exc
        return self.text


class GenerateWalkByoTests(unittest.TestCase):
    """The walk resolves its provider exactly like the ask path: a BYO
    config in cfg['_byo'] generates on the student's own provider, needs
    no server lane, and its failures name the real provider problem."""

    def setUp(self):
        from jeerag.llm import byo
        self._byo = byo
        self._manager = byo.manager
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        self._byo.manager = self._manager
        llm.configured = self._configured
        llm.complete = self._complete

    def _forbid_lane(self):
        llm.configured = lambda cfg=None: False

        def _boom(messages, cfg=None, max_tokens=None):
            raise AssertionError('server lane must not be called for BYO')
        llm.complete = _boom

    def test_byo_generates_without_server_lane(self):
        self._forbid_lane()
        mgr = _FakeManager(text=json.dumps(PAYLOAD))
        seen = {}

        def fake_manager(byo_cfg, base_cfg=None):
            seen['byo'] = byo_cfg
            seen['base'] = base_cfg
            return mgr
        self._byo.manager = fake_manager
        w = walk.generate_walk('unique q byo lane', 'ans', PASSAGES, DIAGRAMS,
                               cfg={'_byo': dict(BYO_CFG)})
        self.assertEqual([s['id'] for s in w['steps']], ['s1', 's2'])
        self.assertEqual(seen['byo']['model'], 'student-model')
        # the walk's own budgets ride along as the manager's base config
        self.assertEqual(seen['base']['llm_read_timeout'], 85)
        self.assertEqual(len(mgr.calls), 1)

    def test_byo_cache_separates_providers(self):
        self._forbid_lane()
        mgr = _FakeManager(text=json.dumps(PAYLOAD))
        self._byo.manager = lambda byo_cfg, base_cfg=None: mgr
        other = dict(BYO_CFG, model='other-model')
        walk.generate_walk('unique q byo cache', 'ans', PASSAGES, DIAGRAMS,
                           cfg={'_byo': dict(BYO_CFG)})
        walk.generate_walk('unique q byo cache', 'ans', PASSAGES, DIAGRAMS,
                           cfg={'_byo': dict(BYO_CFG)})
        walk.generate_walk('unique q byo cache', 'ans', PASSAGES, DIAGRAMS,
                           cfg={'_byo': other})
        self.assertEqual(len(mgr.calls), 2)

    def test_byo_failure_names_real_provider_error(self):
        from jeerag.llm.base import LLMProviderError
        self._forbid_lane()
        mgr = _FakeManager(exc=LLMProviderError('HTTP 429: too many requests'))
        self._byo.manager = lambda byo_cfg, base_cfg=None: mgr
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk('unique q byo fail', 'ans', PASSAGES, DIAGRAMS,
                               cfg={'_byo': dict(BYO_CFG)})
        msg = str(cm.exception)
        self.assertIn('Your model', msg)
        self.assertIn('429', msg)
        self.assertNotIn('sk-test-key', msg)

    def test_lane_failure_keeps_generic_line_but_carries_detail(self):
        llm.configured = lambda cfg=None: True

        def _down(messages, cfg=None, max_tokens=None):
            raise RuntimeError('ConnectionRefused: [Errno 111] refused')
        llm.complete = _down
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk('unique q lane fail', 'ans', PASSAGES, DIAGRAMS,
                               cfg={})
        self.assertEqual(str(cm.exception),
                         'The walk could not be generated this time.')
        self.assertIn('ConnectionRefused', cm.exception.detail)


class RouteStatusContractTests(unittest.TestCase):
    """400 invalid input, 501 no LLM, 502 generation failure stay as they are."""

    def _route_source(self):
        for name in ('server.py', 'webapp.py'):
            path = ROOT / 'jeerag' / name
            if path.exists() and 'solution-walk' in path.read_text():
                return path.read_text()
        self.fail('solution-walk route not found')

    def test_error_mapping_unchanged(self):
        src = self._route_source()
        start = src.index('def solution_walk_route')
        body = src[start:start + 2500]
        self.assertRegex(body, r'except ValueError[\s\S]{0,200}400')
        self.assertRegex(body, r'no_llm[\s\S]{0,400}501')
        self.assertIn('502', body)

    def test_route_resolves_byo_like_the_ask_routes(self):
        src = self._route_source()
        start = src.index('def solution_walk_route')
        body = src[start:start + 2500]
        self.assertIn('byo.parse', body)
        self.assertIn('"_byo": byo_cfg', body)


if __name__ == '__main__':
    unittest.main()
