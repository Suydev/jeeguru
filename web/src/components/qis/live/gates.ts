// QIS Slice 3 — ask_gate ("your turn") state.
//
// One gate = teacher asks, then waits. The student answers, says they are
// stuck, skips ("just teach me"), or asks a doubt instead (gate stays armed).
// This file is pure state: no DOM, no rendering, no maths rendering.
//
// Maths passthrough rule: option text is stored and handed back EXACTLY as
// given — "$C_V=\\tfrac32R$" stays byte-for-byte that string. We never
// escape, strip, trim, or rewrite it. Rendering the maths (and escaping it
// for HTML) is the board renderer's job, not this module's.
//
// Spec: ~/workspace/jeeguru-qis-live-teacher/SPEC.md slice 3;
// engine design §1.6 (ask), outer design §3.7 (gate presentation).

export type GateKind = "gate" | "focus" | "check-in";

export type GateStatus =
  | "waiting" // shown, student has not answered yet
  | "correct" // gate answered right
  | "wrong" // gate answered wrong (detour offered, not forced)
  | "chosen" // focus / check-in answered (no right or wrong)
  | "stuck" // student tapped "I'm stuck"
  | "skipped"; // student tapped "just teach me"

export interface GateOption {
  /** Stable id for the option; defaults to "opt-<index>". */
  id: string;
  /** Option text, verbatim. May contain TeX in $...$ for the renderer. */
  text: string;
}

export interface AskGateInput {
  id: string;
  /** Defaults to "gate". */
  kind?: GateKind;
  /** Shown on the board and spoken. Kept verbatim. */
  prompt: string;
  /**
   * Options as plain strings or {id, text}. "gate": 2-5. "focus": 2-4.
   * "check-in": optional; defaults to Clear / Not yet / Explain again.
   */
  options?: Array<string | { id?: string; text: string }>;
  /** Required for kind "gate"; must be absent for focus / check-in. */
  correctIndex?: number;
  /** Spoken only, after the idle nudge. Optional. */
  hint?: string;
  /** Board line this gate hangs off, so a stuck detour can return to it. */
  anchorLineId?: string;
}

export interface GateSnapshot {
  id: string;
  kind: GateKind;
  prompt: string;
  options: GateOption[];
  status: GateStatus;
  /** True while a detour / doubt covers the gate. Partial pick is kept. */
  suspended: boolean;
  /** Pick the student touched but has not confirmed (survives suspend). */
  partialIndex: number | null;
  selectedIndex: number | null;
  /** null until answered; for focus/check-in stays null (no right answer). */
  correct: boolean | null;
  hintShown: boolean;
  hint: string | null;
  /** Wrong answer -> offer the gold detour chip (pulse once, never force). */
  offerDetour: boolean;
  anchorLineId: string | null;
  startedAt: number;
  answeredAt: number | null;
  msToAnswer: number | null;
}

/** What the engine sends back to the model as the ask tool result. */
export type GateResult =
  | { answered: "option"; index: number; correct: boolean | null; msToAnswer: number }
  | { answered: "stuck"; anchorLineId: string | null; msToAnswer: number }
  | { answered: "skipped"; msToAnswer: number };

export type GateEvent =
  | { type: "waiting"; gate: GateSnapshot }
  | { type: "answered"; gate: GateSnapshot; result: GateResult }
  | { type: "stuck"; gate: GateSnapshot; result: GateResult }
  | { type: "skipped"; gate: GateSnapshot; result: GateResult }
  | { type: "hint"; gate: GateSnapshot; hint: string }
  | { type: "ask-instead"; gate: GateSnapshot }
  | { type: "suspended"; gate: GateSnapshot }
  | { type: "resumed"; gate: GateSnapshot };

export class GateError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "GateError";
    this.code = code;
  }
}

export interface GateDeps {
  now?: () => number;
  /** Note: the "waiting" event fires during construction, before the
   *  caller holds the gate — read event.gate, not your gate variable. */
  onEvent?: (event: GateEvent) => void;
  /** Idle time before the one gentle hint nudge. Default 45_000. 0 = never. */
  hintAfterMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

const CHECK_IN_OPTIONS: GateOption[] = [
  { id: "clear", text: "Clear" },
  { id: "not-yet", text: "Not yet" },
  { id: "explain-again", text: "Explain again" },
];

export const GATE_HINT_FALLBACK = "Want a hint? Tap the ?";

function normalizeOptions(input: AskGateInput, kind: GateKind): GateOption[] {
  if (kind === "check-in" && (input.options === undefined || input.options.length === 0)) {
    return CHECK_IN_OPTIONS.map((o) => ({ ...o }));
  }
  const raw = input.options ?? [];
  const min = 2;
  const max = kind === "focus" ? 4 : 5;
  if (raw.length < min || raw.length > max) {
    throw new GateError(
      "bad-options",
      `${kind} needs ${min}-${max} options, got ${raw.length}`,
    );
  }
  const seenText = new Set<string>();
  const seenId = new Set<string>();
  return raw.map((opt, i) => {
    const text = typeof opt === "string" ? opt : opt.text;
    const id = (typeof opt === "string" ? undefined : opt.id) ?? `opt-${i}`;
    if (typeof text !== "string" || text.length === 0) {
      throw new GateError("bad-options", `option ${i} has no text`);
    }
    // Distinctness is checked on the exact string; the string itself is
    // never changed (maths passthrough).
    if (seenText.has(text)) {
      throw new GateError("bad-options", `duplicate option text: ${text}`);
    }
    if (seenId.has(id)) {
      throw new GateError("bad-options", `duplicate option id: ${id}`);
    }
    seenText.add(text);
    seenId.add(id);
    return { id, text };
  });
}

export class AskGate {
  private kind: GateKind;
  private prompt: string;
  private options: GateOption[];
  private correctIndex: number | null;
  private hint: string | null;
  private anchorLineId: string | null;
  private gateId: string;

  private status: GateStatus = "waiting";
  private suspended = false;
  private partialIndex: number | null = null;
  private selectedIndex: number | null = null;
  private correct: boolean | null = null;
  private hintShown = false;
  private startedAt: number;
  private answeredAt: number | null = null;

  private now: () => number;
  private onEvent: ((event: GateEvent) => void) | undefined;
  private hintAfterMs: number;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (handle: unknown) => void;
  private hintTimer: unknown = null;
  /** Waiting time already banked before a suspend, for the hint clock. */
  private hintBankedMs = 0;
  private waitingSince: number;

  constructor(input: AskGateInput, deps: GateDeps = {}) {
    if (!input || typeof input.id !== "string" || input.id.length === 0) {
      throw new GateError("bad-gate", "gate needs an id");
    }
    if (typeof input.prompt !== "string" || input.prompt.length === 0) {
      throw new GateError("bad-gate", "gate needs a prompt");
    }
    this.gateId = input.id;
    this.kind = input.kind ?? "gate";
    this.prompt = input.prompt;
    this.options = normalizeOptions(input, this.kind);
    this.hint = input.hint ?? null;
    this.anchorLineId = input.anchorLineId ?? null;

    if (this.kind === "gate") {
      if (
        input.correctIndex === undefined ||
        !Number.isInteger(input.correctIndex) ||
        input.correctIndex < 0 ||
        input.correctIndex >= this.options.length
      ) {
        throw new GateError(
          "bad-correct-index",
          "gate needs correctIndex inside the options range",
        );
      }
      this.correctIndex = input.correctIndex;
    } else {
      if (input.correctIndex !== undefined) {
        throw new GateError(
          "bad-correct-index",
          `${this.kind} has no correct answer; correctIndex must be absent`,
        );
      }
      this.correctIndex = null;
    }

    this.now = deps.now ?? (() => Date.now());
    this.onEvent = deps.onEvent;
    this.hintAfterMs = deps.hintAfterMs ?? 45_000;
    this.setTimer =
      deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown);
    this.clearTimer =
      deps.clearTimer ??
      ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

    this.startedAt = this.now();
    this.waitingSince = this.startedAt;
    this.armHintTimer();
    this.emit({ type: "waiting", gate: this.snapshot() });
  }

  snapshot(): GateSnapshot {
    return {
      id: this.gateId,
      kind: this.kind,
      prompt: this.prompt,
      // Copies, so a caller mutating a snapshot cannot rewrite the gate.
      // Text inside each copy is still the exact original string.
      options: this.options.map((o) => ({ id: o.id, text: o.text })),
      status: this.status,
      suspended: this.suspended,
      partialIndex: this.partialIndex,
      selectedIndex: this.selectedIndex,
      correct: this.correct,
      hintShown: this.hintShown,
      hint: this.hint,
      offerDetour: this.status === "wrong",
      anchorLineId: this.anchorLineId,
      startedAt: this.startedAt,
      answeredAt: this.answeredAt,
      msToAnswer:
        this.answeredAt === null ? null : this.answeredAt - this.startedAt,
    };
  }

  /** Model-facing result; null while still waiting. */
  result(): GateResult | null {
    if (this.status === "waiting" || this.answeredAt === null) return null;
    const msToAnswer = this.answeredAt - this.startedAt;
    if (this.status === "stuck") {
      return { answered: "stuck", anchorLineId: this.anchorLineId, msToAnswer };
    }
    if (this.status === "skipped") {
      return { answered: "skipped", msToAnswer };
    }
    return {
      answered: "option",
      index: this.selectedIndex as number,
      correct: this.correct,
      msToAnswer,
    };
  }

  /** Touch a pick without confirming. Kept across a detour suspend. */
  select(index: number): GateSnapshot {
    this.assertIndex(index);
    if (this.status === "waiting" && !this.suspended) {
      this.partialIndex = index;
    }
    return this.snapshot();
  }

  /**
   * Confirm an answer. Double-taps after a terminal state are a no-op
   * (the first answer stands), so the UI never has to guard taps.
   */
  answer(index: number): GateSnapshot {
    this.assertIndex(index);
    if (this.status !== "waiting" || this.suspended) return this.snapshot();
    this.selectedIndex = index;
    this.partialIndex = index;
    if (this.kind === "gate") {
      this.correct = index === this.correctIndex;
      this.status = this.correct ? "correct" : "wrong";
    } else {
      this.correct = null;
      this.status = "chosen";
    }
    this.finish();
    this.emit({
      type: "answered",
      gate: this.snapshot(),
      result: this.result() as GateResult,
    });
    return this.snapshot();
  }

  answerById(id: string): GateSnapshot {
    const index = this.options.findIndex((o) => o.id === id);
    if (index === -1) throw new GateError("bad-index", `no option id ${id}`);
    return this.answer(index);
  }

  /** "I'm stuck" — ends the wait; caller opens the gold detour. */
  stuck(): GateSnapshot {
    if (this.status !== "waiting" || this.suspended) return this.snapshot();
    this.status = "stuck";
    this.finish();
    this.emit({
      type: "stuck",
      gate: this.snapshot(),
      result: this.result() as GateResult,
    });
    return this.snapshot();
  }

  /** "Just teach me" — ends the wait with no answer. */
  skip(): GateSnapshot {
    if (this.status !== "waiting" || this.suspended) return this.snapshot();
    this.status = "skipped";
    this.finish();
    this.emit({
      type: "skipped",
      gate: this.snapshot(),
      result: this.result() as GateResult,
    });
    return this.snapshot();
  }

  /**
   * Student taps Speak / "Ask instead" instead of answering.
   * The gate stays armed and waiting; it is NOT answered or skipped.
   */
  askInstead(): GateSnapshot {
    if (this.status === "waiting") {
      this.emit({ type: "ask-instead", gate: this.snapshot() });
    }
    return this.snapshot();
  }

  /** Hide the gate while a detour/doubt covers it. Partial pick is kept. */
  suspend(): GateSnapshot {
    if (!this.suspended && this.status === "waiting") {
      this.suspended = true;
      this.hintBankedMs += this.now() - this.waitingSince;
      this.disarmHintTimer();
      this.emit({ type: "suspended", gate: this.snapshot() });
    }
    return this.snapshot();
  }

  /** Gate reappears after the detour, partial pick intact. */
  resume(): GateSnapshot {
    if (this.suspended) {
      this.suspended = false;
      this.waitingSince = this.now();
      if (this.status === "waiting") this.armHintTimer();
      this.emit({ type: "resumed", gate: this.snapshot() });
    }
    return this.snapshot();
  }

  /** Stop timers (lesson ended / gate replaced). State stays readable. */
  dispose(): void {
    this.disarmHintTimer();
  }

  private assertIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.options.length) {
      throw new GateError(
        "bad-index",
        `option index ${index} outside 0-${this.options.length - 1}`,
      );
    }
  }

  private finish(): void {
    this.answeredAt = this.now();
    this.disarmHintTimer();
  }

  private armHintTimer(): void {
    if (this.hintAfterMs <= 0 || this.hintShown) return;
    const remaining = this.hintAfterMs - this.hintBankedMs;
    if (remaining <= 0) {
      this.fireHint();
      return;
    }
    this.disarmHintTimer();
    this.hintTimer = this.setTimer(() => {
      this.hintTimer = null;
      if (this.status === "waiting" && !this.suspended) this.fireHint();
    }, remaining);
  }

  private disarmHintTimer(): void {
    if (this.hintTimer !== null) {
      this.clearTimer(this.hintTimer);
      this.hintTimer = null;
    }
  }

  private fireHint(): void {
    if (this.hintShown) return; // once only, ever
    this.hintShown = true;
    this.emit({
      type: "hint",
      gate: this.snapshot(),
      hint: this.hint ?? GATE_HINT_FALLBACK,
    });
  }

  private emit(event: GateEvent): void {
    if (this.onEvent) this.onEvent(event);
  }
}

export function createGate(input: AskGateInput, deps: GateDeps = {}): AskGate {
  return new AskGate(input, deps);
}
