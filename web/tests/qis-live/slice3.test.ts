// QIS Slice 3 tests. Run: node --test slice3.test.ts   (Node >= 22, no deps)
import { test } from "node:test";
import assert from "node:assert/strict";
import { AskGate, GateError } from "../../src/components/qis/live/gates.ts";
import { SpeakDoubts, GOLD_BOX_MAX_LINES } from "../../src/components/qis/live/speak.ts";

// Manual clock + timers so 45s hints / silence windows test instantly.
function fakeClock(start = 1_000) {
  let now = start;
  let seq = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      seq += 1;
      pending.set(seq, { at: now + ms, fn });
      return seq;
    },
    clearTimer: (handle: unknown) => {
      pending.delete(handle as number);
    },
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        let nextId: number | null = null;
        let nextAt = Infinity;
        for (const [id, t] of pending) {
          if (t.at <= target && t.at < nextAt) {
            nextAt = t.at;
            nextId = id;
          }
        }
        if (nextId === null) break;
        const t = pending.get(nextId) as { at: number; fn: () => void };
        pending.delete(nextId);
        now = t.at;
        t.fn();
      }
      now = target;
    },
  };
}

const PV_GATE = {
  id: "g-heat-ab",
  prompt: "A to B — volume does not change. Heat here uses which?",
  options: ["$C_V$", "$C_P$", "No heat, work is zero"],
  correctIndex: 0,
  hint: "Volume is fixed, so think which heat capacity fits.",
  anchorLineId: "L7",
};

// ---------- gates ----------

test("gate: correct answer, result payload, msToAnswer", () => {
  const clock = fakeClock();
  const events: string[] = [];
  const gate = new AskGate(PV_GATE, {
    ...clock,
    onEvent: (e) => events.push(e.type),
  });
  assert.equal(gate.snapshot().status, "waiting");
  clock.advance(8_400);
  const snap = gate.answer(0);
  assert.equal(snap.status, "correct");
  assert.equal(snap.correct, true);
  assert.equal(snap.offerDetour, false);
  assert.deepEqual(gate.result(), {
    answered: "option",
    index: 0,
    correct: true,
    msToAnswer: 8_400,
  });
  assert.deepEqual(events, ["waiting", "answered"]);
});

test("gate: wrong answer offers detour, first answer stands on double tap", () => {
  const clock = fakeClock();
  const gate = new AskGate(PV_GATE, { ...clock });
  const snap = gate.answer(2); // the trap option
  assert.equal(snap.status, "wrong");
  assert.equal(snap.correct, false);
  assert.equal(snap.offerDetour, true);
  assert.equal(gate.answer(0).status, "wrong"); // no-op, not a re-answer
  assert.equal(gate.result()?.answered, "option");
});

test("gate: stuck and skip end the wait with model results", () => {
  const clock = fakeClock();
  const stuck = new AskGate(PV_GATE, { ...clock });
  clock.advance(3_000);
  assert.equal(stuck.stuck().status, "stuck");
  assert.deepEqual(stuck.result(), {
    answered: "stuck",
    anchorLineId: "L7",
    msToAnswer: 3_000,
  });

  const skipped = new AskGate({ ...PV_GATE, id: "g2" }, { ...clock });
  assert.equal(skipped.skip().status, "skipped");
  assert.equal(skipped.result()?.answered, "skipped");
});

test("gate: maths option text passes through byte-for-byte", () => {
  const clock = fakeClock();
  const maths = [
    "$C_V=\\tfrac32R$",
    "$Q_{AB}=\\tfrac32P_0V_0$  <check> & \"quotes\"",
    "13/3",
  ];
  const gate = new AskGate(
    { id: "g-maths", prompt: "Pick", options: maths, correctIndex: 1 },
    { ...clock },
  );
  assert.deepEqual(
    gate.snapshot().options.map((o) => o.text),
    maths,
  );
  // Mutating a snapshot copy must not rewrite the gate.
  gate.snapshot().options[0].text = "hacked";
  assert.equal(gate.snapshot().options[0].text, maths[0]);
});

test("gate: validation — counts, correctIndex, duplicates", () => {
  const clock = fakeClock();
  const bad = (input: object) => () =>
    new AskGate(input as never, { ...clock });
  assert.throws(bad({ id: "x", prompt: "p", options: ["only"], correctIndex: 0 }), GateError);
  assert.throws(
    bad({ id: "x", prompt: "p", options: ["a", "b", "c", "d", "e", "f"], correctIndex: 0 }),
    GateError,
  );
  assert.throws(bad({ id: "x", prompt: "p", options: ["a", "b"] }), GateError); // no correctIndex
  assert.throws(
    bad({ id: "x", prompt: "p", options: ["a", "b"], correctIndex: 2 }),
    GateError,
  );
  assert.throws(
    bad({ id: "x", prompt: "p", options: ["$C_V$", "$C_V$"], correctIndex: 0 }),
    GateError,
  );
  assert.throws(
    bad({ id: "x", kind: "focus", prompt: "p", options: ["a", "b"], correctIndex: 0 }),
    GateError,
  );
  const gate = new AskGate(PV_GATE, { ...clock });
  assert.throws(() => gate.answer(9), GateError);
  assert.throws(() => gate.answerById("nope"), GateError);
});

test("gate: focus and check-in have no right/wrong", () => {
  const clock = fakeClock();
  const focus = new AskGate(
    {
      id: "f1",
      kind: "focus",
      prompt: "What shall we nail first?",
      options: ["Heat in A to B", "Why $C_P$ is bigger"],
    },
    { ...clock },
  );
  const snap = focus.answer(1);
  assert.equal(snap.status, "chosen");
  assert.equal(snap.correct, null);

  const checkIn = new AskGate(
    { id: "c1", kind: "check-in", prompt: "Clear so far?" },
    { ...clock },
  );
  assert.deepEqual(
    checkIn.snapshot().options.map((o) => o.id),
    ["clear", "not-yet", "explain-again"],
  );
  assert.equal(checkIn.answerById("not-yet").status, "chosen");
});

test("gate: hint fires once at 45s idle, never after answering", () => {
  const clock = fakeClock();
  const hints: string[] = [];
  const gate = new AskGate(PV_GATE, {
    ...clock,
    onEvent: (e) => {
      if (e.type === "hint") hints.push(e.hint);
    },
  });
  clock.advance(44_999);
  assert.deepEqual(hints, []);
  clock.advance(1);
  assert.deepEqual(hints, [PV_GATE.hint]);
  clock.advance(120_000);
  assert.equal(hints.length, 1); // once only
  assert.equal(gate.snapshot().status, "waiting"); // hint does not answer

  const clock2 = fakeClock();
  const hints2: string[] = [];
  const gate2 = new AskGate(PV_GATE, {
    ...clock2,
    onEvent: (e) => {
      if (e.type === "hint") hints2.push(e.hint);
    },
  });
  gate2.answer(0);
  clock2.advance(60_000);
  assert.deepEqual(hints2, []);
});

test("gate: ask-instead keeps gate armed; suspend keeps partial pick", () => {
  const clock = fakeClock();
  const events: string[] = [];
  const gate = new AskGate(PV_GATE, {
    ...clock,
    onEvent: (e) => events.push(e.type),
  });
  gate.select(1);
  gate.askInstead();
  assert.equal(gate.snapshot().status, "waiting");
  gate.suspend(); // detour covers the gate
  assert.equal(gate.snapshot().suspended, true);
  assert.equal(gate.answer(1).status, "waiting"); // hidden gate can't answer
  clock.advance(90_000); // hint clock is paused while suspended
  assert.equal(gate.snapshot().hintShown, false);
  gate.resume();
  assert.equal(gate.snapshot().partialIndex, 1); // pick intact
  assert.equal(gate.answer(1).status, "wrong");
  assert.ok(events.includes("ask-instead"));
});

// ---------- speak ----------

function fakeRecognition() {
  const rec = {
    lang: "",
    interimResults: false,
    continuous: false,
    maxAlternatives: 0,
    onresult: null as null | ((e: never) => void),
    onerror: null as null | ((e: { error: string }) => void),
    onend: null as null | (() => void),
    started: false,
    stopped: false,
    start() {
      rec.started = true;
    },
    stop() {
      rec.stopped = true;
    },
    abort() {},
    say(text: string, isFinal: boolean) {
      rec.onresult?.({
        resultIndex: 0,
        results: [{ isFinal, 0: { transcript: text } }],
      } as never);
    },
    fail(error: string) {
      rec.onerror?.({ error });
    },
  };
  return rec;
}

const ANCHOR = {
  lineId: "L7",
  sentence: "So for A to B, heat is C V times delta T.",
  revealFraction: 0.6,
};

test("speak: barge-in fires before mic opens, en-IN set, live transcript", () => {
  const clock = fakeClock();
  const rec = fakeRecognition();
  const order: string[] = [];
  const speak = new SpeakDoubts({
    ...clock,
    recognitionFactory: () => {
      order.push("factory");
      return rec as never;
    },
    onBargeIn: (anchor) => order.push(`barge-in:${anchor.lineId}`),
  });
  assert.equal(speak.start(ANCHOR), true);
  assert.deepEqual(order, ["barge-in:L7", "factory"]); // teacher stops first
  assert.equal(rec.lang, "en-IN");
  assert.equal(rec.interimResults, true);
  assert.equal(rec.started, true);
  assert.equal(speak.snapshot().status, "listening");

  rec.say("why is volume", false);
  assert.equal(speak.transcript().interimText, "why is volume");
  rec.say("why is volume constant here", true);
  assert.equal(speak.transcript().finalText, "why is volume constant here");
  assert.equal(speak.transcript().displayText, "why is volume constant here");
});

test("speak: tap done -> sending -> gold box -> return to exact line", () => {
  const clock = fakeClock();
  const rec = fakeRecognition();
  const doubts: string[] = [];
  const returns: string[] = [];
  const speak = new SpeakDoubts({
    ...clock,
    recognitionFactory: () => rec as never,
    onDoubt: (d) => doubts.push(d.interruptionNote),
    onReturn: (r) => returns.push(`${r.anchorLineId}|${r.repeatText}`),
  });
  speak.start(ANCHOR);
  rec.say("why is C P bigger than C V", true);
  speak.toggle(ANCHOR); // tap again = done
  assert.equal(speak.snapshot().status, "sending");
  clock.advance(600);
  const snap = speak.snapshot();
  assert.equal(snap.status, "doubt-open");
  assert.equal(snap.goldBox?.open, true);
  assert.equal(snap.goldBox?.title, "why is C P bigger than C V");
  assert.equal(snap.goldBox?.anchorLineId, "L7");
  assert.match(doubts[0], /interrupted after L7/);

  speak.addGoldLine("Monatomic: U = 3/2 RT");
  speak.addGoldLine("So C_P = C_V + R = 5/2 R");
  const instruction = speak.closeGoldBox();
  assert.deepEqual(instruction, {
    anchorLineId: "L7",
    repeatText: ANCHOR.sentence,
    pulse: true,
  });
  assert.equal(speak.snapshot().goldBox?.sealed, true);
  assert.deepEqual(returns, [`L7|${ANCHOR.sentence}`]);
  speak.markReturned();
  assert.equal(speak.snapshot().status, "idle");
});

test("speak: silence after 3+ words auto-finishes; sending tap cancels send", () => {
  const clock = fakeClock();
  const rec = fakeRecognition();
  const speak = new SpeakDoubts({
    ...clock,
    recognitionFactory: () => rec as never,
  });
  speak.start(ANCHOR);
  rec.say("what is R value", true);
  clock.advance(2_800);
  assert.equal(speak.snapshot().status, "sending");
  speak.start(ANCHOR); // tap during sending = keep listening, keep words
  assert.equal(speak.snapshot().status, "listening");
  assert.equal(speak.transcript().finalText, "what is R value");
  clock.advance(10_000); // no stray send fires
  assert.equal(speak.snapshot().status, "listening");
});

test("speak: no words -> prompt at 6s, quiet cancel at 12s", () => {
  const clock = fakeClock();
  const rec = fakeRecognition();
  const events: string[] = [];
  const speak = new SpeakDoubts({
    ...clock,
    recognitionFactory: () => rec as never,
    onEvent: (e) => events.push(e.type),
  });
  speak.start(ANCHOR);
  clock.advance(6_000);
  assert.equal(speak.snapshot().promptShown, true);
  assert.equal(speak.snapshot().status, "listening");
  clock.advance(6_000);
  assert.equal(speak.snapshot().status, "idle");
  assert.ok(events.includes("prompt"));
  assert.ok(events.includes("cancelled"));
});

test("speak: mic denied / no recogniser -> plain words + typed fallback works", () => {
  const clock = fakeClock();
  const rec = fakeRecognition();
  const denied = new SpeakDoubts({
    ...clock,
    recognitionFactory: () => rec as never,
  });
  denied.start(ANCHOR);
  rec.fail("not-allowed");
  assert.equal(denied.snapshot().status, "denied");
  assert.match(denied.snapshot().plainWords ?? "", /type your doubt/);
  assert.equal(denied.submitTyped("why constant volume?", ANCHOR), true);
  assert.equal(denied.snapshot().goldBox?.anchorLineId, "L7");

  const none = new SpeakDoubts({ ...clock, recognitionFactory: () => null });
  let barged = false;
  const none2 = new SpeakDoubts({
    ...clock,
    recognitionFactory: () => null,
    onBargeIn: () => {
      barged = true;
    },
  });
  assert.equal(none.start(ANCHOR), false);
  assert.equal(none.snapshot().status, "unavailable");
  assert.equal(none2.start(ANCHOR), false);
  assert.equal(barged, true); // teacher still stops talking
});

test("speak: doubt inside gold box = subtitle, depth 1, anchor unchanged", () => {
  const clock = fakeClock();
  const speak = new SpeakDoubts({ ...clock, recognitionFactory: () => null });
  speak.openStuckDoubt("Where do C_V and C_P come from?", ANCHOR);
  speak.addGoldLine("Each degree: 1/2 RT per mole");
  speak.submitTyped("and what is a degree of freedom?", {
    lineId: "L99", // even if caller passes a newer line, return stays L7
  });
  const box = speak.snapshot().goldBox;
  assert.deepEqual(box?.subtitles, ["and what is a degree of freedom?"]);
  assert.equal(box?.anchorLineId, "L7");
  assert.equal(speak.closeGoldBox()?.anchorLineId, "L7");
});

test("speak: gold box auto-closes at 8 lines and returns", () => {
  const clock = fakeClock();
  const speak = new SpeakDoubts({ ...clock, recognitionFactory: () => null });
  speak.openStuckDoubt("Stuck here", ANCHOR);
  for (let i = 0; i < GOLD_BOX_MAX_LINES; i += 1) {
    speak.addGoldLine(`line ${i + 1}`);
  }
  const snap = speak.snapshot();
  assert.equal(snap.goldBox?.lines.length, GOLD_BOX_MAX_LINES);
  assert.equal(snap.goldBox?.sealed, true);
  assert.equal(snap.status, "returning");
});
