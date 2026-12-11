// Slice 6 tests. Run: node --test session.test.ts   (Node ≥22, type-stripping)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LiveSession,
  MemoryStorage,
  ReplayScriptStore,
  SessionRestoreError,
  decidePhoneMode,
  limitsForLane,
  phoneSignalsFromNavigator,
  planReconnect,
  reconnectDelayMs,
  replayScriptKey,
  SESSION_LIMITS,
} from '../../src/components/qis/live/session.ts'

function fakeClock(start = 1_000_000) {
  let t = start
  return { now: () => t, advance: (ms: number) => { t += ms } }
}

function makeSession(extra: Record<string, unknown> = {}) {
  const clock = fakeClock()
  const storage = new MemoryStorage()
  const counted: unknown[] = []
  const session = new LiveSession({
    sessionId: 'sess-1',
    questionId: 'pv-diagram-13-3',
    storage,
    now: clock.now,
    onCountLesson: (info) => counted.push(info),
    ...extra,
  })
  return { session, clock, storage, counted }
}

// ------------------------------------------------------------------ limits

test('caps are exactly 40 rounds / 25 min / 6 doubts on the shared lane', () => {
  assert.equal(SESSION_LIMITS.maxRounds, 40)
  assert.equal(SESSION_LIMITS.maxTeachingMs, 25 * 60 * 1000)
  assert.equal(SESSION_LIMITS.maxDoubts, 6)
  assert.deepEqual(limitsForLane('shared'), { maxRounds: 40, maxTeachingMs: 1500000, maxDoubts: 6 })
})

test('round 40 is allowed, round 41 is refused with plain words + wrapUp', () => {
  const { session } = makeSession()
  for (let i = 1; i <= 40; i++) {
    const d = session.beginRound()
    assert.equal(d.ok, true, `round ${i}`)
    assert.equal(d.round, i)
  }
  const refused = session.beginRound()
  assert.equal(refused.ok, false)
  assert.equal(refused.reason, 'rounds')
  assert.equal(refused.status.wrapUp, true)
  assert.equal(refused.status.roundsLeft, 0)
  assert.match(refused.plainWords ?? '', /wrap up/)
  // Refusal does not consume anything.
  assert.equal(session.limitStatus().roundsUsed, 40)
})

test('25 minutes of teaching time caps the lesson; paused time is free', () => {
  const { session, clock } = makeSession()
  session.setState('teaching')
  session.startTeachingClock()
  clock.advance(20 * 60 * 1000)
  session.pause() // banks 20 min, clock stops
  clock.advance(60 * 60 * 1000) // an hour away must not count
  assert.equal(session.teachingMs(), 20 * 60 * 1000)
  assert.equal(session.beginRound().ok, true)

  session.resume()
  clock.advance(5 * 60 * 1000) // now exactly 25 min of teaching
  const refused = session.beginRound()
  assert.equal(refused.ok, false)
  assert.equal(refused.reason, 'time')
  assert.equal(refused.status.timeLeftMs, 0)
  assert.equal(refused.status.wrapUp, true)
})

test('6 doubts allowed, 7th refused, lesson itself continues', () => {
  const { session } = makeSession()
  for (let i = 0; i < 6; i++) assert.equal(session.registerDoubt().ok, true)
  const refused = session.registerDoubt()
  assert.equal(refused.ok, false)
  assert.equal(refused.reason, 'doubts')
  assert.equal(refused.status.wrapUp, false) // doubt cap alone never ends it
  assert.equal(session.beginRound().ok, true)
})

test('beginDoubt is atomic: refused doubt burns no round, capped lesson burns no doubt', () => {
  const { session } = makeSession()
  for (let i = 0; i < 6; i++) assert.equal(session.beginDoubt().ok, true)
  assert.equal(session.limitStatus().roundsUsed, 6)
  assert.equal(session.beginDoubt().ok, false)
  assert.equal(session.limitStatus().roundsUsed, 6) // unchanged

  const capped = makeSession().session
  for (let i = 0; i < 40; i++) capped.beginRound()
  const d = capped.beginDoubt()
  assert.equal(d.ok, false)
  assert.equal(d.reason, 'rounds')
  assert.equal(capped.limitStatus().doubtsUsed, 0) // unchanged
})

test('BYO lane: caps ×3', () => {
  assert.deepEqual(limitsForLane('byo'), { maxRounds: 120, maxTeachingMs: 4500000, maxDoubts: 18 })
  const { session } = makeSession({ lane: 'byo' })
  for (let i = 0; i < 41; i++) assert.equal(session.beginRound().ok, true)
})

// ---------------------------------------------------------------- counting

test('counting hook fires exactly once, as 1 walk', () => {
  const { session, counted } = makeSession()
  assert.equal(session.ensureCounted(), true)
  assert.equal(session.ensureCounted(), false)
  assert.equal(session.ensureCounted(), false)
  assert.equal(counted.length, 1)
  assert.deepEqual(counted[0], {
    sessionId: 'sess-1',
    questionId: 'pv-diagram-13-3',
    lang: 'en',
    lane: 'shared',
    startedAt: 1_000_000,
    walks: 1,
  })
})

test('resume / reconnect / doubts never re-count', () => {
  const { session, storage, counted } = makeSession()
  session.ensureCounted()
  session.beginDoubt()
  session.noteStreamDrop({ rng: () => 0 })
  session.noteStreamOk()
  session.save()

  const restored = LiveSession.loadForQuestion(storage, 'pv-diagram-13-3', {
    onCountLesson: (info) => counted.push(info),
  })
  assert.ok(restored)
  assert.equal(restored.isCounted, true)
  assert.equal(restored.ensureCounted(), false)
  assert.equal(counted.length, 1)
})

test('BYO lane never counts; a throwing hook leaves the session uncounted', () => {
  const byo = makeSession({ lane: 'byo' })
  assert.equal(byo.session.ensureCounted(), false)
  assert.equal(byo.counted.length, 0)

  let calls = 0
  const flaky = makeSession({
    onCountLesson: () => { calls++; if (calls === 1) throw new Error('server down') },
  })
  assert.throws(() => flaky.session.ensureCounted(), /server down/)
  assert.equal(flaky.session.isCounted, false)
  assert.equal(flaky.session.ensureCounted(), true) // retry works
  assert.equal(calls, 2)
})

// ------------------------------------------------------- resume exact line

test('serialize/restore returns to the exact line, paused, board intact', () => {
  const { session, clock } = makeSession()
  session.ensureCounted()
  session.setState('teaching')
  session.startTeachingClock()
  session.beginRound()
  session.appendBeat({ seq: 0, lineId: 'L1', kind: 'write', tex: 'n = 1 mol' })
  session.appendBeat({ seq: 1, lineId: 'L2', kind: 'write', tex: 'T_B = 2T_A' })
  session.appendBeat({ seq: 2, lineId: 'L3', kind: 'write', tex: 'Q_{AB} = \\tfrac32 P_0V_0' })
  session.markPlayed(1, 'L2', 4200) // student is mid-line L2; L3 not yet seen
  session.markOption('C', 'student-marked')
  session.setPlanDigest('7 steps; traps: Cp for A->B')
  clock.advance(90_000)

  const restored = LiveSession.restore(session.serialize())
  assert.equal(restored.state, 'paused') // never auto-plays on return
  assert.deepEqual(restored.cursor, { seq: 1, lineId: 'L2', beatOffsetMs: 4200 })
  assert.equal(restored.board.length, 3)
  assert.equal(restored.board[2].tex, 'Q_{AB} = \\tfrac32 P_0V_0')
  assert.deepEqual(restored.getOptionMarks(), { C: 'student-marked' })
  assert.equal(restored.planDigest, '7 steps; traps: Cp for A->B')
  assert.equal(restored.teachingMs(), 90_000) // clock folded in, not running
  assert.equal(restored.limitStatus().roundsUsed, 1)
  assert.equal(restored.resume(), 'teaching')
})

test('cursor never moves backwards; duplicate/stale beats are dropped', () => {
  const { session } = makeSession()
  assert.deepEqual(session.appendBeat({ seq: 5, lineId: 'L6', kind: 'write' }),
    { added: true, duplicate: false, stale: false })
  assert.deepEqual(session.appendBeat({ seq: 5, lineId: 'L6', kind: 'write', tex: 'again' }),
    { added: false, duplicate: true, stale: false })
  assert.deepEqual(session.appendBeat({ seq: 3, lineId: 'L4', kind: 'write' }),
    { added: false, duplicate: false, stale: true })
  assert.equal(session.board.length, 1)
  assert.equal(session.board[0].tex, undefined) // first copy wins

  session.markPlayed(5, 'L6')
  session.markPlayed(2, 'L3') // ignored
  assert.deepEqual(session.cursor, { seq: 5, lineId: 'L6', beatOffsetMs: 0 })
  assert.throws(() => session.appendBeat({ seq: -1, kind: 'write' }), /seq/)
})

test('localStorage-shaped save/load/loadForQuestion/clearSaved', () => {
  const { session, storage } = makeSession()
  session.appendBeat({ seq: 0, lineId: 'L1', kind: 'write', text: 'Given' })
  session.markPlayed(0, 'L1')
  const key = session.save()
  assert.equal(key, 'qis-live-session:sess-1')
  assert.equal(typeof storage.getItem(key), 'string')

  const byId = LiveSession.load(storage, 'sess-1')
  assert.equal(byId?.cursor.lineId, 'L1')
  const byQuestion = LiveSession.loadForQuestion(storage, 'pv-diagram-13-3')
  assert.equal(byQuestion?.sessionId, 'sess-1')
  assert.equal(LiveSession.loadForQuestion(storage, 'some-other-question'), null)
  assert.equal(LiveSession.load(storage, 'nope'), null)

  session.clearSaved()
  assert.equal(LiveSession.load(storage, 'sess-1'), null)
  assert.equal(LiveSession.loadForQuestion(storage, 'pv-diagram-13-3'), null)
})

test('corrupt or wrong-version saves fail loudly / tryRestore returns null', () => {
  assert.throws(() => LiveSession.restore('not json'), SessionRestoreError)
  assert.throws(() => LiveSession.restore('{"v":99}'), /version 99/)
  assert.throws(() => LiveSession.restore('{"v":1}'), SessionRestoreError)
  assert.equal(LiveSession.tryRestore('garbage'), null)
  assert.equal(LiveSession.tryRestore(null), null)

  const { session } = makeSession()
  session.appendBeat({ seq: 0, kind: 'write' })
  const snap = JSON.parse(session.serialize())
  snap.boardLog.push({ seq: 0, kind: 'write', tex: 'dup' }) // corrupt duplicate
  const restored = LiveSession.restore(JSON.stringify(snap))
  assert.equal(restored.board.length, 1) // deduped, not double-inked
})

test('a finished session restores as done, not paused', () => {
  const { session } = makeSession()
  session.finish()
  assert.equal(LiveSession.restore(session.serialize()).state, 'done')
})

// --------------------------------------------------------------- reconnect

test('backoff doubles from 0.5s, caps at 15s, jitter stays in [half, full]', () => {
  const full = { rng: () => 1 }
  assert.equal(reconnectDelayMs(1, full), 500)
  assert.equal(reconnectDelayMs(2, full), 1000)
  assert.equal(reconnectDelayMs(3, full), 2000)
  assert.equal(reconnectDelayMs(4, full), 4000)
  assert.equal(reconnectDelayMs(5, full), 8000)
  assert.equal(reconnectDelayMs(6, full), 15000) // capped, not 16000
  assert.equal(reconnectDelayMs(20, full), 15000)
  assert.equal(reconnectDelayMs(1, { rng: () => 0 }), 250)
  for (let i = 0; i < 50; i++) {
    const d = reconnectDelayMs(3)
    assert.ok(d >= 1000 && d <= 2000, `jittered delay ${d}`)
  }
})

test('planReconnect gives up after 6 attempts with plain words', () => {
  assert.equal(planReconnect(6, { rng: () => 0 }).giveUp, false)
  const giveUp = planReconnect(7)
  assert.equal(giveUp.giveUp, true)
  assert.equal(giveUp.delayMs, 0)
  assert.match(giveUp.plainWords, /board is saved/)
  assert.match(planReconnect(1).plainWords, /Picking up where we left off/)
})

test('session drop → reconnecting → ok returns to teaching; attempts reset', () => {
  const { session } = makeSession()
  session.setState('teaching')
  const p1 = session.noteStreamDrop({ rng: () => 1 })
  assert.equal(p1.delayMs, 500)
  assert.equal(session.state, 'reconnecting')
  const p2 = session.noteStreamDrop({ rng: () => 1 })
  assert.equal(p2.attempt, 2)
  assert.equal(p2.delayMs, 1000)
  session.noteStreamOk()
  assert.equal(session.state, 'teaching')
  assert.equal(session.reconnectAttemptCount, 0)

  for (let i = 0; i < 7; i++) session.noteStreamDrop({ rng: () => 0 })
  assert.equal(session.state, 'error') // board intact, Try again path
})

// ------------------------------------------------------------ replay cache

test('replay key is questionId|lang|scriptVersion, parts escaped', () => {
  assert.equal(
    replayScriptKey({ questionId: 'pv-1', lang: 'en', scriptVersion: 3 }),
    'pv-1|en|3',
  )
  assert.equal(
    replayScriptKey({ questionId: 'a|b', lang: 'hi', scriptVersion: 'v2' }),
    'a%7Cb|hi|v2',
  )
})

test('replay store put/get/has/remove round-trip; doubt beats stripped', () => {
  const store = new ReplayScriptStore(new MemoryStorage())
  const parts = { questionId: 'pv-1', lang: 'en', scriptVersion: 1 }
  assert.equal(store.get(parts), null)
  const { key } = store.put({
    ...parts, scriptVersion: '1', createdAt: 123,
    beats: [
      { seq: 0, lineId: 'L1', kind: 'write', tex: 'Given' },
      { seq: 1, kind: 'doubt', text: 'sir why is volume constant' },
      { seq: 2, kind: 'write', tex: 'answer 13/3', personal: true },
      { seq: 3, lineId: 'L2', kind: 'finish' },
    ],
  })
  assert.equal(key, 'pv-1|en|1')
  assert.equal(store.has(parts), true)
  const got = store.get(parts)
  assert.deepEqual(got?.beats.map((b) => b.seq), [0, 3]) // personal stripped
  assert.equal(store.get({ ...parts, lang: 'hi' }), null) // lang is part of key
  store.remove(parts)
  assert.equal(store.has(parts), false)
  assert.equal(store.get(parts), null)
})

test('replay store LRU-prunes, rejects oversize/empty, drops corrupt entries', () => {
  const storage = new MemoryStorage()
  const store = new ReplayScriptStore(storage, { maxEntries: 2 })
  const put = (id: string) => store.put({
    questionId: id, lang: 'en', scriptVersion: '1', createdAt: 1,
    beats: [{ seq: 0, kind: 'write' }],
  })
  put('q1'); put('q2')
  store.get({ questionId: 'q1', lang: 'en', scriptVersion: 1 }) // q1 now newest
  const { pruned } = put('q3')
  assert.deepEqual(pruned, ['q2|en|1'])
  assert.deepEqual(store.keys(), ['q1|en|1', 'q3|en|1'])
  assert.equal(store.has({ questionId: 'q2', lang: 'en', scriptVersion: 1 }), false)

  const tiny = new ReplayScriptStore(new MemoryStorage(), { maxBytes: 10 })
  assert.throws(() => tiny.put({
    questionId: 'q', lang: 'en', scriptVersion: '1', createdAt: 1,
    beats: [{ seq: 0, kind: 'write', tex: 'x'.repeat(100) }],
  }), /over the 10-byte cap/)
  assert.throws(() => store.put({
    questionId: 'q', lang: 'en', scriptVersion: '1', createdAt: 1, beats: [],
  }), /at least one beat/)

  storage.setItem('qis-replay:script:q1|en|1', 'corrupt{')
  assert.equal(store.get({ questionId: 'q1', lang: 'en', scriptVersion: 1 }), null)
  assert.equal(store.has({ questionId: 'q1', lang: 'en', scriptVersion: 1 }), false)
})

test('finished session → replay script; unfinished → null', () => {
  const { session } = makeSession()
  session.appendBeat({ seq: 0, lineId: 'L1', kind: 'write' })
  assert.equal(session.toReplayScript(1), null)
  session.finish()
  const script = session.toReplayScript(1)
  assert.equal(script?.questionId, 'pv-diagram-13-3')
  assert.equal(script?.scriptVersion, '1')
  assert.equal(script?.beats.length, 1)
})

// ------------------------------------------------------------- weak phone

test('strong phone → full mode', () => {
  const d = decidePhoneMode({
    hardwareConcurrency: 8, deviceMemoryGb: 8, effectiveType: '4g', downlinkMbps: 20,
  })
  assert.equal(d.mode, 'full')
  assert.equal(d.settings.penAnimation, true)
  assert.equal(d.settings.visionCheck, true)
  assert.equal(d.settings.diagramPrimitivesMax, 24)
})

test('data saver or 2g → captions-first, no vision upload', () => {
  for (const signals of [{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) {
    const d = decidePhoneMode(signals)
    assert.equal(d.mode, 'captions-first', JSON.stringify(signals))
    assert.equal(d.settings.captionsDefault, true)
    assert.equal(d.settings.visionCheck, false)
    assert.equal(d.settings.imageMaxPx, 768)
  }
})

test('low memory / few cores / 3g / slow download → lite', () => {
  for (const signals of [
    { deviceMemoryGb: 2 },
    { hardwareConcurrency: 2 },
    { effectiveType: '3g' },
    { downlinkMbps: 0.8 },
  ]) {
    const d = decidePhoneMode(signals)
    assert.equal(d.mode, 'lite', JSON.stringify(signals))
    assert.equal(d.settings.penAnimation, false)
    assert.equal(d.settings.diagramPrimitivesMax, 14)
    assert.ok(d.reasons.length > 0)
  }
})

test('reduced motion kills pen animation without downgrading a strong phone', () => {
  const d = decidePhoneMode({ hardwareConcurrency: 8, prefersReducedMotion: true })
  assert.equal(d.mode, 'full')
  assert.equal(d.settings.penAnimation, false)
  assert.equal(d.settings.visionCheck, true)
})

test('no signals at all → full (absence of evidence is not weakness)', () => {
  assert.equal(decidePhoneMode({}).mode, 'full')
  assert.deepEqual(phoneSignalsFromNavigator(null), {
    hardwareConcurrency: undefined, deviceMemoryGb: undefined,
    effectiveType: undefined, saveData: false, downlinkMbps: undefined,
    prefersReducedMotion: undefined,
  })
  const sig = phoneSignalsFromNavigator(
    { hardwareConcurrency: 4, deviceMemory: 4, connection: { effectiveType: '4g', saveData: true, downlink: 10 } },
    false,
  )
  assert.equal(sig.saveData, true)
  assert.equal(decidePhoneMode(sig).mode, 'captions-first') // saveData wins
})
