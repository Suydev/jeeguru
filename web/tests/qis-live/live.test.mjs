// Slice 2 tests — run: node live.test.mjs   (Node ≥22 strips TS types itself)
import assert from "node:assert/strict";
import {
  CAPS, TOOL_NAMES, TOOL_SCHEMAS, normalizeAction, validateAction, validateRound,
  splitPhrases, extractGivenFind, readingRitual, spokenize,
  normalizeAnswer, answersMatch, guardFinish, LiveSession,
} from "../../src/components/qis/live/live.ts";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("ok -", name); };
const say = "Now look at this carefully.";
const PV = "One mole of an ideal monatomic gas goes from A to B to C on the P-V diagram. " +
  "At A the pressure is P0 and volume is V0, at B the pressure is 2P0, and the temperature at C is 4 times the temperature at A. " +
  "What is the ratio of total heat absorbed from A to C to the internal energy at A?";

// ---- tool protocol: every tool has a schema and a valid example passes
const VALID = {
  speak: { tool: "speak", say },
  write_line: { tool: "write_line", role: "derivation", tex: "T_B = 2T_A", say: "T at B is twice T at A." },
  draw: { tool: "draw", say, height: "M", primitives: [
    { k: "axes", xLabel: "V", yLabel: "P", xTicks: [{ at: 0.5, label: "V0" }], yTicks: [{ at: 0.5, label: "P0" }] },
    { k: "line", from: [0.5, 0.5], to: [0.5, 1], arrow: true },
    { k: "label", at: [0.55, 0.5], text: "A" }, { k: "label", at: [0.55, 0.95], text: "B" },
  ] },
  highlight: { tool: "highlight", say, style: "underline", target: { kind: "question-phrase", spanId: "q2" } },
  mark_option: { tool: "mark_option", say, option: "C", mark: "student-marked" },
  ask_gate: { tool: "ask_gate", kind: "gate", prompt: "A to B: volume fixed. Heat uses which?",
    options: ["$C_V$", "$C_P$", "No heat"], correctIndex: 0, hint: "Work is zero here." },
  open_detour: { tool: "open_detour", say, title: "Where do CV and CP come from?" },
  close_detour: { tool: "close_detour", say },
  pin_image: { tool: "pin_image", say, imageId: "img-3", caption: "Your photo" },
  fix: { tool: "fix", say: "Wait, that arrow goes the other way.", targetId: "L2",
    action: "replace-line", write: { role: "derivation", tex: "Q_{AB}=\\tfrac32P_0V_0" } },
  finish: { tool: "finish", say: "So the ratio is thirteen by three.", answerTex: "\\dfrac{13}{3}",
    option: "C", keyPoint: "Split by process: constant V uses CV, constant P uses CP.",
    nextFocus: ["One more like this", "Why is CP bigger?"] },
};
t("all 11 brief tools exist with schemas", () => {
  assert.deepEqual([...TOOL_NAMES].sort(), Object.keys(VALID).sort());
  for (const n of TOOL_NAMES) assert.equal(TOOL_SCHEMAS[n].type, "object", n);
});
t("a valid example of every tool passes", () => {
  const ctx = { spanIds: ["q1", "q2"], imageIds: ["img-3"], lineIds: ["L2"],
    detourOpen: false, knownAnswer: { option: "C", answerTex: "13/3" } };
  for (const [name, a] of Object.entries(VALID)) {
    const c = name === "close_detour" ? { ...ctx, detourOpen: true } : ctx;
    const v = validateAction(a, c);
    assert.ok(v.ok, `${name}: ${v.errors.join("; ")}`);
  }
});
t("wire shapes normalise: {name,args} and OpenAI function call", () => {
  assert.equal(normalizeAction({ name: "speak", args: { say } }).tool, "speak");
  assert.equal(normalizeAction({ type: "function",
    function: { name: "speak", arguments: JSON.stringify({ say }) } }).say, say);
  assert.equal(normalizeAction("just plain text"), null);
  assert.equal(normalizeAction({ tool: "erase_board" }), null); // never a tool
});
t("plain text / unknown tool is rejected, not shown", () => {
  assert.ok(!validateAction("Here is the solution...").ok);
  assert.ok(!validateAction({ tool: "scroll_board", say }).ok);
});
t("say rules: required, ≤240, spoken words only, strip rule", () => {
  assert.ok(!validateAction({ tool: "speak", say: "" }).ok);
  assert.ok(!validateAction({ tool: "speak", say: "x".repeat(CAPS.say + 1) }).ok);
  assert.ok(!validateAction({ tool: "speak", say: "C_V = \\frac32 R" }).ok);
  assert.ok(!validateAction({ tool: "write_line", role: "given", text: "see youtube", say }).ok);
});
t("write_line caps and role enum", () => {
  assert.ok(!validateAction({ tool: "write_line", role: "magic", text: "x", say }).ok);
  assert.ok(!validateAction({ tool: "write_line", role: "given", say }).ok); // no text/tex
  assert.ok(!validateAction({ tool: "write_line", role: "given", tex: "$x=1$", say }).ok);
  assert.ok(!validateAction({ tool: "write_line", role: "given", text: "x".repeat(91), say }).ok);
});
t("draw: coords in 0–1, ≤24 primitives, overlapping labels named", () => {
  const bad = { tool: "draw", say, height: "M", primitives: [{ k: "line", from: [0, 0], to: [1.4, 1] }] };
  assert.ok(validateAction(bad).errors.some((e) => e.includes("0–1")));
  const many = { tool: "draw", say, height: "M",
    primitives: Array.from({ length: 25 }, () => ({ k: "label", at: [0.1, 0.1], text: "A" })) };
  assert.ok(!validateAction(many).ok);
  const overlap = { tool: "draw", say, height: "M", primitives: [
    { k: "label", at: [0.5, 0.5], text: "A" }, { k: "label", at: [0.51, 0.5], text: "B" }] };
  assert.ok(validateAction(overlap).errors.some((e) => e.includes('"A"') && e.includes('"B"')));
});
t("highlight/mark/pin/fix reference checks", () => {
  const ctx = { spanIds: ["q1"], imageIds: ["img-1"], lineIds: ["L1"], diagramIds: ["D1"] };
  assert.ok(!validateAction({ tool: "highlight", say, style: "pulse",
    target: { kind: "question-phrase", spanId: "q99" } }, ctx).ok);
  assert.ok(!validateAction({ tool: "pin_image", say, imageId: "https://x.test/a.png" }, ctx).ok);
  assert.ok(!validateAction({ tool: "pin_image", say, imageId: "img-9" }, ctx).ok);
  assert.ok(!validateAction({ tool: "fix", say, targetId: "L9", action: "strike" }, ctx).ok);
  assert.ok(!validateAction({ tool: "mark_option", say, option: "E", mark: "correct" }).ok);
});
t("ask_gate kinds: gate/focus/check-in rules", () => {
  assert.ok(validateAction({ tool: "ask_gate", kind: "focus", prompt: "Slow on what?",
    options: ["P-V graph", "Heat formulas", "Full speed"] }).ok);
  assert.ok(validateAction({ tool: "ask_gate", kind: "check-in", prompt: "Clear so far?" }).ok);
  assert.ok(!validateAction({ tool: "ask_gate", kind: "gate", prompt: "?", options: ["a", "a"], correctIndex: 0 }).ok);
  assert.ok(!validateAction({ tool: "ask_gate", kind: "gate", prompt: "?", options: ["a", "b"], correctIndex: 5 }).ok);
  assert.ok(!validateAction({ tool: "ask_gate", kind: "focus", prompt: "?", options: ["a", "b"], correctIndex: 0 }).ok);
});
t("detour depth 1 and close-without-open rejected", () => {
  assert.ok(!validateAction(VALID.open_detour, { detourOpen: true }).ok);
  assert.ok(!validateAction(VALID.close_detour, { detourOpen: false }).ok);
});

// ---- rounds: ≤6, end-of-round tools, two-strike truncation
const line = (n) => ({ tool: "write_line", role: "derivation", tex: `x_${n}=${n}`, say: `Line ${n}.` });
t("round cap: 7th action truncated, first 6 accepted", () => {
  const r = validateRound([1, 2, 3, 4, 5, 6, 7].map(line));
  assert.equal(r.accepted.length, 6); assert.ok(r.truncated);
  assert.match(r.truncationReason, /capped at 6/);
});
t("ask_gate / finish / draw-check must end the round", () => {
  for (const ender of [VALID.ask_gate, VALID.finish, { ...VALID.draw, check: true }]) {
    const r = validateRound([line(1), ender, line(2)],
      { knownAnswer: { option: "C", answerTex: "13/3" } });
    assert.equal(r.accepted.length, 2, ender.tool);
    assert.ok(r.truncated && r.rejected.length === 1);
  }
  assert.equal(validateRound([line(1), VALID.ask_gate]).endsWith, "ask_gate");
});
t("one invalid action is dropped, round continues; two truncate the rest", () => {
  const bad = { tool: "speak", say: "" };
  const r1 = validateRound([bad, line(1), line(2)]);
  assert.equal(r1.accepted.length, 2); assert.equal(r1.rejected.length, 1); assert.ok(!r1.truncated);
  const r2 = validateRound([bad, bad, line(1), line(2)]);
  assert.equal(r2.accepted.length, 0); assert.ok(r2.truncated);
  assert.match(r2.truncationReason, /two invalid/);
});
t("open→write→close detour inside one round; state tracked across actions", () => {
  const r = validateRound([VALID.open_detour, line(1), VALID.close_detour, line(2)]);
  assert.ok(r.ok, JSON.stringify(r.rejected));
  const r2 = validateRound([VALID.open_detour, VALID.open_detour]);
  assert.equal(r2.accepted.length, 1); // second open rejected
});

// ---- reading ritual
t("phrase splitter: offsets slice back to the phrase, decimals survive", () => {
  const stem = "A block of mass 4.5 kg slides, then stops. Find the friction force?";
  const phrases = splitPhrases(stem);
  assert.ok(phrases.length >= 3);
  for (const p of phrases) assert.equal(stem.slice(p.start, p.end), p.text);
  assert.ok(phrases.some((p) => p.text.includes("4.5 kg")), JSON.stringify(phrases));
  assert.deepEqual(phrases.map((p) => p.id), phrases.map((_, i) => `q${i + 1}`));
});
t("Given/Find on the P-V acceptance question", () => {
  const { given, find } = extractGivenFind(PV);
  assert.ok(given.some((g) => /monatomic/i.test(g)), given.join(" | "));
  assert.ok(given.some((g) => /2P0|4 times/.test(g)), given.join(" | "));
  assert.match(find, /ratio of total heat/i);
});
t("reading ritual steps highlight real spans; given/find lines validate", () => {
  const ritual = readingRitual(PV);
  assert.equal(ritual.steps.length, ritual.phrases.length);
  for (const s of ritual.steps) assert.ok(ritual.phrases.some((p) => p.id === s.highlightSpanId));
  for (const l of [...ritual.givenLines, ritual.findLine]) {
    const v = validateAction(l);
    assert.ok(v.ok, `${JSON.stringify(l)} → ${v.errors.join("; ")}`);
  }
  assert.equal(spokenize("T_C = 4 T_A"), "T C equals 4 T A");
});

// ---- answer guard
t("answer normalisation: fraction forms and decimals match", () => {
  assert.equal(normalizeAnswer("$\\dfrac{13}{3}$"), "(13)/(3)");
  assert.ok(answersMatch("\\dfrac{13}{3}", "13/3"));
  assert.ok(answersMatch("4.333333", "13/3"));
  assert.ok(answersMatch("\\sqrt{2}", "1.414214"));
  assert.ok(!answersMatch("19/5", "13/3"));
});
t("guard blocks wrong finish, passes right finish, warns when unverified", () => {
  const known = { option: "C", answerTex: "13/3" };
  const wrong = guardFinish({ ...VALID.finish, answerTex: "19/5", option: "A" }, known);
  assert.ok(wrong.blocked); assert.match(wrong.correctionNote, /Re-work the last step/);
  assert.ok(!guardFinish(VALID.finish, known).blocked);
  assert.ok(guardFinish(VALID.finish, undefined).warnings.length === 1);
  // and through round validation: blocked finish never reaches the board
  const r = validateRound([{ ...VALID.finish, option: "D" }], { knownAnswer: known });
  assert.equal(r.accepted.length, 0);
  assert.match(r.rejected[0].errors.join(" "), /answer guard/);
  // marking a wrong option correct is guarded too
  assert.ok(!validateAction({ tool: "mark_option", say, option: "A", mark: "correct" },
    { knownAnswer: known }).ok);
});

// ---- plan-hiding state machine, full lesson flow
t("plan stays hidden: reading continues until plan + reading both done", () => {
  const s = new LiveSession({ knownAnswer: { option: "C", answerTex: "13/3" },
    spanIds: splitPhrases(PV).map((p) => p.id), imageIds: ["img-3"] });
  s.start();
  assert.equal(s.snapshot().state, "reading");
  s.readingDone(); // plan still cooking → student still just sees reading
  assert.equal(s.snapshot().state, "reading");
  assert.ok(s.snapshot().waitingForTeacher);
  assert.ok(!JSON.stringify(s.snapshot()).includes("plan"), "snapshot leaks plan");
  s.planReady("SECRET steps: isochoric then isobaric");
  assert.equal(s.snapshot().state, "teaching");
  assert.ok(!JSON.stringify(s.snapshot()).includes("SECRET"), "snapshot leaks plan digest");
  assert.match(s.planDigestForModel(), /SECRET/); // model side still gets it
});
t("plan failure falls back and teaching still starts", () => {
  const s = new LiveSession();
  s.start(); s.planFailed(); s.readingDone();
  assert.equal(s.snapshot().state, "teaching");
});
t("full flow: round → gate → detour → finish, board ids and digest", () => {
  const s = new LiveSession({ knownAnswer: { option: "C", answerTex: "13/3" } });
  s.start(); s.planReady("p"); s.readingDone();
  let r = s.applyRound([line(1), VALID.ask_gate]);
  assert.ok(r.ok); s.playAll();
  assert.equal(s.state, "gate-wait"); assert.equal(s.snapshot().stage, "Solve");
  s.answerGate(); assert.equal(s.state, "teaching");
  r = s.applyRound([{ ...VALID.open_detour, anchorLineId: "L1" }, line(2), VALID.close_detour]);
  assert.ok(r.ok, JSON.stringify(r.rejected)); s.playAll();
  assert.equal(s.state, "teaching"); assert.equal(s.anchorLineId, "L1");
  assert.ok(s.board.some((b) => b.inDetour && b.id === "L2"));
  r = s.applyRound([VALID.finish]); assert.ok(r.ok); s.playAll();
  assert.equal(s.state, "done"); assert.equal(s.optionMarks.C, "correct");
  assert.match(s.boardDigest(), /L1/); assert.match(s.boardDigest(), /options C:correct/);
  s.reopen(); assert.equal(s.state, "teaching"); // chip/Speak reopens same session
});
t("barge-in drops queued actions, keeps board, anchors at last line", () => {
  const s = new LiveSession();
  s.start(); s.planReady("p"); s.readingDone();
  s.applyRound([line(1), line(2), line(3)]);
  s.playNext(); // L1 shown
  const { dropped, anchorLineId } = s.interrupt();
  assert.equal(dropped.length, 2); assert.equal(anchorLineId, "L1");
  assert.equal(s.state, "listening"); assert.equal(s.board.length, 1);
  s.doubtHeard(); assert.equal(s.state, "doubt-turn");
});
t("pause/resume and drop/reconnect return to the exact state", () => {
  const s = new LiveSession();
  s.start(); s.planReady("p"); s.readingDone();
  s.applyRound([VALID.ask_gate]); s.playAll();
  s.pause(); assert.equal(s.state, "paused");
  s.resume(); assert.equal(s.state, "gate-wait");
  s.streamDropped(); assert.equal(s.state, "reconnecting");
  s.reconnected(); assert.equal(s.state, "gate-wait");
});
t("queueLow fires at ≤2 queued (double-buffer trigger)", () => {
  const s = new LiveSession();
  s.start(); s.planReady("p"); s.readingDone();
  s.applyRound([line(1), line(2), line(3)]);
  assert.ok(!s.queueLow); s.playNext(); assert.ok(s.queueLow);
});

t("edge cases: non-list round, finish inside detour, detour 8-line cap", () => {
  assert.ok(!validateRound("teach me").ok);
  assert.ok(!validateAction(VALID.finish, { detourOpen: true,
    knownAnswer: { option: "C", answerTex: "13/3" } }).ok);
  const s = new LiveSession();
  s.start(); s.planReady("p"); s.readingDone();
  s.applyRound([VALID.open_detour]); s.playAll();
  // 8 detour lines already on board → next write triggers auto-close warning
  const r = validateRound([line(9)], { detourOpen: true, detourLines: 8 });
  assert.ok(r.warnings.some((w) => w.includes("auto-closes")));
});
t("empty stem ritual is safe; long phrase splits at a conjunction", () => {
  assert.deepEqual(splitPhrases(""), []);
  const long = "A particle moves along a straight line with a velocity that keeps " +
    "increasing steadily and its acceleration also changes with time while the " +
    "position is measured from a fixed origin on the same line";
  const phrases = splitPhrases(long);
  assert.ok(phrases.length >= 2 && phrases.every((p) => p.text.length <= 130),
    JSON.stringify(phrases.map((p) => p.text.length)));
});

t("regression: detour anchored at a line written earlier in the same round", () => {
  const s = new LiveSession({ knownAnswer: { option: "C", answerTex: "13/3" } });
  s.start(); s.planReady("p"); s.readingDone();
  const r = s.applyRound([line(1),
    { ...VALID.open_detour, anchorLineId: "L1" }, line(2), VALID.close_detour, VALID.ask_gate]);
  assert.ok(r.ok, JSON.stringify(r.rejected));
  s.playAll(); assert.equal(s.state, "gate-wait"); assert.equal(s.anchorLineId, "L1");
});

console.log(`\n${passed} tests passed`);
