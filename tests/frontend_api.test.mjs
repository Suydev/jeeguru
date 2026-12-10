// Dependency-free frontend transport tests: node --test tests/frontend_api.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sseChat } from '../jeeguru/static/js/api.js';

function streamResponse(text, size = 7) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('sends selected research depth, scope and history', async t => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', async () => streamResponse('event: done\ndata: {}\n\n'));
  const history = [{ role: 'user', content: 'earlier question' }];
  await sseChat({ question: 'friction', history, mode: 'deep', kind: 'notes', signal, onEvent() {} });
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/chat');
  assert.equal(options.signal, signal);
  assert.deepEqual(JSON.parse(options.body), { question: 'friction', history, mode: 'deep', kind: 'notes' });
});

test('dispatches status, evidence and unicode tokens across byte boundaries', async t => {
  const context = { passages: [], query_variants: ['μN'], evidence: { label: 'EMPTY' }, elapsed_ms: 120 };
  const events = [
    ['status', { stage: 'searching', message: 'Searching…' }],
    ['context', context], ['delta', { t: 'μ = tan θ' }], ['done', {}],
  ];
  const wire = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  t.mock.method(globalThis, 'fetch', async () => streamResponse(wire, 1));
  const received = [];
  await sseChat({ question: 'q', history: [], onEvent: (event, data) => received.push([event, data]) });
  assert.deepEqual(received, events);
});

test('ignores malformed events without dropping later evidence', async t => {
  t.mock.method(globalThis, 'fetch', async () => streamResponse(
    ': heartbeat\n\nevent: status\ndata: {broken\n\nevent: no_llm\ndata: {"message":"Offline"}\n\nevent: done\ndata: {}\n\n'));
  const received = [];
  await sseChat({ question: 'q', onEvent: event => received.push(event) });
  assert.deepEqual(received, ['no_llm', 'done']);
});

test('HTTP failures propagate for the chat error state', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('bad request', { status: 400 }));
  await assert.rejects(sseChat({ question: '', onEvent() {} }), /HTTP 400/);
});

test('abort propagates instead of looking like a completed answer', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('Aborted', 'AbortError'); });
  await assert.rejects(sseChat({ question: 'q', onEvent() {} }), { name: 'AbortError' });
});
