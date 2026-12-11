// QIS Slice 2 — live teacher engine core (no UI, no network, no storage).
// Source of truth: ~/workspace/jeeguru-qis-live-teacher/SPEC.md +
// design-opus-engine.md §1–§2, §5, §8. Tool names follow the slice brief
// (speak/write_line/ask_gate/open_detour/close_detour/fix); they map to the
// design doc's say/write/ask/detour(open|close)/amend.
//
// Rules baked in here:
// - A round (one model turn) is at most 6 actions. Plain text is not an action.
// - ask_gate, finish, and draw{check:true} must end the round; anything after
//   them is truncated (never shown to the student).
// - Two invalid actions in one round truncate the rest of the round.
// - Board is append-only: fix strikes through, nothing is erased.
// - The hidden plan never appears in the student-visible snapshot.
// - finish is blocked when it disagrees with the known correct answer.

export type OptionLetter = "A" | "B" | "C" | "D";
export type LineRole = "given" | "find" | "derivation" | "key-point" | "correct" | "wrong";
export type Lang = "en" | "hi";

export interface SpeakAction { tool: "speak"; say: string; lang?: Lang }
export interface WriteLineAction {
  tool: "write_line"; role: LineRole; say: string;
  text?: string; tex?: string; referBack?: string; lang?: Lang;
}
export type PrimitiveKind =
  | "axes" | "line" | "curve" | "shape" | "label" | "angle" | "shade" | "template";
export interface Primitive {
  k: PrimitiveKind;
  from?: [number, number]; to?: [number, number]; at?: [number, number];
  points?: [number, number][];
  text?: string; tex?: string; name?: string; shape?: string;
  xLabel?: string; yLabel?: string;
  xTicks?: { at: number; label: string }[]; yTicks?: { at: number; label: string }[];
  arrow?: boolean; dashed?: boolean; tone?: "main" | "accent" | "muted";
  anchor?: "ne" | "nw" | "se" | "sw" | "n" | "s" | "e" | "w";
  w?: number; h?: number; rotate?: number; fromDeg?: number; toDeg?: number; label?: string;
}
export interface DrawAction {
  tool: "draw"; say: string; height: "S" | "M" | "L";
  primitives: Primitive[]; check?: boolean; lang?: Lang;
}
export type HighlightTarget =
  | { kind: "question-phrase"; spanId: string }
  | { kind: "option"; option: OptionLetter }
  | { kind: "line"; lineId: string }
  | { kind: "diagram-part"; diagramId: string; label: string };
export interface HighlightAction {
  tool: "highlight"; say: string; target: HighlightTarget;
  style: "highlight" | "underline" | "circle" | "pulse"; lang?: Lang;
}
export interface MarkOptionAction {
  tool: "mark_option"; say: string; option: OptionLetter;
  mark: "eliminate" | "correct" | "student-marked" | "restore"; lang?: Lang;
}
export interface AskGateAction {
  tool: "ask_gate"; kind: "gate" | "focus" | "check-in"; prompt: string;
  options?: string[]; correctIndex?: number; hint?: string; lang?: Lang;
}
export interface OpenDetourAction {
  tool: "open_detour"; say: string; title: string; anchorLineId?: string; lang?: Lang;
}
export interface CloseDetourAction { tool: "close_detour"; say: string; lang?: Lang }
export interface PinImageAction {
  tool: "pin_image"; say: string; imageId: string; caption?: string; lang?: Lang;
}
export interface FixAction {
  tool: "fix"; say: string; targetId: string;
  action: "strike" | "replace-line" | "redraw";
  write?: { role: LineRole; text?: string; tex?: string };
  draw?: { height: "S" | "M" | "L"; primitives: Primitive[] };
  lang?: Lang;
}
export interface FinishAction {
  tool: "finish"; say: string; answerTex: string; option?: OptionLetter;
  keyPoint: string; nextFocus?: string[]; lang?: Lang;
}
export type LiveAction =
  | SpeakAction | WriteLineAction | DrawAction | HighlightAction | MarkOptionAction
  | AskGateAction | OpenDetourAction | CloseDetourAction | PinImageAction
  | FixAction | FinishAction;
export type ToolName = LiveAction["tool"];

export const TOOL_NAMES: ToolName[] = [
  "speak", "write_line", "draw", "highlight", "mark_option", "ask_gate",
  "open_detour", "close_detour", "pin_image", "fix", "finish",
];

export const CAPS = {
  roundActions: 6, say: 240, text: 90, tex: 160, prompt: 160, hint: 160,
  optionText: 60, title: 60, caption: 80, answerTex: 80, keyPoint: 120,
  primitives: 24, detourLines: 8, tickLabel: 6,
} as const;

// Standing strip rule: the notes author's name and any video/channel mention
// never reach a student surface.
const BANNED = [/ambarish/i, /youtube/i, /youtu\.be/i, /\\href/, /\\includegraphics/];
const SAY_FORBIDDEN = /[\\$^_{}]/;

export interface KnownAnswer { option?: OptionLetter; answerTex?: string }
export interface ValidateContext {
  knownAnswer?: KnownAnswer;
  lineIds?: string[]; diagramIds?: string[]; imageIds?: string[]; spanIds?: string[];
  detourOpen?: boolean; detourLines?: number; hasDerivation?: boolean;
}
export interface Validation { ok: boolean; errors: string[]; warnings: string[] }

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** Accept the model wire shape {name, args} (or {tool, ...flat}) → flat action. */
export function normalizeAction(raw: unknown): LiveAction | null {
  if (!isObj(raw)) return null;
  if (str(raw.tool) && (TOOL_NAMES as string[]).includes(raw.tool)) {
    return raw as unknown as LiveAction;
  }
  const name = raw.name;
  if (str(name) && (TOOL_NAMES as string[]).includes(name) && isObj(raw.args)) {
    return { tool: name, ...raw.args } as unknown as LiveAction;
  }
  // OpenAI-style function call: {type:"function", function:{name, arguments:"{...}"}}
  if (isObj(raw.function) && str(raw.function.name)) {
    let args: unknown = raw.function.arguments;
    if (typeof args === "string") { try { args = JSON.parse(args); } catch { return null; } }
    if (isObj(args)) return normalizeAction({ name: raw.function.name, args });
  }
  return null;
}

function checkSay(a: Record<string, unknown>, e: string[]): void {
  if (!str(a.say)) { e.push("say is required (spoken words for this action)"); return; }
  if ((a.say as string).length > CAPS.say) e.push(`say is over ${CAPS.say} characters — split it into more actions`);
  if (SAY_FORBIDDEN.test(a.say as string)) e.push("say must be spoken words only — no TeX or symbols like \\ $ ^ _ { }");
  for (const b of BANNED) if (b.test(a.say as string)) e.push("say contains a banned name/link (strip rule)");
}
function checkBanned(v: unknown, field: string, e: string[]): void {
  if (typeof v === "string") for (const b of BANNED) if (b.test(v)) e.push(`${field} contains a banned name/link (strip rule)`);
}
function checkCoord(p: unknown, where: string, e: string[]): void {
  if (!Array.isArray(p) || p.length !== 2 || p.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    e.push(`${where}: point must be [x, y] numbers`); return;
  }
  if (p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1) e.push(`${where}: coordinates must be inside 0–1`);
}
const PRIM_KINDS: PrimitiveKind[] = ["axes", "line", "curve", "shape", "label", "angle", "shade", "template"];
const SHAPES = ["rect", "circle", "triangle", "block", "spring", "lens", "mirror", "battery", "resistor"];

export function validatePrimitives(prims: unknown, e: string[]): void {
  if (!Array.isArray(prims) || prims.length < 1) { e.push("draw needs 1–24 primitives"); return; }
  if (prims.length > CAPS.primitives) e.push(`draw has over ${CAPS.primitives} primitives — simplify the figure`);
  const labels: { text: string; at: [number, number] }[] = [];
  prims.forEach((p, i) => {
    const where = `primitive ${i + 1}`;
    if (!isObj(p) || !(PRIM_KINDS as string[]).includes(p.k as string)) {
      e.push(`${where}: unknown kind (use ${PRIM_KINDS.join("/")})`); return;
    }
    if (p.from !== undefined) checkCoord(p.from, where, e);
    if (p.to !== undefined) checkCoord(p.to, where, e);
    if (p.at !== undefined) checkCoord(p.at, where, e);
    if (p.points !== undefined) {
      if (!Array.isArray(p.points) || p.points.length < 2) e.push(`${where}: points needs at least 2 points`);
      else p.points.forEach((pt) => checkCoord(pt, where, e));
    }
    if (p.k === "line" && (p.from === undefined || p.to === undefined)) e.push(`${where}: line needs from and to`);
    if ((p.k === "curve" || p.k === "shade") && p.points === undefined) e.push(`${where}: ${p.k} needs points`);
    if (p.k === "shape") {
      if (!SHAPES.includes(p.shape as string)) e.push(`${where}: shape must be one of ${SHAPES.join("/")}`);
      if (p.at === undefined) e.push(`${where}: shape needs at`);
    }
    if (p.k === "template" && !str(p.name)) e.push(`${where}: template needs a name`);
    if (p.k === "label") {
      if (!str(p.text) && !str(p.tex)) e.push(`${where}: label needs text or tex`);
      if (p.at === undefined) e.push(`${where}: label needs at`);
      else if (Array.isArray(p.at)) labels.push({ text: String(p.text ?? p.tex), at: p.at as [number, number] });
    }
    for (const ticks of [p.xTicks, p.yTicks]) {
      if (Array.isArray(ticks)) for (const t of ticks) {
        if (isObj(t) && typeof t.label === "string" && t.label.length > CAPS.tickLabel)
          e.push(`${where}: tick label "${t.label}" is over ${CAPS.tickLabel} characters`);
        if (isObj(t) && (typeof t.at !== "number" || t.at < 0 || t.at > 1))
          e.push(`${where}: tick position must be inside 0–1`);
      }
    }
  });
  // Cheap deterministic figure check: labels sitting on top of each other.
  for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
    const dx = labels[i].at[0] - labels[j].at[0], dy = labels[i].at[1] - labels[j].at[1];
    if (Math.hypot(dx, dy) < 0.05)
      e.push(`labels "${labels[i].text}" and "${labels[j].text}" overlap — move one`);
  }
}

const ROLES: LineRole[] = ["given", "find", "derivation", "key-point", "correct", "wrong"];
const OPTIONS: OptionLetter[] = ["A", "B", "C", "D"];

export function validateAction(raw: unknown, ctx: ValidateContext = {}): Validation {
  const errors: string[] = [], warnings: string[] = [];
  const a = normalizeAction(raw);
  if (!a) return { ok: false, errors: ["not a known board tool — plain text is discarded, call a tool"], warnings };
  const r = a as unknown as Record<string, unknown>;
  if (r.lang !== undefined && r.lang !== "en" && r.lang !== "hi") errors.push("lang must be en or hi");

  switch (a.tool) {
    case "speak": checkSay(r, errors); break;
    case "write_line": {
      checkSay(r, errors);
      if (!ROLES.includes(a.role)) errors.push(`role must be one of ${ROLES.join("/")}`);
      if (!str(a.text) && !str(a.tex)) errors.push("write_line needs text or tex");
      if (str(a.text) && a.text.length > CAPS.text) errors.push(`text is over ${CAPS.text} characters — one idea per line`);
      if (str(a.tex) && a.tex.length > CAPS.tex) errors.push(`tex is over ${CAPS.tex} characters — one transformation per line`);
      if (str(a.tex) && a.tex.includes("$")) errors.push("tex is raw TeX without $ signs");
      checkBanned(a.text, "text", errors); checkBanned(a.tex, "tex", errors);
      if (a.referBack && ctx.lineIds && !ctx.lineIds.includes(a.referBack))
        errors.push(`referBack ${a.referBack} is not a line on the board`);
      break;
    }
    case "draw":
      checkSay(r, errors);
      if (!["S", "M", "L"].includes(a.height)) errors.push("height must be S, M or L");
      validatePrimitives(a.primitives, errors);
      break;
    case "highlight": {
      checkSay(r, errors);
      if (!["highlight", "underline", "circle", "pulse"].includes(a.style)) errors.push("style must be highlight/underline/circle/pulse");
      const t = a.target as unknown as Record<string, unknown> | undefined;
      if (!isObj(t)) { errors.push("highlight needs a target"); break; }
      if (t.kind === "question-phrase") {
        if (!str(t.spanId)) errors.push("question-phrase target needs spanId");
        else if (ctx.spanIds && !ctx.spanIds.includes(t.spanId)) errors.push(`spanId ${t.spanId} is not a question phrase`);
      } else if (t.kind === "option") {
        if (!OPTIONS.includes(t.option as OptionLetter)) errors.push("option target must be A, B, C or D");
      } else if (t.kind === "line") {
        if (!str(t.lineId)) errors.push("line target needs lineId");
        else if (ctx.lineIds && !ctx.lineIds.includes(t.lineId)) errors.push(`lineId ${t.lineId} is not on the board`);
      } else if (t.kind === "diagram-part") {
        if (!str(t.diagramId) || !str(t.label)) errors.push("diagram-part target needs diagramId and label");
        else if (ctx.diagramIds && !ctx.diagramIds.includes(t.diagramId)) errors.push(`diagramId ${t.diagramId} is not on the board`);
      } else errors.push("target kind must be question-phrase/option/line/diagram-part");
      break;
    }
    case "mark_option":
      checkSay(r, errors);
      if (!OPTIONS.includes(a.option)) errors.push("option must be A, B, C or D");
      if (!["eliminate", "correct", "student-marked", "restore"].includes(a.mark))
        errors.push("mark must be eliminate/correct/student-marked/restore");
      if (a.mark === "correct" && ctx.hasDerivation === false)
        warnings.push("marking correct before any derivation line is on the board");
      if (a.mark === "correct" && ctx.knownAnswer?.option && a.option !== ctx.knownAnswer.option)
        errors.push(`answer guard: option ${a.option} is not the known correct option ${ctx.knownAnswer.option}`);
      break;
    case "ask_gate": {
      if (!["gate", "focus", "check-in"].includes(a.kind)) errors.push("kind must be gate/focus/check-in");
      if (!str(a.prompt)) errors.push("ask_gate needs a prompt");
      else {
        if (a.prompt.length > CAPS.prompt) errors.push(`prompt is over ${CAPS.prompt} characters`);
        checkBanned(a.prompt, "prompt", errors);
      }
      const opts = a.options ?? [];
      if (a.kind === "gate" && (opts.length < 2 || opts.length > 5)) errors.push("gate needs 2–5 options");
      if (a.kind === "focus" && (opts.length < 2 || opts.length > 4)) errors.push("focus needs 2–4 options");
      if (a.kind === "check-in" && opts.length > 0) errors.push("check-in takes no options");
      for (const o of opts) if (!str(o) || o.length > CAPS.optionText) errors.push(`each option must be 1–${CAPS.optionText} characters`);
      if (new Set(opts.map((o) => String(o).trim().toLowerCase())).size !== opts.length)
        errors.push("options must all be different");
      if (a.kind === "gate") {
        if (typeof a.correctIndex !== "number" || a.correctIndex < 0 || a.correctIndex >= opts.length)
          errors.push("gate needs correctIndex pointing at one of its options");
      } else if (a.correctIndex !== undefined) errors.push(`${a.kind} must not carry correctIndex`);
      if (str(a.hint) && a.hint.length > CAPS.hint) errors.push(`hint is over ${CAPS.hint} characters`);
      break;
    }
    case "open_detour":
      checkSay(r, errors);
      if (!str(a.title) || a.title.length > CAPS.title) errors.push(`open_detour needs a title of 1–${CAPS.title} characters`);
      checkBanned(a.title, "title", errors);
      if (ctx.detourOpen) errors.push("a detour is already open — close it first (depth 1 only)");
      if (a.anchorLineId && ctx.lineIds && !ctx.lineIds.includes(a.anchorLineId))
        errors.push(`anchorLineId ${a.anchorLineId} is not a line on the board`);
      break;
    case "close_detour":
      checkSay(r, errors);
      if (ctx.detourOpen === false) errors.push("no detour is open to close");
      break;
    case "pin_image":
      checkSay(r, errors);
      if (!str(a.imageId)) errors.push("pin_image needs an imageId issued by the app");
      else if (/^(https?:|\/|data:)/i.test(a.imageId)) errors.push("pin_image takes an app-issued imageId, never a URL");
      else if (ctx.imageIds && !ctx.imageIds.includes(a.imageId)) errors.push(`imageId ${a.imageId} was not issued by the app`);
      if (str(a.caption) && a.caption.length > CAPS.caption) errors.push(`caption is over ${CAPS.caption} characters`);
      break;
    case "fix": {
      checkSay(r, errors);
      if (!str(a.targetId)) errors.push("fix needs targetId (the line or diagram being struck through)");
      else if ((ctx.lineIds || ctx.diagramIds) &&
        !(ctx.lineIds ?? []).includes(a.targetId) && !(ctx.diagramIds ?? []).includes(a.targetId))
        errors.push(`targetId ${a.targetId} is not on the board`);
      if (!["strike", "replace-line", "redraw"].includes(a.action)) errors.push("action must be strike/replace-line/redraw");
      if (a.action === "replace-line") {
        if (!isObj(a.write)) errors.push("replace-line needs the replacement write");
        else {
          if (!ROLES.includes(a.write.role)) errors.push(`replacement role must be one of ${ROLES.join("/")}`);
          if (!str(a.write.text) && !str(a.write.tex)) errors.push("replacement needs text or tex");
          checkBanned(a.write.text, "replacement text", errors); checkBanned(a.write.tex, "replacement tex", errors);
        }
      }
      if (a.action === "redraw") {
        if (!isObj(a.draw)) errors.push("redraw needs the replacement draw");
        else validatePrimitives(a.draw.primitives, errors);
      }
      break;
    }
    case "finish": {
      checkSay(r, errors);
      if (!str(a.answerTex) || a.answerTex.length > CAPS.answerTex) errors.push(`finish needs answerTex of 1–${CAPS.answerTex} characters`);
      if (a.option !== undefined && !OPTIONS.includes(a.option)) errors.push("option must be A, B, C or D");
      if (!str(a.keyPoint) || a.keyPoint.length > CAPS.keyPoint) errors.push(`finish needs a keyPoint of 1–${CAPS.keyPoint} characters`);
      checkBanned(a.keyPoint, "keyPoint", errors);
      if (a.nextFocus !== undefined) {
        if (!Array.isArray(a.nextFocus) || a.nextFocus.length > 3) errors.push("nextFocus takes at most 3 chips");
        else for (const n of a.nextFocus) if (!str(n) || n.length > CAPS.optionText) errors.push(`each nextFocus chip must be 1–${CAPS.optionText} characters`);
      }
      if (ctx.detourOpen) errors.push("close the detour before finishing");
      const guard = guardFinish(a, ctx.knownAnswer);
      if (guard.blocked) errors.push(guard.reason);
      warnings.push(...guard.warnings);
      break;
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

// ---------------------------------------------------------------- answer guard
/** Normalise an answer for comparison: \dfrac{13}{3}, 13/3, $13/3$ → "13/3". */
export function normalizeAnswer(raw: string): string {
  let s = String(raw ?? "").replace(/\$/g, "").trim();
  s = s.replace(/\\[dt]?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "($1)/($2)");
  s = s.replace(/\\(left|right|quad|qquad|text\{[^{}]*\}|mathrm\{[^{}]*\}|,|;|!| )/g, "");
  s = s.replace(/\\pi/g, "pi").replace(/\\sqrt\{([^{}]+)\}/g, "sqrt($1)");
  s = s.replace(/[{}\\]/g, "").replace(/\s+/g, "").toLowerCase();
  return s;
}
/** Numeric value of a simple answer (integer, decimal, a/b, sqrt, pi multiples), else null. */
export function answerValue(raw: string): number | null {
  const unwrap = (t: string) =>
    t.startsWith("(") && t.endsWith(")") && !t.slice(1, -1).includes("(") ? t.slice(1, -1) : t;
  const s = unwrap(normalizeAnswer(raw));
  const num = (t0: string): number | null => {
    const t = unwrap(t0);
    if (/^[+-]?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    const sq = t.match(/^sqrt\((\d+(\.\d+)?)\)$/); if (sq) return Math.sqrt(parseFloat(sq[1]));
    if (t === "pi") return Math.PI;
    const piM = t.match(/^(\d+(\.\d+)?)pi$/); if (piM) return parseFloat(piM[1]) * Math.PI;
    return null;
  };
  const parts = s.split("/");
  if (parts.length === 1) return num(parts[0]);
  if (parts.length === 2) {
    const n = num(parts[0]), d = num(parts[1]);
    return n !== null && d !== null && d !== 0 ? n / d : null;
  }
  return null;
}
export function answersMatch(a: string, b: string): boolean {
  const va = answerValue(a), vb = answerValue(b);
  if (va !== null && vb !== null) return Math.abs(va - vb) <= 1e-6 * Math.max(1, Math.abs(vb));
  return normalizeAnswer(a) === normalizeAnswer(b);
}
export interface GuardResult { blocked: boolean; reason: string; warnings: string[]; correctionNote?: string }
export function guardFinish(f: FinishAction, known?: KnownAnswer): GuardResult {
  const warnings: string[] = [];
  if (!known || (!known.option && !known.answerTex)) {
    warnings.push("no known answer to guard against — finish is unverified");
    return { blocked: false, reason: "", warnings };
  }
  const bad: string[] = [];
  if (known.option && f.option && f.option !== known.option)
    bad.push(`option ${f.option} ≠ known correct option ${known.option}`);
  if (known.answerTex && str(f.answerTex) && !answersMatch(f.answerTex, known.answerTex))
    bad.push(`answer ${f.answerTex} ≠ known correct answer ${known.answerTex}`);
  if (bad.length === 0) return { blocked: false, reason: "", warnings };
  const reason = `answer guard: ${bad.join("; ")} — finish blocked`;
  return {
    blocked: true, reason, warnings,
    correctionNote: "Your finish disagreed with the verified answer and was not shown. " +
      "Re-work the last step on the board, check where it breaks, then finish again.",
  };
}

// ---------------------------------------------------------------- round checks
export interface RejectedAction { index: number; action: unknown; errors: string[] }
export interface RoundResult {
  ok: boolean; accepted: LiveAction[]; rejected: RejectedAction[];
  warnings: string[]; truncated: boolean; truncationReason: string;
  endsWith: "ask_gate" | "finish" | "draw-check" | "open" | "empty";
}
/**
 * Validate one model round. State (detour open/lines, derivation seen) is
 * tracked across the round so open→write→close in one round works.
 */
export function validateRound(rawActions: unknown, ctx: ValidateContext = {}): RoundResult {
  const rejected: RejectedAction[] = [], warnings: string[] = [], accepted: LiveAction[] = [];
  let truncated = false, truncationReason = "";
  if (!Array.isArray(rawActions)) {
    return { ok: false, accepted, rejected: [{ index: 0, action: rawActions, errors: ["a round must be a list of tool actions"] }],
      warnings, truncated, truncationReason, endsWith: "empty" };
  }
  const state: ValidateContext = { ...ctx };
  // Lines/diagrams written earlier in this same round get their ids at play
  // time (L<n>/D<n> in order), so references to them must validate now:
  // allow the provisional ids this round is about to create.
  const maxSuffix = (ids: string[] | undefined, prefix: string) =>
    Math.max(0, ...(ids ?? []).filter((i) => i.startsWith(prefix))
      .map((i) => parseInt(i.slice(1), 10) || 0));
  const baseLine = maxSuffix(ctx.lineIds, "L"), baseDiagram = maxSuffix(ctx.diagramIds, "D");
  let roundLines = 0, roundDiagrams = 0;
  let invalid = 0;
  for (let i = 0; i < rawActions.length; i++) {
    if (accepted.length + rejected.length >= CAPS.roundActions && i >= CAPS.roundActions) {
      truncated = true;
      truncationReason = `round is capped at ${CAPS.roundActions} actions — the rest was not shown`;
      rejected.push({ index: i, action: rawActions[i], errors: [truncationReason] });
      continue;
    }
    if (ctx.lineIds) state.lineIds = [...ctx.lineIds,
      ...Array.from({ length: roundLines }, (_, k) => `L${baseLine + k + 1}`)];
    if (ctx.diagramIds) state.diagramIds = [...ctx.diagramIds,
      ...Array.from({ length: roundDiagrams }, (_, k) => `D${baseDiagram + k + 1}`)];
    const v = validateAction(rawActions[i], state);
    warnings.push(...v.warnings);
    if (!v.ok) {
      invalid++;
      rejected.push({ index: i, action: rawActions[i], errors: v.errors });
      if (invalid >= 2 && i < rawActions.length - 1) {
        truncated = true;
        truncationReason = "two invalid actions in one round — the rest of the round was discarded";
        for (let j = i + 1; j < rawActions.length; j++)
          rejected.push({ index: j, action: rawActions[j], errors: [truncationReason] });
        break;
      }
      continue;
    }
    const a = normalizeAction(rawActions[i]) as LiveAction;
    // Detour line cap: at 8 lines the app auto-closes (design §1.7).
    if (state.detourOpen && (a.tool === "write_line" || a.tool === "draw")) {
      state.detourLines = (state.detourLines ?? 0) + 1;
      if (state.detourLines > CAPS.detourLines) {
        warnings.push("detour reached 8 lines — the app auto-closes it after this round");
        state.detourOpen = false; state.detourLines = 0;
      }
    }
    if (a.tool === "open_detour") { state.detourOpen = true; state.detourLines = 0; }
    if (a.tool === "close_detour") { state.detourOpen = false; state.detourLines = 0; }
    if (a.tool === "write_line" && a.role === "derivation") state.hasDerivation = true;
    if (a.tool === "write_line" || a.tool === "fix") roundLines++;
    if (a.tool === "draw" || a.tool === "pin_image") roundDiagrams++;
    accepted.push(a);
    const endsRound = a.tool === "ask_gate" || a.tool === "finish" ||
      (a.tool === "draw" && a.check === true);
    if (endsRound && i < rawActions.length - 1) {
      truncated = true;
      truncationReason = a.tool === "draw"
        ? "draw with check:true must end the round — the figure verdict comes back first"
        : `${a.tool} must end the round — the student answers before teaching continues`;
      for (let j = i + 1; j < rawActions.length; j++)
        rejected.push({ index: j, action: rawActions[j], errors: [truncationReason] });
      break;
    }
  }
  const last = accepted[accepted.length - 1];
  const endsWith: RoundResult["endsWith"] = !last ? "empty"
    : last.tool === "ask_gate" ? "ask_gate"
    : last.tool === "finish" ? "finish"
    : last.tool === "draw" && last.check ? "draw-check" : "open";
  return { ok: rejected.length === 0, accepted, rejected, warnings, truncated, truncationReason, endsWith };
}

// ------------------------------------------------------------- reading ritual
export interface Phrase { id: string; text: string; start: number; end: number }
/**
 * Split the question stem into speakable phrases with exact offsets into the
 * original text (so the app can highlight q1…qn while reading aloud).
 * Splits on sentence ends, then ; and , — never inside a decimal (4.5) and
 * never leaving a stub shorter than 8 chars glued to nothing.
 */
export function splitPhrases(stem: string): Phrase[] {
  const text = String(stem ?? "");
  const cuts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "." && /\d/.test(text[i - 1] ?? "") && /\d/.test(text[i + 1] ?? "")) continue; // decimal
    if (".?!;".includes(c)) cuts.push(i + 1);
    else if (c === ",") cuts.push(i + 1);
  }
  cuts.push(text.length);
  const raw: { start: number; end: number }[] = [];
  let prev = 0;
  for (const cut of cuts) { if (cut > prev) raw.push({ start: prev, end: cut }); prev = cut; }
  // Merge stubs ("A to B," is fine; "C," is not) and split very long phrases
  // at a conjunction near the middle so no phrase is a breathless wall.
  const merged: { start: number; end: number }[] = [];
  for (const seg of raw) {
    const t = text.slice(seg.start, seg.end).trim();
    if (merged.length && t.length < 8) merged[merged.length - 1].end = seg.end;
    else merged.push({ ...seg });
  }
  const out: Phrase[] = [];
  const push = (start: number, end: number) => {
    const slice = text.slice(start, end);
    const lead = slice.length - slice.trimStart().length;
    const trimmed = slice.trim();
    if (!trimmed) return;
    out.push({ id: `q${out.length + 1}`, text: trimmed, start: start + lead, end: start + lead + trimmed.length });
  };
  for (const seg of merged) {
    let { start, end } = seg;
    while (text.slice(start, end).trim().length > 110) {
      const slice = text.slice(start, end);
      const mid = Math.floor(slice.length / 2);
      let best = -1;
      for (const m of slice.matchAll(/\s+(and|which|where|when|while|then)\s+/gi)) {
        const at = m.index ?? 0;
        if (best < 0 || Math.abs(at - mid) < Math.abs(best - mid)) best = at;
      }
      if (best <= 0) break;
      push(start, start + best);
      start = start + best;
    }
    push(start, end);
  }
  return out;
}

const FIND_HINT = /\b(find|calculate|determine|compute|what is|how much|how many|ratio of|which of the following|the value of)\b/i;
const QUALITATIVE = [
  "monatomic", "diatomic", "ideal gas", "constant volume", "constant pressure",
  "isothermal", "adiabatic", "isobaric", "isochoric", "frictionless", "smooth",
  "uniform", "stationary", "at rest", "released from rest",
];
export interface GivenFind { given: string[]; find: string | null; phrases: Phrase[] }
/**
 * Deterministic Given/Find extraction for the reading ritual (no model).
 * Given = clauses carrying a number+unit, an assignment (T_C = 4 T_A), or a
 * known qualitative condition. Find = the clause that asks for something.
 * It only lifts words already in the stem — it never invents values.
 */
export function extractGivenFind(stem: string): GivenFind {
  const phrases = splitPhrases(stem);
  const given: string[] = [];
  let find: string | null = null;
  const clean = (s: string) => s.replace(/\s+/g, " ").replace(/[.;,]+$/, "").trim();
  for (const p of phrases) {
    if (FIND_HINT.test(p.text) && (p.text.includes("?") || /\b(find|calculate|determine|compute|ratio of|value of)\b/i.test(p.text))) {
      if (!find) find = clean(p.text);
      continue;
    }
    const hasValue = /\d/.test(p.text) && /(=|\b(mol|kg|g|m|cm|mm|km|s|ms|n|j|kj|w|k|pa|atm|litre|liter|l|v|a|ohm|hz|rad|degree|°|%|times)\b|\d\s*[a-zA-Z]\b)/i.test(p.text);
    const hasAssign = /[A-Za-z](_[A-Za-z0-9]+)?\s*=/.test(p.text);
    const hasQual = QUALITATIVE.some((q) => p.text.toLowerCase().includes(q));
    if (hasValue || hasAssign || hasQual) {
      const g = clean(p.text);
      if (g && !given.some((x) => x.toLowerCase() === g.toLowerCase())) given.push(g);
    }
  }
  if (!find) {
    const q = phrases.find((p) => p.text.includes("?"));
    if (q) find = clean(q.text);
  }
  return { given: given.slice(0, 8), find, phrases };
}

/** Rough spoken form for deterministic ritual lines (symbols → words). */
export function spokenize(s: string): string {
  return s
    .replace(/_/g, " ").replace(/=/g, " equals ").replace(/\//g, " by ")
    .replace(/\^/g, " power ").replace(/[{}$\\]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, CAPS.say);
}
export interface RitualStep { phrase: Phrase; say: string; highlightSpanId: string }
export interface ReadingRitual {
  phrases: Phrase[]; steps: RitualStep[];
  givenLines: WriteLineAction[]; findLine: WriteLineAction | null;
}
/** The whole deterministic opening: read phrase-by-phrase, write Given/Find. */
export function readingRitual(stem: string): ReadingRitual {
  const { given, find, phrases } = extractGivenFind(stem);
  const steps = phrases.map((phrase) => ({
    phrase, say: spokenize(phrase.text), highlightSpanId: phrase.id,
  }));
  const givenLines: WriteLineAction[] = [
    { tool: "write_line", role: "given", text: "Given", say: "First, what is given." },
    ...given.map((g): WriteLineAction => ({
      tool: "write_line", role: "given",
      text: g.length <= CAPS.text ? g : g.slice(0, CAPS.text - 1) + "…",
      say: spokenize(g),
    })),
  ];
  const findLine: WriteLineAction | null = find ? {
    tool: "write_line", role: "find",
    text: find.length <= CAPS.text ? find : find.slice(0, CAPS.text - 1) + "…",
    say: spokenize(find),
  } : null;
  return { phrases, steps, givenLines, findLine };
}

// ------------------------------------------------- plan-hiding state machine
export type LiveState =
  | "idle" | "reading" | "teaching" | "gate-wait" | "detour" | "listening"
  | "doubt-turn" | "paused" | "reconnecting" | "error" | "done";
export type Stage = "Read" | "Plan" | "Solve" | "Check" | "Done";
export interface BoardEntry { seq: number; id: string; action: LiveAction; inDetour: boolean }
export interface StudentSnapshot {
  state: LiveState; stage: Stage; board: BoardEntry[];
  optionMarks: Partial<Record<OptionLetter, string>>;
  detourOpen: boolean; detourTitle: string | null; anchorLineId: string | null;
  queued: number; queueLow: boolean; waitingForTeacher: boolean;
  ask: AskGateAction | null; finished: FinishAction | null;
}
const STAGE: Record<LiveState, Stage> = {
  idle: "Read", reading: "Read", teaching: "Solve", "gate-wait": "Solve",
  detour: "Solve", listening: "Solve", "doubt-turn": "Solve",
  paused: "Solve", reconnecting: "Solve", error: "Solve", done: "Done",
};

/**
 * Session machine. The plan digest is held in a private field: snapshot()
 * (everything the student UI may see) structurally cannot leak it, and the
 * student never sees a "planning" state — reading simply continues (option
 * preview) until both reading and plan are done.
 */
export class LiveSession {
  #plan: string | null = null;
  #planStatus: "not-started" | "planning" | "ready" | "fallback" = "not-started";
  #readingDone = false;
  #beforePause: LiveState = "teaching";
  #beforeDrop: LiveState = "teaching";
  state: LiveState = "idle";
  board: BoardEntry[] = [];
  queue: LiveAction[] = [];
  optionMarks: Partial<Record<OptionLetter, string>> = {};
  detourOpen = false; detourTitle: string | null = null; anchorLineId: string | null = null;
  detourLines = 0; ask: AskGateAction | null = null; finished: FinishAction | null = null;
  #seq = 0; #line = 0; #diagram = 0;
  readonly knownAnswer?: KnownAnswer;
  readonly spanIds: string[]; readonly imageIds: string[];

  constructor(opts: { knownAnswer?: KnownAnswer; spanIds?: string[]; imageIds?: string[] } = {}) {
    this.knownAnswer = opts.knownAnswer;
    this.spanIds = opts.spanIds ?? [];
    this.imageIds = opts.imageIds ?? [];
  }

  start(): void {
    if (this.state !== "idle") return;
    this.state = "reading";
    this.#planStatus = "planning"; // hidden: fired behind the reading ritual
  }
  /** Plan arrived (or fell back to the generic skeleton). Never student-visible. */
  planReady(digest: string): void {
    this.#plan = digest; this.#planStatus = "ready"; this.#maybeTeach();
  }
  planFailed(): void {
    this.#plan = "generic skeleton: read → concept → set up → calculate → box answer";
    this.#planStatus = "fallback"; this.#maybeTeach();
  }
  /** For the next model turn only — never put this in a student snapshot. */
  planDigestForModel(): string | null { return this.#plan; }
  readingDone(): void { this.#readingDone = true; this.#maybeTeach(); }
  #maybeTeach(): void {
    if (this.state === "reading" && this.#readingDone &&
      (this.#planStatus === "ready" || this.#planStatus === "fallback")) {
      this.state = "teaching";
    }
  }
  get waitingForTeacher(): boolean {
    return this.state === "reading" && this.#readingDone && this.#planStatus === "planning";
  }

  #ctx(): ValidateContext {
    return {
      knownAnswer: this.knownAnswer, spanIds: this.spanIds, imageIds: this.imageIds,
      lineIds: this.board.filter((b) => b.id.startsWith("L")).map((b) => b.id),
      diagramIds: this.board.filter((b) => b.id.startsWith("D")).map((b) => b.id),
      detourOpen: this.detourOpen, detourLines: this.detourLines,
      hasDerivation: this.board.some((b) => b.action.tool === "write_line" && b.action.role === "derivation"),
    };
  }
  /** Validate + queue one model round. Returns the round result for tool feedback. */
  applyRound(rawActions: unknown): RoundResult {
    const result = validateRound(rawActions, this.#ctx());
    this.queue.push(...result.accepted);
    return result;
  }
  get queueLow(): boolean { return this.queue.length <= 2; }
  /** Play the next queued action onto the board; drives state transitions. */
  playNext(): BoardEntry | null {
    const a = this.queue.shift();
    if (!a) return null;
    let id = `B${++this.#seq}`;
    if (a.tool === "write_line" || a.tool === "fix") id = `L${++this.#line}`;
    if (a.tool === "draw" || a.tool === "pin_image") id = `D${++this.#diagram}`;
    const entry: BoardEntry = { seq: this.#seq, id, action: a, inDetour: this.detourOpen };
    this.board.push(entry);
    switch (a.tool) {
      case "open_detour":
        this.detourOpen = true; this.detourTitle = a.title;
        this.anchorLineId = a.anchorLineId ?? this.lastLineId(); this.detourLines = 0;
        if (this.state === "teaching" || this.state === "doubt-turn") this.state = "detour";
        break;
      case "close_detour":
        this.detourOpen = false; this.detourTitle = null; this.detourLines = 0;
        if (this.state === "detour") this.state = "teaching";
        break;
      case "write_line": case "draw":
        if (this.detourOpen) this.detourLines++;
        break;
      case "mark_option": this.optionMarks[a.option] = a.mark; break;
      case "ask_gate": this.ask = a; this.state = "gate-wait"; break;
      case "finish":
        this.finished = a; this.state = "done";
        if (a.option) this.optionMarks[a.option] = "correct";
        break;
      default: break;
    }
    return entry;
  }
  playAll(): BoardEntry[] {
    const out: BoardEntry[] = [];
    let e: BoardEntry | null;
    while ((e = this.playNext()) !== null) out.push(e);
    return out;
  }
  lastLineId(): string | null {
    const lines = this.board.filter((b) => b.id.startsWith("L"));
    return lines.length ? lines[lines.length - 1].id : null;
  }
  answerGate(): void {
    if (this.state !== "gate-wait") return;
    this.ask = null;
    this.state = this.detourOpen ? "detour" : "teaching";
  }
  /** Barge-in: queued-but-unplayed actions drop; board ink already shown stays. */
  interrupt(): { dropped: LiveAction[]; anchorLineId: string | null } {
    const dropped = this.queue.splice(0);
    this.anchorLineId = this.lastLineId();
    this.state = "listening";
    return { dropped, anchorLineId: this.anchorLineId };
  }
  doubtHeard(): void { if (this.state === "listening") this.state = "doubt-turn"; }
  pause(): void {
    if (this.state === "paused" || this.state === "idle" || this.state === "done") return;
    this.#beforePause = this.state; this.state = "paused";
  }
  resume(): void { if (this.state === "paused") this.state = this.#beforePause; }
  streamDropped(): void { this.#beforeDrop = this.state; this.state = "reconnecting"; }
  reconnected(): void { if (this.state === "reconnecting") this.state = this.#beforeDrop; }
  fail(): void { this.state = "error"; }
  reopen(): void { if (this.state === "done" || this.state === "error") { this.finished = null; this.state = "teaching"; } }

  /** Everything the student UI may see. No plan, no mechanism words. */
  snapshot(): StudentSnapshot {
    return {
      state: this.state, stage: STAGE[this.state], board: [...this.board],
      optionMarks: { ...this.optionMarks }, detourOpen: this.detourOpen,
      detourTitle: this.detourTitle, anchorLineId: this.anchorLineId,
      queued: this.queue.length, queueLow: this.queueLow,
      waitingForTeacher: this.waitingForTeacher, ask: this.ask, finished: this.finished,
    };
  }
  /** Compact board digest for the next model turn (design §6.1). */
  boardDigest(): string {
    const lines = this.board.map((b) => {
      const a = b.action;
      const body = a.tool === "write_line" ? (a.tex ?? a.text ?? "")
        : a.tool === "draw" ? `[diagram ${b.id}, ${a.primitives.length} primitives]`
        : a.tool === "finish" ? `[finish ${a.answerTex}]`
        : `[${a.tool}]`;
      return `${b.id}${b.inDetour ? " (detour)" : ""} ${body}`;
    });
    const marks = Object.entries(this.optionMarks).map(([k, v]) => `${k}:${v}`).join(" ");
    return [...lines, marks ? `options ${marks}` : "", this.detourOpen ? "detour open" : ""]
      .filter(Boolean).join("\n");
  }
}

// ------------------------------------------------------------ model tool schemas
const sayProp = { type: "string", maxLength: CAPS.say, description: "Spoken words only, no TeX/symbols." };
export const TOOL_SCHEMAS: Record<ToolName, Record<string, unknown>> = {
  speak: { type: "object", required: ["say"], properties: { say: sayProp } },
  write_line: { type: "object", required: ["role", "say"], properties: {
    role: { enum: ROLES }, text: { type: "string", maxLength: CAPS.text },
    tex: { type: "string", maxLength: CAPS.tex, description: "Raw TeX, no $." },
    say: sayProp, referBack: { type: "string" } } },
  draw: { type: "object", required: ["say", "height", "primitives"], properties: {
    say: sayProp, height: { enum: ["S", "M", "L"] }, check: { type: "boolean" },
    primitives: { type: "array", minItems: 1, maxItems: CAPS.primitives,
      description: "Primitives only, coords 0–1, y up. Never freehand, never an image URL." } } },
  highlight: { type: "object", required: ["say", "target", "style"], properties: {
    say: sayProp, style: { enum: ["highlight", "underline", "circle", "pulse"] },
    target: { type: "object", description: "question-phrase{spanId} | option{option} | line{lineId} | diagram-part{diagramId,label}" } } },
  mark_option: { type: "object", required: ["say", "option", "mark"], properties: {
    say: sayProp, option: { enum: OPTIONS },
    mark: { enum: ["eliminate", "correct", "student-marked", "restore"] } } },
  ask_gate: { type: "object", required: ["kind", "prompt"], properties: {
    kind: { enum: ["gate", "focus", "check-in"] },
    prompt: { type: "string", maxLength: CAPS.prompt },
    options: { type: "array", items: { type: "string", maxLength: CAPS.optionText } },
    correctIndex: { type: "integer" }, hint: { type: "string", maxLength: CAPS.hint } } },
  open_detour: { type: "object", required: ["say", "title"], properties: {
    say: sayProp, title: { type: "string", maxLength: CAPS.title }, anchorLineId: { type: "string" } } },
  close_detour: { type: "object", required: ["say"], properties: { say: sayProp } },
  pin_image: { type: "object", required: ["say", "imageId"], properties: {
    say: sayProp, imageId: { type: "string", description: "App-issued id only, never a URL." },
    caption: { type: "string", maxLength: CAPS.caption } } },
  fix: { type: "object", required: ["say", "targetId", "action"], properties: {
    say: sayProp, targetId: { type: "string" },
    action: { enum: ["strike", "replace-line", "redraw"] },
    write: { type: "object" }, draw: { type: "object" } } },
  finish: { type: "object", required: ["say", "answerTex", "keyPoint"], properties: {
    say: sayProp, answerTex: { type: "string", maxLength: CAPS.answerTex },
    option: { enum: OPTIONS }, keyPoint: { type: "string", maxLength: CAPS.keyPoint },
    nextFocus: { type: "array", maxItems: 3, items: { type: "string", maxLength: CAPS.optionText } } } },
};
