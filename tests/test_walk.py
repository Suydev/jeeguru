"""Contract tests for the generated Interactive Solution walk (schema v2).

Covers the honest-rules layer (normalise_walk), citation extraction, request
validation, generate_walk with a stubbed LLM, and the walk route's error
contract. No network and no real LLM are touched.

Route error contract — CHANGED by the walk BYO/streaming landing
(c7bd33c2..00fc1ad5), which replaced the old test_error_mapping_unchanged
(that test asserted a plain-JSON 400/501/502 mapping and went stale the
moment the route changed). The route streams now: pre-stream states stay
plain JSON (400 for a malformed request, 501 when no teacher is
configured), and generation failures arrive inside the stream as an
`error` event — this route no longer answers 502. A BYO student's
failure message is their own provider's real error; a server-lane
failure keeps the generic student line and carries the real error as
`detail` for the device error log. RouteStatusContractTests and
GenerateWalkByoTests assert exactly this behaviour.
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import llm, walk  # noqa: E402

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


def _good():
    """PAYLOAD plus what the gate/reading guarantee requires: a reading
    section (given + find lines) and a second your-turn gate."""
    p = _copy()
    p['reading'] = {'lines': [
        {'id': 'r-l1', 'role': 'given',
         'text': 'A block rests on a plane (NOTES.pdf, p.4).',
         'narration': 'First, read the question.'},
        {'id': 'r-l2', 'role': 'find', 'text': 'Find the friction force.',
         'narration': 'We need the friction.'}]}
    p['steps'][1]['gate'] = {
        'id': 'g2', 'type': 'your-turn',
        'prompt': 'Along the plane, what pulls the block down?',
        'options': ['mg sin', 'mg cos', 'zero'], 'correctIndex': 0}
    return p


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

    def test_duplicate_ids_are_made_unique(self):
        """A model that repeats an id must not ship two steps, lines or
        gates under it: the player and the lesson key items by id, and a
        repeat conflates two different lines (and two different gates in
        the walk memory). The rename must itself be free — the old fixed
        fallback could land on an id the model already used."""
        p = _copy()
        p['steps'][0]['id'] = 's2'
        p['steps'][0]['lines'][0]['id'] = 's1-l2'
        p['steps'][1]['lines'].append({'id': 's1-l2', 'role': 'given',
                                       'text': 'Same id, other step.'})
        p['steps'][1]['gate'] = {'id': 'g1', 'type': 'your-turn',
                                 'prompt': 'Second gate?',
                                 'options': ['a', 'b'], 'correctIndex': 1}
        p['reading'] = {'lines': [
            {'id': 's1-l2', 'role': 'given', 'text': 'Same id, reading.'},
            {'id': 'r-l2', 'role': 'find', 'text': 'Find it.'}]}
        w = walk.normalise_walk(p, 'q', PASSAGES, DIAGRAMS, 'w')
        step_ids = [s['id'] for s in w['steps']]
        self.assertEqual(len(step_ids), len(set(step_ids)))
        line_ids = [ln['id'] for s in w['steps'] for ln in s['lines']]
        line_ids += [ln['id'] for ln in w['reading']['lines']]
        self.assertEqual(len(line_ids), len(set(line_ids)))
        gate_ids = [s['gate']['id'] for s in w['steps'] if s.get('gate')]
        self.assertEqual(len(gate_ids), len(set(gate_ids)))
        # every line still carries its text — renaming never drops one
        self.assertEqual(len(line_ids), 6)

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


class GoodFixtureContractTests(unittest.TestCase):
    def test_good_fixture_has_no_violations(self):
        """The stubbed good walk every generation test relies on must
        itself pass the guarantee checker; when a new rule lands,
        this names the exact violation instead of every generation
        test failing with the plain student message."""
        w = walk.normalise_walk(_good(), 'q', PASSAGES, DIAGRAMS, 'wid')
        self.assertEqual(walk._violations(w, 'ans'), [],
                         walk._violations(w, 'ans'))


    def test_chunked_merge_of_good_fixture_has_no_violations(self):
        """Generation tries the chunked strategy first, so a stub that
        answers every call with the good walk produces a merged
        part1+part2 walk; that merged shape must pass too."""
        part1, part2 = _good(), _good()
        merged = dict(part2)
        merged['opening'] = part1.get('opening')
        merged['reading'] = part1.get('reading')
        merged['concepts'] = (part1.get('concepts') or []) + (part2.get('concepts') or [])
        merged['steps'] = (part1.get('steps') or []) + (part2.get('steps') or [])
        w = walk.normalise_walk(merged, 'q', PASSAGES, DIAGRAMS, 'wid')
        self.assertEqual(walk._violations(w, 'ans'), [],
                         walk._violations(w, 'ans'))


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

        def fake(messages, cfg=None, max_tokens=None):
            if 'PART 1' in messages[0]['content']:
                return json.dumps(dict(PART1, totalSteps=5))
            if 'PART 2' in messages[0]['content']:
                return json.dumps(PART2)
            return json.dumps(_good())
        llm.complete = fake
        w = walk.generate_walk('unique q trunc', 'ans', PASSAGES, DIAGRAMS, cfg={})
        self.assertEqual(len(w['steps']), 3)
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
        seen = []

        def fake(messages, cfg=None, max_tokens=None):
            seen.append(messages[1]['content'])
            if 'PART 1' in messages[0]['content']:
                return json.dumps(PART1)
            if 'PART 2' in messages[0]['content']:
                return json.dumps(PART2)
            return json.dumps(_good())
        llm.complete = fake
        w = walk.walk_for_request(
            {'question': 'unique q supplied passages', 'answer': 'a worked answer',
             'passages': PASSAGES, 'attempt': {'markedAnswer': 'C'}}, cfg={})
        self.assertEqual([s['id'] for s in w['steps']], ['s1', 's2', 's3'])
        self.assertEqual(w['question'], 'unique q supplied passages')
        # The served walk echoes THIS student's attempt…
        self.assertIn('You marked C', w['opening']['attemptEcho'])
        # …but a server-lane generation is attempt-free, so the walk can
        # be shared with every other student (the echo is re-applied at
        # serve time, never baked into the stored walk).
        self.assertIn('STUDENT ATTEMPT: (none)', seen[0])

    def test_cache_shares_walk_across_attempts_but_echoes_each(self):
        llm.configured = lambda cfg=None: True
        calls = []
        llm.complete = lambda messages, cfg=None, max_tokens=None: (
            calls.append(1) or json.dumps(_good()))
        w1 = walk.generate_walk('unique q cache', 'ans', PASSAGES, [], cfg={})
        walk.generate_walk('unique q cache', 'ans', PASSAGES, [], cfg={})
        w3 = walk.generate_walk('unique q cache', 'ans', PASSAGES, [], cfg={},
                                attempt={'markedAnswer': 'D'})
        # One chunked generation (part 1 + part 2), then cache hits.
        self.assertEqual(len(calls), 2)
        self.assertNotIn('attemptEcho', w1['opening'])
        self.assertIn('You marked D', w3['opening']['attemptEcho'])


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
        if callable(self.text):
            return self.text(messages)
        return self.text


def _byo_router(messages):
    """Chunk-aware stub reply for the BYO manager: part payloads for the
    two chunk prompts, the full good walk otherwise."""
    system = messages[0]['content']
    if 'PART 1' in system:
        return json.dumps(PART1)
    if 'PART 2' in system:
        return json.dumps(PART2)
    return json.dumps(_good())


class GenerateWalkByoTests(unittest.TestCase):
    """The walk resolves its provider exactly like the ask path: a BYO
    config in cfg['_byo'] generates on the student's own provider, needs
    no server lane, and its failures name the real provider problem."""

    def setUp(self):
        from jeeguru.llm import byo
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
        mgr = _FakeManager(text=_byo_router)
        seen = {}

        def fake_manager(byo_cfg, base_cfg=None):
            seen['byo'] = byo_cfg
            seen['base'] = base_cfg
            return mgr
        self._byo.manager = fake_manager
        w = walk.generate_walk('unique q byo lane', 'ans', PASSAGES, DIAGRAMS,
                               cfg={'_byo': dict(BYO_CFG)})
        self.assertEqual([s['id'] for s in w['steps']], ['s1', 's2', 's3'])
        self.assertEqual(seen['byo']['model'], 'student-model')
        # the walk's own budgets ride along as the manager's base config
        self.assertEqual(seen['base']['llm_read_timeout'], 85)
        # chunked generation: part 1 + part 2, both on the student's model
        self.assertEqual(len(mgr.calls), 2)

    def test_byo_walks_share_the_shared_cache(self):
        """Parity ruling (2026-12-10): a walk generated on a student's
        own provider enters the shared cache exactly like a server-lane
        walk — a repeat by the same student, by another provider, and
        by the server lane itself are all served that same walk with
        no new generation, and the attempt echo is still personalised
        per student at serve time."""
        self._forbid_lane()
        mgr = _FakeManager(text=_byo_router)
        self._byo.manager = lambda byo_cfg, base_cfg=None: mgr
        other = dict(BYO_CFG, model='other-model')
        w1 = walk.generate_walk('unique q byo cache', 'ans', PASSAGES, DIAGRAMS,
                                cfg={'_byo': dict(BYO_CFG)})
        walk.generate_walk('unique q byo cache', 'ans', PASSAGES, DIAGRAMS,
                           cfg={'_byo': dict(BYO_CFG)})
        w_other = walk.generate_walk('unique q byo cache', 'ans',
                                     PASSAGES, DIAGRAMS,
                                     cfg={'_byo': other})
        # ONE chunked generation (2 calls); both repeats were shared hits.
        self.assertEqual(len(mgr.calls), 2)
        self.assertEqual([s['id'] for s in w_other['steps']],
                         [s['id'] for s in w1['steps']])
        # The server lane serves the same shared walk too: the shared
        # cache answers before any lane generation is even attempted.
        w_lane = walk.generate_walk('unique q byo cache', 'ans',
                                    PASSAGES, DIAGRAMS, cfg={})
        self.assertEqual([s['id'] for s in w_lane['steps']],
                         [s['id'] for s in w1['steps']])
        # The attempt echo is re-applied per student at serve time.
        w_att = walk.generate_walk('unique q byo cache', 'ans',
                                   PASSAGES, DIAGRAMS, cfg={'_byo': other},
                                   attempt={'markedAnswer': 'D'})
        self.assertIn('You marked D', w_att['opening']['attemptEcho'])
        self.assertNotIn('attemptEcho', w1['opening'])

    def test_byo_failure_names_real_provider_error(self):
        from jeeguru.llm.base import LLMProviderError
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
    """The walk route streams (SSE): pre-stream 400/501 stay plain JSON;
    generation progress arrives as status events and the outcome as a
    walk or error event inside the stream."""

    def _route_source(self):
        for name in ('server.py', 'webapp.py'):
            path = ROOT / 'jeeguru' / name
            if path.exists() and 'solution-walk' in path.read_text():
                return path.read_text()
        self.fail('solution-walk route not found')

    def _route_body(self):
        src = self._route_source()
        start = src.index('def solution_walk_route')
        return src[start:start + 6000]

    def test_streaming_contract(self):
        body = self._route_body()
        # pre-stream states keep their codes
        self.assertIn('"question and answer are required"', body)
        self.assertRegex(body, r'question and answer are required"[^)]*400|400\)')
        self.assertIn('501', body)
        # the stream itself: status stages, then walk or error
        self.assertIn('text/event-stream', body)
        self.assertIn('on_stage=progress', body)
        self.assertIn('send("walk"', body)
        self.assertIn('send("error"', body)
        self.assertIn('send("status"', body)
        # the real provider error still rides along for the device log
        self.assertIn('"detail"', body)

    def test_route_resolves_byo_like_the_ask_routes(self):
        body = self._route_body()
        self.assertIn('byo.parse', body)
        self.assertIn('"_byo": byo_cfg', body)


PART1 = {
    'opening': {'intro': 'Let us solve it.'},
    'reading': {'lines': [
        {'id': 'r-l1', 'role': 'given', 'text': 'A block rests on a plane.',
         'narration': 'Read it.'},
        {'id': 'r-l2', 'role': 'find', 'text': 'Find the friction.',
         'narration': 'We need the friction force here.'}]},
    'steps': [
        {'id': 's1', 'title': 'Given',
         'lines': [{'id': 's1-l1', 'role': 'given', 'text': 'Draw the FBD.',
                    'narration': 'Draw it.'}],
         'gate': {'id': 'g1', 'type': 'your-turn', 'prompt': 'What balances N?',
                  'options': ['mg', 'zero'], 'correctIndex': 0}},
        {'id': 's2', 'title': 'Resolve',
         'lines': [{'id': 's2-l1', 'role': 'derivation', 'text': 'Resolve.',
                    'narration': 'Now split the forces along the plane.'}]}],
    'plan': ['Finish'],
}
PART2 = {
    'steps': [
        {'id': 's3', 'title': 'Finish',
         'lines': [{'id': 's3-l1', 'role': 'correct', 'text': 'Done.',
                    'narration': 'That lands the final answer.'}],
         'gate': {'id': 'g3', 'type': 'your-turn', 'prompt': 'Final value?',
                  'options': ['5', '9'], 'correctIndex': 0}}],
    'keyPoints': ['Draw the FBD.'],
    'insight': 'Start from forces.',
    'notes': {'answer': 'A', 'method': 'Resolve forces',
              'keyFormula': 'F = ma', 'keyPoints': ['Draw the FBD.']},
}


def _chunked_stub(calls):
    def fake(messages, cfg=None, max_tokens=None):
        calls.append(messages[0]['content'])
        if 'PART 1' in messages[0]['content']:
            return json.dumps(PART1)
        if 'PART 2' in messages[0]['content']:
            return json.dumps(PART2)
        return json.dumps(_good())
    return fake


class ChunkedGenerationTests(unittest.TestCase):
    def setUp(self):
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete

    def test_two_chunks_stitch_into_one_walk(self):
        llm.configured = lambda cfg=None: True
        calls = []
        llm.complete = _chunked_stub(calls)
        stages = []
        w = walk.generate_walk(
            'unique q chunked', 'ans', PASSAGES, DIAGRAMS, cfg={},
            on_stage=lambda stage, message: stages.append(stage))
        self.assertEqual([s['id'] for s in w['steps']], ['s1', 's2', 's3'])
        self.assertEqual(len(calls), 2)
        self.assertIn('given', {l['role'] for l in w['reading']['lines']})
        self.assertEqual(stages[0], 'planning')
        self.assertIn('writing-question', stages)
        self.assertIn('writing-rest', stages)


class GuaranteeTests(unittest.TestCase):
    """The gate + reading guarantee: enforced by regeneration with the
    complaint fed back, then by deterministic construction from real
    data, then by an honest failure — never by showing a gateless walk."""

    def setUp(self):
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete

    def _gateless(self):
        p = _good()
        for step in p['steps']:
            step.pop('gate', None)
        return p

    def test_complaint_regeneration_fixes_gateless_walk(self):
        llm.configured = lambda cfg=None: True
        seen = []

        def fake(messages, cfg=None, max_tokens=None):
            seen.append(messages[1]['content'])
            if any('REJECTED' in c for c in seen):
                return json.dumps(_good())
            return json.dumps(self._gateless())
        llm.complete = fake
        w = walk.generate_walk('unique q complaint', 'ans', PASSAGES, [], cfg={})
        gates = [s for s in w['steps']
                 if (s.get('gate') or {}).get('type') == 'your-turn']
        self.assertGreaterEqual(len(gates), 2)
        self.assertTrue(any('REJECTED' in c for c in seen))

    def test_deterministic_gate_from_real_options(self):
        # The model produced ONE gate where two are required, twice
        # (chunking unavailable in this stub, complaint regeneration
        # included) — the missing gate is built from the question's
        # real options, hosted by the second step.
        llm.configured = lambda cfg=None: True
        one_gate = _good()
        one_gate['steps'][1].pop('gate', None)

        def fake(messages, cfg=None, max_tokens=None):
            if 'PART' in messages[0]['content']:
                raise RuntimeError('chunking unavailable in this stub')
            return json.dumps(one_gate)
        llm.complete = fake
        w = walk.generate_walk('unique q det gate', 'ans', PASSAGES, [], cfg={},
                               options=['10 N', '25 N'], correct_answer='25 N')
        gates = [(s, s['gate']) for s in w['steps'] if s.get('gate')]
        self.assertEqual(len(gates), 2)
        built = [g for _, g in gates if g['options'] == ['10 N', '25 N']]
        self.assertEqual(len(built), 1)
        self.assertEqual(built[0]['correctIndex'], 1)

    def test_reading_fallback_from_question_clauses(self):
        llm.configured = lambda cfg=None: True
        p = _good()
        p.pop('reading')
        llm.complete = lambda messages, cfg=None, max_tokens=None: json.dumps(p)
        w = walk.generate_walk(
            'A block rests on an incline. Find the friction force on it.',
            'ans', PASSAGES, [], cfg={})
        roles = {l['role'] for l in w['reading']['lines']}
        self.assertIn('given', roles)
        self.assertIn('find', roles)

    def test_honest_failure_when_nothing_can_supply_gates(self):
        llm.configured = lambda cfg=None: True
        llm.complete = lambda messages, cfg=None, max_tokens=None: \
            json.dumps(self._gateless())
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk('uniqueq', 'ans', PASSAGES, [], cfg={})
        self.assertIn('No usable steps', str(cm.exception))


class SharedCacheTests(unittest.TestCase):
    """The persistent shared cache: lane walks only, stored attempt-free,
    re-personalised per student at serve time."""

    def setUp(self):
        self._configured = llm.configured
        self._complete = llm.complete
        self.store = {}
        fake = type(sys)('walk_cache')
        fake.get = lambda key: self.store.get(key)
        fake.put = lambda key, w: self.store.__setitem__(key, w)
        self._saved = sys.modules.get('walk_cache')
        sys.modules['walk_cache'] = fake
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete
        if self._saved is None:
            sys.modules.pop('walk_cache', None)
        else:
            sys.modules['walk_cache'] = self._saved

    def test_lane_walk_shared_and_repersonalised(self):
        llm.configured = lambda cfg=None: True
        calls = []
        llm.complete = lambda messages, cfg=None, max_tokens=None: (
            calls.append(1) or json.dumps(_good()))
        w1 = walk.generate_walk('unique q shared', 'ans', PASSAGES, [], cfg={},
                                attempt={'markedAnswer': 'B'})
        self.assertIn('You marked B', w1['opening']['attemptEcho'])
        self.assertEqual(len(self.store), 1)
        stored = next(iter(self.store.values()))
        self.assertNotIn('attemptEcho', stored['opening'])
        self.assertNotIn('attempt', stored['opening'])
        calls.clear()
        w2 = walk.generate_walk('unique q shared', 'ans', PASSAGES, [], cfg={},
                                attempt={'markedAnswer': 'D'})
        self.assertEqual(calls, [])
        self.assertIn('You marked D', w2['opening']['attemptEcho'])


class UniformityTests(unittest.TestCase):
    """Every generation, not most (staging drive, 2026-12-10): a fresh
    friction walk served spoken citations, no drawn figure and an
    empty concept list. The cleaner/checker/serve path now hold all
    three on every walk, cached ones included."""

    def _rolling(self, concepts=None, figure=None):
        steps = []
        for i in range(6):
            step = {'id': f's{i+1}', 'title': f'Idea {i+1}',
                    'lines': [{'id': f's{i+1}l1', 'role': 'derivation',
                               'text': 'pure rolling contact',
                               'narration': 'Pure rolling means the contact '
                                            'point is at rest. '
                                            '(20 ROTATION NOTES.pdf, p.13)'}],
                    'gate': {'id': f'g{i+1}', 'type': 'your-turn',
                             'prompt': 'Which friction?',
                             'options': ['static', 'kinetic'],
                             'correctIndex': 0}}
            if figure and i == 0:
                step['figure'] = figure
            steps.append(step)
        raw = {'opening': {'intro': 'Rolling or sliding?'},
               'reading': {'lines': [
                   {'id': 'r1', 'role': 'given', 'text': 'wheel radius R',
                    'narration': 'A wheel of radius R.'},
                   {'id': 'r2', 'role': 'find', 'text': 'find friction',
                    'narration': 'We find the friction.'}]},
               'steps': steps, 'keyPoints': ['Check slip first.'],
               'insight': 'Slip decides.', 'notes': {'answer': 'static'}}
        if concepts is not None:
            raw['concepts'] = concepts
        return raw

    def test_no_concepts_supplied_still_groups(self):
        w = walk.normalise_walk(self._rolling(), 'q', PASSAGES, [], 'id1')
        self.assertTrue(2 <= len(w['concepts']) <= 6)
        self.assertEqual(w['concepts'][0]['stepId'], 's1')
        self.assertLess(len(w['concepts']), len(w['steps']))

    def test_mirror_concepts_replaced_by_grouping(self):
        mirror = [{'id': f'c{i+1}', 'title': f'Idea {i+1}',
                   'stepId': f's{i+1}'} for i in range(6)]
        w = walk.normalise_walk(self._rolling(concepts=mirror), 'q',
                                PASSAGES, [], 'id2')
        self.assertLess(len(w['concepts']), 6)

    def test_rolling_without_figure_is_a_violation(self):
        w = walk.normalise_walk(self._rolling(), 'q', PASSAGES, [], 'id3')
        self.assertTrue(any('drawn figure' in v
                            for v in walk._violations(w)))

    def test_rolling_with_figure_and_no_spoken_citations(self):
        fig = {'kind': 'rolling', 'body': 'ring',
               'frictionDir': 'backward',
               'show': ['surface', 'body', 'forces', 'motion']}
        w = walk.normalise_walk(self._rolling(figure=fig), 'q',
                                PASSAGES, [], 'id4')
        self.assertEqual(walk._violations(w), [])
        for step in w['steps']:
            for line in step['lines']:
                self.assertNotIn('.pdf', line.get('narration') or '')

    def test_cached_dirty_walk_cleaned_on_serve(self):
        cached = self._rolling()
        cached['steps'] = [
            {'id': s['id'], 'title': s['title'], 'lines': s['lines']}
            for s in cached['steps']]
        served = walk._personalise(cached, None)
        self.assertTrue(2 <= len(served['concepts']) <= 6)
        self.assertNotIn('.pdf, p.', json.dumps(served))


if __name__ == '__main__':
    unittest.main()
