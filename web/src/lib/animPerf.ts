/**
 * Animation levels (Suyash's order, 2026-12-10): the app watches how
 * the student's own device is actually coping and keeps animation at a
 * level the device can carry — and, when the level looks wrong for the
 * device, it offers the change once, gently, at a safe moment.
 *
 * Four levels, in the plain words the student sees:
 *   full     "Best look"  — everything as designed
 *   balanced "Balanced"   — glass runs at the kit's quick tempo
 *   smoother "Smoother"   — calmer still: Motion drops its moving
 *                           transforms (fades stay), the CSS glass
 *                           loses its light-bending layer
 *   off      "Off"        — no animation; glass sits solid
 *
 * How the level reaches the surfaces (one switchboard, no per-surface
 * wiring):
 *   - Motion: main.tsx reads the level through useEffectiveTier and
 *     feeds MotionConfig (reducedMotion "always" at smoother/off,
 *     "user" otherwise, so the OS setting still rules at the top
 *     levels).
 *   - The glass kit, through the kit's own two global channels (kit
 *     files are never edited — these are the dials it offers):
 *     setGlassTempo — its page pace (quick below Best look), which
 *     components read through useGlassTempo/tempoOf and the
 *     data-glass-tempo CSS variables; and the tier stylesheet in
 *     index.css (keyed on <html data-anim-tier="…">), which speaks
 *     to the kit's CSS surface — its --glass-swap/letter/toast time
 *     variables, its decorative keyframes, and dialog springs.
 *     Jeeguru-owned wrappers that mount a kit "play" effect (the
 *     toast page-lean, the action button's page sweep) read the
 *     level through useEffectiveTier and gate the effect with
 *     glassPlayAllowed below: the play happens at Best look only.
 *   - JavaScript-driven motion (the glass engine's internal springs —
 *     the tab lens travel, a menu's morph — and every app surface
 *     that asks the device "should motion be calm?"): the kit and
 *     those surfaces freeze only for the OS reduced-motion setting,
 *     so at Smoother/Off this module answers that same question
 *     "yes" (the calm bridge below, installed before first paint).
 *     Without it the Settings pick changed CSS only and the most
 *     visible motion kept springing — the student rightly read
 *     that as "the setting does not work at all" (2026-12-12).
 *   - The CSS glass and CSS animation generally: index.css keys off
 *     <html data-anim-tier="…">, set here.
 *   - The OS calm setting (prefers-reduced-motion) and the Settings
 *     "Reduce motion" switch both cap the level at Smoother — they
 *     plug into this model, they are not a parallel path. A device
 *     with no WebGL2 never starts the glass engine at all (the kit
 *     falls back to the CSS look on its own); that fact is one input
 *     to the measurement below, nothing more.
 *
 * Measuring (cheap on purpose): a one-time graphics probe (can the
 * device draw the glass itself, or is it drawing in software?), plus
 * short frame-sampling windows — two seconds of frame times every
 * ~50 s while the page is in front of the student, plus a long-task
 * count where the browser offers one. No permanent frame loop: the
 * sampler sleeps between windows. The verdict (strong / fine /
 * struggling) needs two windows in a row agreeing before it changes,
 * so one busy moment never moves the level.
 *
 * Suggesting: under Auto, when the measured level and the level in
 * use differ, the app offers the change ONCE per device state —
 * a toast with a Switch button — and only at a safe moment (the
 * appUpdate blocker registry: never mid-answer, mid-walk, mid-drill,
 * never over an unsent draft) and only once a toast surface exists
 * (the signed-out landing mounts none; the offer holds until the
 * student is in the app rather than firing into the void and
 * counting as shown). Accepting puts that level in use
 * (Auto stays on; the level follows the accepted measurement until
 * a different one is accepted); dismissing is recorded and that
 * state is never offered again. A level the student picked in
 * Settings is never second-guessed: no suggestions leave Auto off.
 *
 * Student screens never see the technical words for any of this —
 * plain words only (see the labels below). The technical names live
 * in this file and in Settings-free code only.
 */
import { useEffect, useState } from 'react'

import { updateBlocked } from './appUpdate.ts'

// The glass engine and the toast surface are imported lazily at the
// moment of use (the appUpdate pattern): this module stays loadable
// outside the Vite build, where the web tests exercise the pure
// rules below directly.

export type AnimTier = 'full' | 'balanced' | 'smoother' | 'off'
export type AnimMode = 'auto' | AnimTier
export type DeviceVerdict = 'strong' | 'fine' | 'struggling'

/** The words the student sees for each level. */
export const ANIM_TIER_LABELS: Record<AnimTier, string> = {
  full: 'Best look',
  balanced: 'Balanced',
  smoother: 'Smoother',
  off: 'Off',
}

const MODE_KEY = 'jeeguru:anim-mode:v1'
const CALM_KEY = 'jeeguru:anim-calm:v1'
const VERDICT_KEY = 'jeeguru:anim-verdict:v1'
const SUGGEST_KEY = 'jeeguru:anim-suggest:v1'
export const ANIM_EVENT = 'jeeguru-anim-change'

const TIER_RANK: Record<AnimTier, number> = { full: 3, balanced: 2, smoother: 1, off: 0 }

// ---------------------------------------------------------------------------
// Pure rules (the web tests exercise these directly)
// ---------------------------------------------------------------------------

/** What the graphics probe found: the device draws the glass itself
 *  ('hardware'), it draws in software ('software' — the slow path the
 *  glass engine struggles on), or it cannot draw it at all ('none'). */
export type GlKind = 'hardware' | 'software' | 'none'

const SOFTWARE_MARKERS = [
  'swiftshader',
  'llvmpipe',
  'softpipe',
  'software rasterizer',
  'basic render driver',
  'microsoft basic',
]

export function classifyRenderer(renderer: string | null | undefined): GlKind {
  if (!renderer) return 'none'
  const name = renderer.toLowerCase()
  return SOFTWARE_MARKERS.some((marker) => name.includes(marker)) ? 'software' : 'hardware'
}

export interface FrameWindow {
  /** Median frames per second across the window. */
  fps: number
  /** Share of frames that took over ~2.2× the median frame time. */
  longRatio: number
  /** Frames actually seen (under ~10 frames is not evidence — and a
   *  window that sparse is itself the struggling signal, so the floor
   *  stays low: at 10 frames in 2 s the device is doing ~5 fps). */
  frames: number
}

/** Summarise one sampling window from its frame timestamps (ms). */
export function summariseWindow(timestamps: number[]): FrameWindow | null {
  if (timestamps.length < 10) return null
  const deltas: number[] = []
  for (let i = 1; i < timestamps.length; i++) {
    const dt = timestamps[i] - timestamps[i - 1]
    if (dt > 0 && dt < 1000) deltas.push(dt)
  }
  if (deltas.length < 9) return null
  const sorted = [...deltas].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  if (!median) return null
  const longCount = deltas.filter((dt) => dt > median * 2.2).length
  return {
    fps: Math.round(1000 / median),
    longRatio: longCount / deltas.length,
    frames: timestamps.length,
  }
}

/** One window's reading, before the two-in-a-row stability rule. */
export function windowVerdict(gl: GlKind, win: FrameWindow): DeviceVerdict {
  if (gl === 'software') return 'struggling'
  if (win.fps < 35 || win.longRatio > 0.35) return 'struggling'
  if (win.fps >= 55 && win.longRatio <= 0.1) return 'strong'
  return 'fine'
}

/** The level Auto picks for a verdict. No verdict yet → Best look:
 *  never downgrade a student on no evidence. */
export function tierForVerdict(verdict: DeviceVerdict | null): AnimTier {
  switch (verdict) {
    case 'struggling':
      return 'smoother'
    case 'fine':
      return 'balanced'
    case 'strong':
    case null:
      return 'full'
  }
}

function capTier(tier: AnimTier, cap: AnimTier): AnimTier {
  return TIER_RANK[tier] > TIER_RANK[cap] ? cap : tier
}

/**
 * Whether a glass kit "play" effect may run at a level: the page
 * leaning in towards a toast, a page sweep on a theme change. These
 * are the kit's big set-pieces — jeeguru wrappers that mount one read
 * the level (useEffectiveTier) and pass the effect's switch off
 * below Best look, so a calmer level keeps the components but drops
 * the play. Pure, so the rule is unit-tested.
 */
export function glassPlayAllowed(tier: AnimTier): boolean {
  return tier === 'full'
}

/**
 * Whether a level asks JavaScript-driven motion to sit calm: at
 * Smoother and Off the calm bridge (below) answers the device's
 * reduced-motion question "yes", so the glass engine's springs and
 * every surface reading that setting freeze with the CSS. Pure, so
 * the rule is unit-tested.
 */
export function tierCalmsMotion(tier: AnimTier): boolean {
  return tier === 'smoother' || tier === 'off'
}

/**
 * The level in use. A Settings pick wins outright; Auto follows the
 * measurement. The calm caps (the Settings "Reduce motion" switch and
 * the OS calm setting) sit on top of either: nothing plays above
 * Smoother while either asks for calm. Off only ever comes from the
 * student's own pick — calm caps never switch animation fully off.
 */
export function resolveTier(
  mode: AnimMode,
  verdict: DeviceVerdict | null,
  calm: boolean,
  osReducedMotion: boolean,
): AnimTier {
  let tier: AnimTier = mode === 'auto' ? tierForVerdict(verdict) : mode
  if (calm || osReducedMotion) tier = capTier(tier, 'smoother')
  return tier
}

/**
 * Whether a suggestion episode should open: Auto is on, the measured
 * level differs from the level in use, and this exact device state
 * was not already offered (the episode key is the measured level —
 * accepting or dismissing records it, and the same state never
 * offers twice).
 */
export function suggestionEpisode(
  mode: AnimMode,
  applied: AnimTier,
  implied: AnimTier,
  lastEpisodeKey: string | null,
): string | null {
  if (mode !== 'auto') return null
  if (implied === applied) return null
  const key = implied
  return key === lastEpisodeKey ? null : key
}

// ---------------------------------------------------------------------------
// Stored choices (this device only)
// ---------------------------------------------------------------------------

function readMode(): AnimMode {
  try {
    const raw = localStorage.getItem(MODE_KEY)
    return raw === 'full' || raw === 'balanced' || raw === 'smoother' || raw === 'off'
      ? raw
      : 'auto'
  } catch {
    return 'auto'
  }
}

function readCalm(): boolean {
  try {
    return localStorage.getItem(CALM_KEY) === 'on'
  } catch {
    return false
  }
}

function readVerdict(): DeviceVerdict | null {
  try {
    const raw = localStorage.getItem(VERDICT_KEY)
    return raw === 'strong' || raw === 'fine' || raw === 'struggling' ? raw : null
  } catch {
    return null
  }
}

function readSuggestKey(): string | null {
  try {
    return localStorage.getItem(SUGGEST_KEY)
  } catch {
    return null
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage unavailable: the choice still applies this session */
  }
}

function broadcast(): void {
  window.dispatchEvent(new Event(ANIM_EVENT))
}

export function animMode(): AnimMode {
  return readMode()
}

export function setAnimMode(mode: AnimMode): void {
  store(MODE_KEY, mode)
  applyNow()
  broadcast()
}

export function animCalm(): boolean {
  return readCalm()
}

export function setAnimCalm(on: boolean): void {
  store(CALM_KEY, on ? 'on' : 'off')
  applyNow()
  broadcast()
}

export function deviceVerdict(): DeviceVerdict | null {
  return measuredVerdict
}

// ---------------------------------------------------------------------------
// Live state + applying the level
// ---------------------------------------------------------------------------

/** The latest stable measurement — what Settings reports, and what a
 *  suggestion is about. */
let measuredVerdict: DeviceVerdict | null = readVerdict()
/** The verdict the level in use is actually based on. Under Auto it
 *  starts from the last visit's measurement (applied at first paint,
 *  before anything has moved) and after that it changes only when the
 *  student accepts a suggestion — Auto never swaps the level silently
 *  mid-session. */
let verdict: DeviceVerdict | null = measuredVerdict
let appliedTier: AnimTier | null = null
let osReduced = false

/** The device's own matchMedia, kept before the calm bridge wraps
 *  it — the OS answer must stay readable on its own (it is a cap
 *  input above, never the bridge's echo). */
let nativeMatchMedia: typeof window.matchMedia | null = null

function osReducedMotion(): boolean {
  try {
    const mm = nativeMatchMedia ?? window.matchMedia.bind(window)
    return mm('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// The calm bridge: Smoother/Off answer the reduced-motion question
// ---------------------------------------------------------------------------
//
// The glass kit's engine springs and many app surfaces decide calm
// by asking matchMedia('(prefers-reduced-motion: reduce)') — the
// kit files are never edited, and that question is the dial they
// offer. The bridge wraps that one query: its answer is the OS
// answer OR "the level in use is Smoother/Off". The returned list
// reads live (the engine holds its list and checks .matches every
// frame), and change listeners hear both OS flips and level flips
// across the calm boundary. Every other query passes through
// untouched. Installed in initAnimPerf, before first paint and
// before any engine exists.

const CALM_QUERY = '(prefers-reduced-motion: reduce)'
type CalmListener = (event: MediaQueryListEvent) => void
const calmListeners = new Set<CalmListener>()
let bridgeInstalled = false
let lastCalmAnswer: boolean | null = null

function calmAnswer(): boolean {
  return osReduced || tierCalmsMotion(effectiveTier())
}

function notifyCalmListeners(): void {
  const answer = calmAnswer()
  if (answer === lastCalmAnswer) return
  lastCalmAnswer = answer
  const event = { matches: answer, media: CALM_QUERY } as MediaQueryListEvent
  calmListeners.forEach((listener) => {
    try {
      listener(event)
    } catch {
      /* one listener's throw never blocks the rest */
    }
  })
}

function installCalmBridge(): void {
  if (bridgeInstalled || typeof window === 'undefined' || !window.matchMedia) return
  bridgeInstalled = true
  nativeMatchMedia = window.matchMedia.bind(window)
  const native = nativeMatchMedia
  window.matchMedia = ((query: string): MediaQueryList => {
    if (query.replace(/\s+/g, ' ').trim() !== CALM_QUERY) return native(query)
    const real = native(CALM_QUERY)
    const list = {
      get matches() {
        return calmAnswer()
      },
      media: CALM_QUERY,
      onchange: null as CalmListener | null,
      addEventListener: (_type: string, listener: CalmListener) => {
        calmListeners.add(listener)
      },
      removeEventListener: (_type: string, listener: CalmListener) => {
        calmListeners.delete(listener)
      },
      addListener: (listener: CalmListener) => {
        calmListeners.add(listener)
      },
      removeListener: (listener: CalmListener) => {
        calmListeners.delete(listener)
      },
      dispatchEvent: () => false,
    }
    // OS flips reach bridge listeners too (the level may already
    // answer yes; notifyCalmListeners dedupes on the final answer).
    real.addEventListener?.('change', () => notifyCalmListeners())
    return list as unknown as MediaQueryList
  }) as typeof window.matchMedia
  lastCalmAnswer = calmAnswer()
}

/** The level in use right now, from the stored choices + measurement. */
export function effectiveTier(): AnimTier {
  return resolveTier(readMode(), verdict, readCalm(), osReduced)
}

function applyNow(): void {
  const tier = effectiveTier()
  // The calm bridge hears every apply, even a same-tier one: the
  // answer can flip on the OS side alone. It dedupes internally.
  notifyCalmListeners()
  if (tier === appliedTier) return
  appliedTier = tier
  document.documentElement.dataset.animTier = tier
  // The kit's own global pace knob: quick below Best look. (The kit
  // files are never edited; this setter is part of its public API.)
  void import('@/components/liquid-glass/engine')
    .then(({ setGlassTempo }) => setGlassTempo(tier === 'full' ? 'default' : 'quick'))
    .catch(() => {
      /* no engine in this build: the CSS/Motion switchboard still applies */
    })
}

// ---------------------------------------------------------------------------
// Hooks (the tts.ts store pattern: localStorage + a window event)
// ---------------------------------------------------------------------------

function useAnimSync<T>(read: () => T): T {
  const [value, setValue] = useState(read)
  useEffect(() => {
    const sync = () => setValue(read())
    window.addEventListener(ANIM_EVENT, sync)
    return () => window.removeEventListener(ANIM_EVENT, sync)
  }, [read])
  return value
}

export function useAnimMode(): AnimMode {
  return useAnimSync(readMode)
}

export function useAnimCalm(): boolean {
  return useAnimSync(readCalm)
}

export function useDeviceVerdict(): DeviceVerdict | null {
  const [, setTick] = useState(0)
  useEffect(() => {
    const sync = () => setTick((n) => n + 1)
    window.addEventListener(ANIM_EVENT, sync)
    return () => window.removeEventListener(ANIM_EVENT, sync)
  }, [])
  return measuredVerdict
}

export function useEffectiveTier(): AnimTier {
  const [, setTick] = useState(0)
  useEffect(() => {
    const sync = () => setTick((n) => n + 1)
    window.addEventListener(ANIM_EVENT, sync)
    return () => window.removeEventListener(ANIM_EVENT, sync)
  }, [])
  return effectiveTier()
}

// ---------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------

interface Probe {
  gl: GlKind
  renderer: string | null
  cores: number | null
  memoryGb: number | null
}

let probe: Probe | null = null

function runProbe(): Probe {
  let gl: GlKind = 'none'
  let renderer: string | null = null
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false })
    if (ctx) {
      const ext = ctx.getExtension('WEBGL_debug_renderer_info')
      renderer = ext
        ? String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '')
        : String(ctx.getParameter(ctx.RENDERER) ?? '')
      gl = classifyRenderer(renderer)
      // The probe canvas is a throwaway: drop its context at once.
      ctx.getExtension('WEBGL_lose_context')?.loseContext()
    }
  } catch {
    gl = 'none'
  }
  const nav = navigator as Navigator & { deviceMemory?: number }
  return {
    gl,
    renderer,
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    memoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
  }
}

const WINDOW_MS = 2000
const SAMPLE_EVERY_MS = 50_000
const SUGGEST_RETRY_MS = 20_000

let lastWindowReading: DeviceVerdict | null = null
let windowsRun = 0
let framesSeen = 0

function sampleWindow(done: (win: FrameWindow | null, frames: number) => void): void {
  const stamps: number[] = []
  let raf = 0
  let finished = false
  const finish = (win: FrameWindow | null) => {
    if (finished) return
    finished = true
    document.removeEventListener('visibilitychange', onVis)
    done(win, stamps.length)
  }
  const start = performance.now()
  const step = (t: number) => {
    // A first frame arriving long after the start means the tab was
    // hidden meanwhile: those stamps say nothing about the device.
    if (stamps.length === 0 && t - start > 5000) return finish(null)
    stamps.push(t)
    if (t - start < WINDOW_MS) {
      raf = requestAnimationFrame(step)
    } else {
      finish(summariseWindow(stamps))
    }
  }
  raf = requestAnimationFrame(step)
  // A hidden tab starves rAF: abandon the window rather than read it
  // as a struggling device.
  const onVis = () => {
    if (document.visibilityState === 'hidden') {
      cancelAnimationFrame(raf)
      finish(null)
    }
  }
  document.addEventListener('visibilitychange', onVis)
}

function onWindow(win: FrameWindow | null, frames: number): void {
  // Every finished window counts toward the monitor's own cost,
  // including the ones too sparse to read.
  windowsRun += 1
  framesSeen += frames
  if (!win || !probe) return
  const reading = windowVerdict(probe.gl, win)
  // Stability: the measurement moves only when two windows in a row
  // read the same way. Software graphics is a fact, not a mood — it
  // settles the measurement at once.
  const stable = reading === lastWindowReading || probe.gl === 'software'
  lastWindowReading = reading
  if (!stable || reading === measuredVerdict) return
  measuredVerdict = reading
  store(VERDICT_KEY, reading)
  if (readMode() === 'auto') maybeSuggest()
  broadcast()
}

// ---------------------------------------------------------------------------
// Suggesting (once per device state, at a safe moment)
// ---------------------------------------------------------------------------

let suggestTimer: ReturnType<typeof setTimeout> | null = null
let suggestionShownFor: string | null = null

/**
 * Whether a toast surface is mounted right now. The signed-in app
 * registers its surface on mount (AuthenticatedApp); the signed-out
 * landing has none. Suggestions hold until a surface exists rather
 * than firing into the void.
 */
let toastSurfaceReady = false
export function setToastSurfaceReady(ready: boolean): void {
  toastSurfaceReady = ready
}

/**
 * The suggestion's words, in the student's plain language, naming
 * the level it would actually switch to (the measured one — which
 * is not always the same level: a device that is coping, but not
 * flying, is offered Balanced, not Smoother). Pure, unit-tested.
 */
export function suggestionText(implied: AnimTier, applied: AnimTier): string {
  return TIER_RANK[implied] < TIER_RANK[applied]
    ? `Animations look choppy on this device — switch to ${ANIM_TIER_LABELS[implied]} mode?`
    : `This device can show the prettier animations — switch to ${ANIM_TIER_LABELS[implied]}?`
}

function maybeSuggest(): void {
  if (suggestTimer !== null || suggestionShownFor !== null) return
  const implied = tierForVerdict(measuredVerdict)
  const applied = appliedTier ?? effectiveTier()
  const episode = suggestionEpisode(readMode(), applied, implied, readSuggestKey())
  if (!episode) return
  const tryShow = () => {
    suggestTimer = null
    // The world may have moved on while we waited for a safe moment.
    if (suggestionShownFor !== null) return
    if (
      suggestionEpisode(readMode(), appliedTier ?? effectiveTier(), tierForVerdict(measuredVerdict), readSuggestKey()) !==
      episode
    )
      return
    // Wait for a safe moment AND for a toast surface to exist: the
    // signed-out landing mounts none, and an offer fired into the
    // void would still count as shown. The retry loop holds it
    // until the student is in the app, where the surface lives.
    if (document.visibilityState !== 'visible' || updateBlocked() || !toastSurfaceReady) {
      suggestTimer = setTimeout(tryShow, SUGGEST_RETRY_MS)
      return
    }
    suggestionShownFor = episode
    const record = (accepted: boolean) => {
      store(SUGGEST_KEY, episode)
      if (accepted) {
        // Auto stays on; the level in use now follows this
        // measurement until a different one is accepted.
        verdict = measuredVerdict
        applyNow()
        broadcast()
      }
    }
    // The app's one toast surface (components/ui/sonner — today the
    // glass kit's toaster stands there). Its option names are the
    // kit's: the action runs onAction, the cancel onCancel, and any
    // other close arrives through onDismiss (which also follows an
    // accepted action — record() is safe to call twice; the first
    // word stands).
    void import('@/components/ui/sonner')
      .then(({ toast }) => {
        toast(suggestionText(implied, applied), {
          duration: 15_000,
          action: { label: 'Switch', onAction: () => record(true) },
          cancel: { label: 'Not now', onCancel: () => record(false) },
          onDismiss: () => record(false),
        })
      })
      .catch(() => {
        // No toast surface in this build: the episode stays open and
        // a later measurement change can offer it again.
        suggestionShownFor = null
      })
  }
  suggestTimer = setTimeout(tryShow, 1500)
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

let started = false

/** Debug surface for the drive rigs: what the monitor has seen and
 *  what it costs. Not shown to students anywhere. */
export function animPerfDebug(): {
  probe: Probe | null
  verdict: DeviceVerdict | null
  appliedTier: AnimTier | null
  windowsRun: number
  framesSeen: number
} {
  return { probe, verdict: measuredVerdict, appliedTier, windowsRun, framesSeen }
}

export function initAnimPerf(): void {
  if (started || typeof window === 'undefined') return
  started = true
  ;(window as unknown as { __animPerf: typeof animPerfDebug }).__animPerf = animPerfDebug
  osReduced = osReducedMotion()
  // Before first paint and before any glass engine exists: from
  // here the reduced-motion question also carries the level.
  installCalmBridge()
  try {
    window
      .matchMedia('(prefers-reduced-motion: reduce)')
      .addEventListener('change', () => {
        osReduced = osReducedMotion()
        applyNow()
        broadcast()
      })
  } catch {
    /* no matchMedia: the OS cap simply never applies */
  }
  probe = runProbe()
  // Software graphics is a fact known right now, not after the first
  // sampling window (load + 1.5 s + 2 s): settle the measurement at
  // once so Auto applies the calmer level on this very first visit,
  // before any glass surface has burned seconds of CPU drawing in
  // software (glass-speed audit P0, 2026-12-12). The glass engine
  // itself also refuses a software renderer and serves its CSS
  // fallback; this keeps Motion/CSS at the matching level. A manual
  // Settings pick still wins outright in resolveTier.
  if (probe.gl === 'software' && measuredVerdict !== 'struggling') {
    measuredVerdict = 'struggling'
    verdict = 'struggling'
    store(VERDICT_KEY, 'struggling')
  }
  applyNow()
  // Under a manual Settings pick there is nothing to measure for —
  // the student's choice rules and the sampler stays asleep.
  if (readMode() !== 'auto') return
  // First window once the shell has settled; then a window every
  // ~50 s while the page is in front of the student.
  const kick = () => {
    sampleWindow(onWindow)
    window.setInterval(() => {
      if (document.visibilityState === 'visible') sampleWindow(onWindow)
    }, SAMPLE_EVERY_MS)
  }
  if (document.readyState === 'complete') window.setTimeout(kick, 1500)
  else window.addEventListener('load', () => window.setTimeout(kick, 1500), { once: true })
}
