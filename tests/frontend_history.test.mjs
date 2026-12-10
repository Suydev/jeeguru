// Past-chats archive store tests: node --test tests/frontend_history.test.mjs
// history.js takes its storage explicitly, so a Map-backed fake stands in
// for localStorage; store.js itself is never touched at import time.
import test from 'node:test';
import assert from 'node:assert/strict';

const {
  CHATS_KEY, MAX_CHATS, MAX_ARCHIVE_BYTES,
  chatTitle, exchangeCount, loadChats, archiveChat, removeChat, trimChats,
} = await import('../jeeguru/static/js/history.js');

function fakeStorage() {
  const m = new Map();
  return {
    get: (k, fb = null) => (m.has(k) ? JSON.parse(m.get(k)) : fb),
    set: (k, v) => m.set(k, JSON.stringify(v)),
    del: (k) => m.delete(k),
    raw: () => m.get(CHATS_KEY),
  };
}

const convo = (q, a = 'an answer') => ([
  { role: 'user', content: q, mode: 'auto', kind: null },
  { role: 'assistant', content: a, q, ctx: null, note: '', noteKind: null, variants: [], vi: 0 },
]);

test('title comes from the first question, trimmed to one line', () => {
  assert.equal(chatTitle(convo('  What is\n limiting   friction? ')), 'What is limiting friction?');
  assert.equal(chatTitle(convo('x'.repeat(200))).length, 90);
  assert.equal(chatTitle([]), 'Untitled chat');
  assert.equal(chatTitle([{ role: 'assistant', content: 'a' }]), 'Untitled chat');
});

test('exchange count counts questions only', () => {
  assert.equal(exchangeCount([...convo('q1'), ...convo('q2')]), 2);
  assert.equal(exchangeCount([]), 0);
});

test('archive then load round-trips the exchange objects verbatim', () => {
  const s = fakeStorage();
  const msgs = convo('moment of inertia of a ring?');
  const entry = archiveChat(s, { msgs, now: 1000 });
  assert.ok(entry.id);
  assert.equal(entry.title, 'moment of inertia of a ring?');
  assert.equal(entry.exchanges, 1);
  const loaded = loadChats(s);
  assert.equal(loaded.length, 1);
  assert.deepEqual(loaded[0].msgs, msgs);
});

test('empty conversations are not archived', () => {
  const s = fakeStorage();
  assert.equal(archiveChat(s, { msgs: [] }), null);
  assert.equal(archiveChat(s, { msgs: [{ role: 'assistant', content: 'a' }] }), null);
  assert.deepEqual(loadChats(s), []);
});

test('re-archiving with the same id updates in place', () => {
  const s = fakeStorage();
  const e1 = archiveChat(s, { msgs: convo('q1'), now: 1000 });
  const longer = [...convo('q1'), ...convo('q2')];
  const e2 = archiveChat(s, { id: e1.id, msgs: longer, now: 2000 });
  assert.equal(e2.id, e1.id);
  assert.equal(e2.createdAt, 1000);
  assert.equal(e2.updatedAt, 2000);
  assert.equal(e2.exchanges, 2);
  assert.equal(loadChats(s).length, 1);
});

test('re-archiving identical content without an id does not duplicate', () => {
  const s = fakeStorage();
  archiveChat(s, { msgs: convo('same question'), now: 1000 });
  archiveChat(s, { msgs: convo('same question'), now: 2000 });
  assert.equal(loadChats(s).length, 1);
});

test('newest first, and the cap drops the oldest chats', () => {
  const s = fakeStorage();
  for (let i = 0; i < MAX_CHATS + 5; i++) {
    archiveChat(s, { msgs: convo(`question ${i}`), now: 1000 + i });
  }
  const loaded = loadChats(s);
  assert.equal(loaded.length, MAX_CHATS);
  assert.equal(loaded[0].title, `question ${MAX_CHATS + 4}`);
  assert.equal(loaded.at(-1).title, 'question 5');
});

test('the size guard drops the oldest until the archive fits', () => {
  const big = 'y'.repeat(30_000);
  const chats = [];
  for (let i = 0; i < 200; i++) {
    chats.push({ id: `c${i}`, title: 't', createdAt: i, updatedAt: i,
      exchanges: 1, msgs: convo('q', big) });
  }
  const out = trimChats(chats);
  assert.ok(out.length > 1 && out.length < 200);
  assert.ok(JSON.stringify(out).length <= MAX_ARCHIVE_BYTES);
  assert.equal(out[0].id, 'c199'); // newest kept
});

test('delete removes exactly one chat', () => {
  const s = fakeStorage();
  const a = archiveChat(s, { msgs: convo('keep me'), now: 1000 });
  const b = archiveChat(s, { msgs: convo('drop me'), now: 2000 });
  assert.equal(removeChat(s, b.id), true);
  assert.deepEqual(loadChats(s).map((c) => c.id), [a.id]);
  assert.equal(removeChat(s, 'nope'), false);
});

test('corrupt stored values load as an empty archive', () => {
  const s = fakeStorage();
  s.set(CHATS_KEY, { not: 'an array' });
  assert.deepEqual(loadChats(s), []);
  s.set(CHATS_KEY, [{ id: 42, msgs: 'nope' }, null, 'junk']);
  assert.deepEqual(loadChats(s), []);
});
