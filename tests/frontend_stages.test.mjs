// Visible-thinking stage tests: node --test tests/frontend_stages.test.mjs
// Drives the REAL SSE parser (web/src/lib/api.ts) and the real stage mapping
// (web/src/lib/agentStages.ts) — Node 24 strips the type-only TS syntax.
import test from 'node:test';
import assert from 'node:assert/strict';
import { streamChat } from '../web/src/lib/api.ts';
import { stageDisplay, stageToOrb, stageLabel } from '../web/src/lib/agentStages.ts';

function streamResponse(text, size = 7) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

const wire = (events) =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');

async function collect(events, size = 7) {
  const res = streamResponse(wire(events), size);
  globalThis.fetch = async () => res;
  const out = [];
  for await (const ev of streamChat(
    { question: 'q', mode: 'auto', kind: null, history: [] },
    new AbortController().signal,
  )) out.push(ev);
  return out;
}

/** What the orb would show, in order, for a stream (the App.tsx rule:
    only an agent event carrying a stage with a label repaints the orb). */
function orbTimeline(evs) {
  const seen = [];
  for (const ev of evs) {
    if (ev.type !== 'agent') continue;
    const shown = stageDisplay(ev);
    if (!ev.stage || !shown.statusText) continue;
    const last = seen[seen.length - 1];
    if (!last || last.orbState !== shown.orbState || last.statusText !== shown.statusText) {
      seen.push(shown);
    }
  }
  return seen;
}

test('agent stream drives >=3 distinct orb states in event order', async () => {
  const evs = await collect([
    ['agent_plan', { need: 'conical pendulum derivation', steps: [], stage: 'deriving' }],
    ['tool', { id: 'a1', name: 'search_notes', stage: 'searching', agent: true }],
    ['tool_result', { id: 'a1', name: 'search_notes', stage: 'searching', ok: true }],
    ['tool', { id: 'a2', name: 'open_page', stage: 'reading', agent: true }],
    ['tool_result', { id: 'a2', name: 'open_page', stage: 'reading', ok: true }],
    ['agent_satisfaction', { label: 'RELEVANT', satisfied: true, stage: 'checking' }],
    ['status', { stage: 'writing', message: 'Writing the answer' }],
    ['delta', { t: 'T = 2π√(L cosθ / g)' }],
    ['done', {}],
  ], 1);

  const timeline = orbTimeline(evs);
  assert.deepEqual(timeline, [
    { orbState: 'weaving', statusText: 'Working out the plan' },
    { orbState: 'searching', statusText: 'Searching the notes' },
    { orbState: 'connecting', statusText: 'Reading a page' },
    { orbState: 'solving', statusText: 'Checking the evidence' },
  ]);
  assert.ok(timeline.length >= 3, 'at least three distinct stages');
  // the non-agent events still arrive unchanged
  assert.deepEqual(
    evs.filter(e => e.type !== 'agent').map(e => e.type),
    ['status', 'delta', 'done'],
  );
});

test('tool name picks the honest search label', async () => {
  const evs = await collect([
    ['tool', { id: 'a1', name: 'search_pyq_bank', stage: 'searching', agent: true }],
    ['tool', { id: 'a2', name: 'web_search', stage: 'searching', agent: true }],
    ['done', {}],
  ]);
  assert.deepEqual(orbTimeline(evs).map(s => s.statusText),
    ['Searching the PYQ bank', 'Searching the web']);
});

test('a non-agent stream is unchanged (no agent events, no orb repaint)', async () => {
  const evs = await collect([
    ['status', { stage: 'planning', message: 'Preparing your evidence search' }],
    ['context', { passages: [], diagrams: [] }],
    ['delta', { t: 'hello' }],
    ['done', {}],
  ]);
  assert.deepEqual(evs.map(e => e.type), ['status', 'context', 'delta', 'done']);
  assert.equal(orbTimeline(evs).length, 0);
});

test('an agent event without a stage never repaints the orb', async () => {
  const evs = await collect([
    ['tool', { id: 'a1', name: 'search_notes', agent: true }],
    ['done', {}],
  ]);
  assert.equal(evs[0].type, 'agent');
  assert.equal(evs[0].stage, '');
  assert.equal(orbTimeline(evs).length, 0);
});

test('stage mapping only returns real OrbState values', () => {
  const allowed = new Set(['working', 'searching', 'solving', 'listening',
    'connecting', 'weaving', 'composing', 'breathing', 'shaping']);
  for (const stage of ['planning', 'searching', 'reading', 'deriving',
    'checking', 'reranking', 'retrying', 'writing', 'nonsense']) {
    assert.ok(allowed.has(stageToOrb(stage)), `${stage} → real OrbState`);
  }
  assert.equal(stageLabel('nonsense'), '');
  assert.equal(stageToOrb('writing'), 'composing');
  assert.equal(stageLabel('writing'), 'Writing the answer');
});
