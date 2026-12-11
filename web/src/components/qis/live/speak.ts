// QIS Slice 3 — Speak doubts: voice in, gold box, return to exact line.
//
// Flow: student taps Speak while the teacher is talking -> barge-in callback
// fires FIRST (caller stops teacher voice + freezes pen at once), then the
// microphone listens (Web Speech, en-IN, tap-to-toggle, live transcript).
// Tap again / short silence -> doubt is sent -> gold box opens on the board
// anchored to the exact line where the student interrupted -> teacher
// answers inside it -> box closes -> return instruction names that same
// line, with the interrupted sentence to re-speak.
//
// Pure state + a thin recognition wrapper: no DOM rendering here. The
// recognition object is injectable, so tests drive a fake one in Node and
// the harness drives a fake one in the browser. Real browser use needs no
// wiring beyond constructing SpeakDoubts (it finds SpeechRecognition /
// webkitSpeechRecognition itself) and reacting to the callbacks.
//
// Spec: ~/workspace/jeeguru-qis-live-teacher/SPEC.md slice 3;
// engine design §2.5 (barge-in), §3.2 (voice in), §6.4 (return to line);
// outer design §3.6 (gold box), §4 (Speak UX).

/** Where the student interrupted. This exact line is where we return. */
export interface Anchor {
  lineId: string;
  /** Sentence the teacher was speaking; re-spoken on return. */
  sentence?: string;
  /** 0-1, how much of the line's ink was already on the board. */
  revealFraction?: number;
}

export type SpeakStatus =
  | "idle" // not listening, no doubt open
  | "listening" // microphone on, transcript building
  | "sending" // finished speaking; brief cancellable window
  | "doubt-open" // gold box open, teacher answering inside it
  | "returning" // gold box sealed; caller scrolls back + re-speaks
  | "unavailable" // no recogniser in this browser -> typed fallback
  | "denied"; // microphone permission denied -> typed fallback

export interface Transcript {
  /** Words the recogniser is sure about. */
  finalText: string;
  /** Words still being heard; shown faded, may change. */
  interimText: string;
  /** final + interim, ready to show in the caption strip. */
  displayText: string;
}

export interface Doubt {
  transcript: string;
  anchor: Anchor;
  source: "voice" | "typed" | "stuck-chip";
  /** Plain note for the model turn (engine §2.5 interruption note). */
  interruptionNote: string;
}

export interface GoldBox {
  open: boolean;
  /** Student's doubt, as the gold title. */
  title: string;
  anchorLineId: string;
  /** Teacher lines written inside the box. Max 8, then it auto-closes. */
  lines: string[];
  /** Extra doubt titles when a doubt lands inside an open box (depth 1). */
  subtitles: string[];
  sealed: boolean;
}

export interface ReturnInstruction {
  /** Scroll the board back to exactly this line and pulse it. */
  anchorLineId: string;
  /** Re-speak this before continuing (the interrupted sentence). */
  repeatText: string | null;
  pulse: true;
}

export interface SpeakSnapshot {
  status: SpeakStatus;
  transcript: Transcript;
  anchor: Anchor | null;
  goldBox: GoldBox | null;
  /** Gentle "I'm listening" prompt has been shown (no words yet). */
  promptShown: boolean;
  /** Plain-words message for the student, or null. Never mechanism words. */
  plainWords: string | null;
  doubtCount: number;
}

export type SpeakEvent =
  | { type: "barge-in"; anchor: Anchor }
  | { type: "listening"; anchor: Anchor }
  | { type: "transcript"; transcript: Transcript }
  | { type: "prompt"; plainWords: string }
  | { type: "sending"; transcript: string }
  | { type: "doubt"; doubt: Doubt; goldBox: GoldBox }
  | { type: "gold-line"; goldBox: GoldBox }
  | { type: "gold-subtitle"; goldBox: GoldBox }
  | { type: "return"; instruction: ReturnInstruction; goldBox: GoldBox }
  | { type: "cancelled"; anchor: Anchor | null }
  | { type: "unavailable"; plainWords: string }
  | { type: "denied"; plainWords: string };

/** Minimal shape of the browser recogniser we depend on. */
export interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionResultEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export interface RecognitionResultEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

export interface SpeakDeps {
  /** Defaults to the browser's SpeechRecognition / webkitSpeechRecognition. */
  recognitionFactory?: () => RecognitionLike | null;
  /** Called synchronously on Speak tap, BEFORE listening starts. Stop the
   *  teacher's voice and freeze the pen here — this is the barge-in. */
  onBargeIn?: (anchor: Anchor) => void;
  onDoubt?: (doubt: Doubt) => void;
  onReturn?: (instruction: ReturnInstruction) => void;
  onEvent?: (event: SpeakEvent) => void;
  lang?: string; // default "en-IN"
  /** Silence after >=3 words that auto-finishes. Default 2_800. */
  silenceMs?: number;
  /** No words at all -> gentle prompt. Default 6_000. */
  noSpeechMs?: number;
  /** Still no words -> quietly cancel back to teaching. Default 12_000. */
  cancelMs?: number;
  /** Cancellable "Sending…" window. Default 600. */
  sendingMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export const SPEAK_PLAIN_WORDS = {
  listening: "I'm listening — ask about this line",
  unavailable: "Voice isn't available here — type your doubt instead.",
  denied: "I can't use the microphone here — type your doubt instead.",
  sending: "Sending…",
} as const;

export const GOLD_BOX_MAX_LINES = 8;

function defaultRecognitionFactory(): RecognitionLike | null {
  const g = globalThis as unknown as Record<string, unknown>;
  const Ctor = (g["SpeechRecognition"] ?? g["webkitSpeechRecognition"]) as
    | (new () => RecognitionLike)
    | undefined;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function wordCount(text: string): number {
  const t = text.trim();
  return t.length === 0 ? 0 : t.split(/\s+/).length;
}

function joinParts(a: string, b: string): string {
  const left = a.trim();
  const right = b.trim();
  if (!left) return right;
  if (!right) return left;
  return `${left} ${right}`;
}

export class SpeakDoubts {
  private status: SpeakStatus = "idle";
  private anchor: Anchor | null = null;
  private finalText = "";
  private interimText = "";
  private promptShown = false;
  private plainWords: string | null = null;
  private goldBox: GoldBox | null = null;
  private doubtCount = 0;

  private recognition: RecognitionLike | null = null;
  private intentionalStop = false;
  private disposed = false;

  private deps: SpeakDeps;
  private lang: string;
  private silenceMs: number;
  private noSpeechMs: number;
  private cancelMs: number;
  private sendingMs: number;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (handle: unknown) => void;
  private timers: Record<string, unknown> = {};

  constructor(deps: SpeakDeps = {}) {
    this.deps = deps;
    this.lang = deps.lang ?? "en-IN";
    this.silenceMs = deps.silenceMs ?? 2_800;
    this.noSpeechMs = deps.noSpeechMs ?? 6_000;
    this.cancelMs = deps.cancelMs ?? 12_000;
    this.sendingMs = deps.sendingMs ?? 600;
    this.setTimer =
      deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown);
    this.clearTimer =
      deps.clearTimer ??
      ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  snapshot(): SpeakSnapshot {
    return {
      status: this.status,
      transcript: this.transcript(),
      anchor: this.anchor ? { ...this.anchor } : null,
      goldBox: this.goldBox
        ? {
            ...this.goldBox,
            lines: [...this.goldBox.lines],
            subtitles: [...this.goldBox.subtitles],
          }
        : null,
      promptShown: this.promptShown,
      plainWords: this.plainWords,
      doubtCount: this.doubtCount,
    };
  }

  transcript(): Transcript {
    return {
      finalText: this.finalText,
      interimText: this.interimText,
      displayText: joinParts(this.finalText, this.interimText),
    };
  }

  /**
   * Tap Speak. Barge-in fires first, synchronously, so the teacher's voice
   * stops before the microphone opens. Returns false when voice is not
   * available (caller opens the typed doubt box; same flow after that).
   */
  start(anchor: Anchor): boolean {
    if (this.disposed) return false;
    if (this.status === "listening") return true;
    if (this.status === "sending") {
      // Tap during "Sending…" cancels the send and keeps listening,
      // transcript intact (outer §4.2).
      this.clearTimerKey("sending");
      this.status = "listening";
      this.plainWords = null;
      this.openRecognition();
      // No silence timer until new words arrive: the student tapped to
      // get more time, so the same silence must not re-send the doubt.
      this.emit({ type: "listening", anchor: this.anchor as Anchor });
      return true;
    }

    // A doubt raised inside an open gold box must not steal the return
    // line: the original anchor keeps owning the return (depth 1).
    if (!(this.goldBox && this.goldBox.open)) this.anchor = { ...anchor };
    this.finalText = "";
    this.interimText = "";
    this.promptShown = false;
    this.plainWords = null;

    // Barge-in first, always — even if the mic then turns out unavailable,
    // the teacher must not keep talking over the student.
    this.emit({ type: "barge-in", anchor: { ...anchor } });
    if (this.deps.onBargeIn) this.deps.onBargeIn({ ...anchor });

    const factory = this.deps.recognitionFactory ?? defaultRecognitionFactory;
    this.recognition = factory();
    if (!this.recognition) {
      this.status = "unavailable";
      this.plainWords = SPEAK_PLAIN_WORDS.unavailable;
      this.emit({ type: "unavailable", plainWords: this.plainWords });
      return false;
    }
    this.status = "listening";
    this.openRecognition();
    this.armNoSpeechTimers();
    this.emit({ type: "listening", anchor: { ...anchor } });
    return true;
  }

  /** Tap-to-toggle: listening -> finish; sending -> back to listening. */
  toggle(anchor: Anchor): boolean {
    if (this.status === "listening") {
      this.finish();
      return true;
    }
    return this.start(anchor);
  }

  /** Tap again ("Done") or silence auto-finish lands here. */
  finish(): void {
    if (this.status !== "listening") return;
    const text = this.transcript().displayText;
    this.stopRecognition();
    this.clearTimerKey("silence");
    this.clearTimerKey("noSpeech");
    this.clearTimerKey("cancel");
    if (wordCount(text) === 0) {
      this.cancelListening();
      return;
    }
    this.status = "sending";
    this.plainWords = SPEAK_PLAIN_WORDS.sending;
    this.emit({ type: "sending", transcript: text });
    this.timers["sending"] = this.setTimer(() => {
      delete this.timers["sending"];
      if (this.status === "sending") this.submitDoubt(text, "voice");
    }, this.sendingMs);
  }

  /** Typed fallback (mic denied / no recogniser / student prefers typing). */
  submitTyped(text: string, anchor: Anchor): boolean {
    const clean = text.trim();
    if (!clean || this.disposed) return false;
    if (!(this.goldBox && this.goldBox.open)) this.anchor = { ...anchor };
    this.finalText = clean;
    this.interimText = "";
    this.submitDoubt(clean, "typed");
    return true;
  }

  /** Stuck chip / "?" button: same gold box, no microphone involved. */
  openStuckDoubt(title: string, anchor: Anchor): void {
    if (!(this.goldBox && this.goldBox.open)) this.anchor = { ...anchor };
    this.submitDoubt(title, "stuck-chip");
  }

  /** Teacher writes one line inside the gold box. 9th line auto-closes. */
  addGoldLine(line: string): GoldBox | null {
    if (!this.goldBox || !this.goldBox.open) return null;
    if (this.goldBox.lines.length >= GOLD_BOX_MAX_LINES) {
      this.closeGoldBox();
      return this.snapshot().goldBox;
    }
    this.goldBox.lines.push(line);
    this.emit({
      type: "gold-line",
      goldBox: this.snapshot().goldBox as GoldBox,
    });
    if (this.goldBox.lines.length >= GOLD_BOX_MAX_LINES) {
      // Box is full: seal it and return, same as a normal close.
      this.closeGoldBox();
    }
    return this.snapshot().goldBox;
  }

  /**
   * Close the gold box and return to the exact anchor line.
   * Also the "Back to the solution" pill (exit early).
   */
  closeGoldBox(): ReturnInstruction | null {
    if (!this.goldBox || !this.goldBox.open || !this.anchor) return null;
    this.goldBox.open = false;
    this.goldBox.sealed = true;
    this.status = "returning";
    this.plainWords = null;
    const instruction: ReturnInstruction = {
      anchorLineId: this.anchor.lineId,
      repeatText: this.anchor.sentence ?? null,
      pulse: true,
    };
    this.emit({
      type: "return",
      instruction,
      goldBox: this.snapshot().goldBox as GoldBox,
    });
    if (this.deps.onReturn) this.deps.onReturn(instruction);
    return instruction;
  }

  /** Caller has scrolled back + re-spoken; lesson continues from anchor. */
  markReturned(): void {
    if (this.status === "returning") {
      this.status = "idle";
      this.finalText = "";
      this.interimText = "";
      this.promptShown = false;
    }
  }

  /** Give up listening without a doubt (auto-cancel, or student backs out). */
  cancelListening(): void {
    if (this.status !== "listening" && this.status !== "sending") return;
    this.stopRecognition();
    this.clearAllTimers();
    this.status = "idle";
    this.plainWords = null;
    this.emit({ type: "cancelled", anchor: this.anchor ? { ...this.anchor } : null });
  }

  dispose(): void {
    this.disposed = true;
    this.stopRecognition();
    this.clearAllTimers();
  }

  // ---- internals -------------------------------------------------------

  private submitDoubt(text: string, source: Doubt["source"]): void {
    const anchor = this.anchor as Anchor;
    this.doubtCount += 1;
    this.plainWords = null;

    if (this.goldBox && this.goldBox.open) {
      // Doubt inside a doubt: same box, new gold subtitle. Never box-in-box,
      // and the original anchor still owns the return.
      this.goldBox.subtitles.push(text);
      this.status = "doubt-open";
      this.emit({
        type: "gold-subtitle",
        goldBox: this.snapshot().goldBox as GoldBox,
      });
    } else {
      this.goldBox = {
        open: true,
        title: text,
        anchorLineId: anchor.lineId,
        lines: [],
        subtitles: [],
        sealed: false,
      };
      this.status = "doubt-open";
    }

    const doubt: Doubt = {
      transcript: text,
      anchor: { ...anchor },
      source,
      interruptionNote:
        `Student interrupted after ${anchor.lineId}. ` +
        `Student said: '${text}'. Answer on the board inside a detour ` +
        `anchored at ${anchor.lineId}, then close it and continue from ` +
        `that exact line.`,
    };
    this.emit({
      type: "doubt",
      doubt,
      goldBox: this.snapshot().goldBox as GoldBox,
    });
    if (this.deps.onDoubt) this.deps.onDoubt(doubt);
  }

  private openRecognition(): void {
    if (!this.recognition) return;
    const rec = this.recognition;
    rec.lang = this.lang;
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => this.handleResult(event);
    rec.onerror = (event) => this.handleError(event.error);
    rec.onend = () => {
      // Browsers stop recognition on their own after silence. If we still
      // think we are listening and have words, treat it as finished.
      if (!this.intentionalStop && this.status === "listening") {
        if (wordCount(this.transcript().displayText) > 0) this.finish();
      }
    };
    this.intentionalStop = false;
    try {
      rec.start();
    } catch {
      // Already started (double tap race) — listening state already set.
    }
  }

  private stopRecognition(): void {
    if (!this.recognition) return;
    this.intentionalStop = true;
    try {
      this.recognition.stop();
    } catch {
      /* already stopped */
    }
  }

  private handleResult(event: RecognitionResultEventLike): void {
    if (this.status !== "listening") return;
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result[0].transcript;
      if (result.isFinal) {
        this.finalText = joinParts(this.finalText, text);
      } else {
        interim = joinParts(interim, text);
      }
    }
    this.interimText = interim;
    this.clearTimerKey("noSpeech");
    this.clearTimerKey("cancel");
    this.armSilenceTimer();
    this.emit({ type: "transcript", transcript: this.transcript() });
  }

  private handleError(error: string): void {
    if (error === "aborted" && this.intentionalStop) return;
    if (error === "no-speech") {
      // Same path as the no-words timer: prompt, then quiet cancel.
      this.showPrompt();
      return;
    }
    this.stopRecognition();
    this.clearAllTimers();
    if (error === "not-allowed" || error === "service-not-allowed") {
      this.status = "denied";
      this.plainWords = SPEAK_PLAIN_WORDS.denied;
      this.emit({ type: "denied", plainWords: this.plainWords });
    } else {
      this.status = "unavailable";
      this.plainWords = SPEAK_PLAIN_WORDS.unavailable;
      this.emit({ type: "unavailable", plainWords: this.plainWords });
    }
  }

  private armNoSpeechTimers(): void {
    this.timers["noSpeech"] = this.setTimer(() => {
      delete this.timers["noSpeech"];
      if (this.status === "listening" && wordCount(this.transcript().displayText) === 0) {
        this.showPrompt();
      }
    }, this.noSpeechMs);
    this.timers["cancel"] = this.setTimer(() => {
      delete this.timers["cancel"];
      if (this.status === "listening" && wordCount(this.transcript().displayText) === 0) {
        this.cancelListening();
      }
    }, this.cancelMs);
  }

  private showPrompt(): void {
    if (this.promptShown) return;
    this.promptShown = true;
    this.plainWords = SPEAK_PLAIN_WORDS.listening;
    this.emit({ type: "prompt", plainWords: this.plainWords });
  }

  private armSilenceTimer(): void {
    this.clearTimerKey("silence");
    if (wordCount(this.transcript().displayText) < 3) return;
    this.timers["silence"] = this.setTimer(() => {
      delete this.timers["silence"];
      if (this.status === "listening") this.finish();
    }, this.silenceMs);
  }

  private clearTimerKey(key: string): void {
    if (key in this.timers) {
      this.clearTimer(this.timers[key]);
      delete this.timers[key];
    }
  }

  private clearAllTimers(): void {
    for (const key of Object.keys(this.timers)) this.clearTimerKey(key);
  }

  private emit(event: SpeakEvent): void {
    if (!this.disposed && this.deps.onEvent) this.deps.onEvent(event);
  }
}

export function createSpeakDoubts(deps: SpeakDeps = {}): SpeakDoubts {
  return new SpeakDoubts(deps);
}
