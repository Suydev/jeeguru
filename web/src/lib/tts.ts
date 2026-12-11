/**
 * The one voice module — every surface that speaks goes through here, and
 * every surface speaks with the QIS walk's voice standard:
 *
 * - One voice: the server's Edge neural voice (config `tts_voice`,
 *   en-IN-NeerjaNeural). /api/tts is the only synthesis route; the walk's
 *   fixture clips were generated through it too. The route is served by
 *   its own lightweight function (api/tts.py — no search stack, no
 *   per-request database trip), so a press no longer pays the monolith's
 *   cold start.
 * - A spoken script, not prose read aloud: the server's scriptifier
 *   (jeeguru.speech.spoken_units) turns the text into what a teacher
 *   SAYS — a framing line opens a long answer, headings become spoken
 *   signposts, a check-in closes each section, and every unit carries a
 *   kind whose prosody (rate/pitch) shapes its delivery: a check-in
 *   lifts like a question, a signpost runs slower.
 * - First sound fast: on press, the first unit's audio is fired
 *   immediately from a local split (the framing line, or the first
 *   sentence — the splitter never cuts inside a formula) while the
 *   server's units are still being fetched; the clip is used only if
 *   its cache key matches the server unit's key exactly. The remaining
 *   units' audio is then fetched in parallel, not one by one.
 * - Clips are cached on the device: an IndexedDB store ('jeeguru-audio',
 *   ~50 MB, least-recently-used eviction) keyed by the server's own
 *   unit key (voice + prosody + text), so a repeat press — or a sentence
 *   shared across answers — starts instantly. The first stored clip
 *   asks the browser for persistent storage (the PWA contract), so the
 *   cache is not casually evicted; prefetch warms it during idle time.
 *   The cache is cleared on logout: answer audio derives from the
 *   student's own chats. (The service worker cannot hold these clips —
 *   the Cache API does not store POST responses — so IndexedDB with
 *   persisted storage is the PWA machinery for them.)
 * - Teacher pacing: between units the voice rests, the way the walk's
 *   player rests between lines (lesson-core.js pauseWant: a base pause
 *   plus a per-second-of-speech share, capped at the PEN contract's
 *   600 ms sentence-end slack) — and rests longer (900 ms) after a
 *   check-in, the way a teacher waits for the nod.
 * - Maths is spoken as words on every surface: the server linearises
 *   (jeeguru/speech.py) before synthesis — never raw TeX.
 * - One voice, no substitutes: if the server voice cannot produce a
 *   unit's clip, playback stops and the surface says so ("Couldn't
 *   read this aloud"). The app never swaps in the browser's built-in
 *   voice mid-answer — a different voice at a different speed is worse
 *   than an honest stop.
 * - Follow-along: when a surface passes its rendered container, the block
 *   being spoken is highlighted as the voice reaches it (block-level,
 *   mapped by speakable-length proportion — the answer's equivalent of
 *   the board writing on the spoken word). If the mapping cannot be
 *   built, the voice still plays, unhighlighted; there is no fake
 *   highlight.
 *
 * - Sync (2026-12-11): latency is allowed, drift is not. Caption,
 *   highlight and pen reveal fire from the clip's own `playing`
 *   event — never when the unit is requested — and progress inside a
 *   unit reads the audio clock (currentTime/duration) on animation
 *   frames. Every unit reports a measured VoiceSyncSample (latency
 *   vs offset; offset budget 300 ms) via opts.onSync. Pure logic in
 *   voiceSync.ts.
 *
 * The voice on/off preference is remembered in localStorage
 * ('jeeguru.voice') and broadcast on VOICE_EVENT, as before.
 */
import { useEffect, useState } from 'react'
import { makeSyncSample, progressFraction, type VoiceSyncSample } from './voiceSync'

export type { VoiceSyncSample } from './voiceSync'
export { SYNC_BUDGET_MS } from './voiceSync'

export const VOICE_KEY = 'jeeguru.voice'
export const VOICE_EVENT = 'jeeguru-voice-change'

export function voiceEnabled(): boolean {
  try {
    return localStorage.getItem(VOICE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setVoiceEnabled(on: boolean) {
  try {
    localStorage.setItem(VOICE_KEY, on ? 'on' : 'off')
  } catch {
    /* device storage unavailable: the switch still applies this session */
  }
  window.dispatchEvent(new Event(VOICE_EVENT))
}

export function useVoiceEnabled(): boolean {
  const [on, setOn] = useState(voiceEnabled)
  useEffect(() => {
    const sync = () => setOn(voiceEnabled())
    window.addEventListener(VOICE_EVENT, sync)
    return () => window.removeEventListener(VOICE_EVENT, sync)
  }, [])
  return on
}

// --- listen speed (same pattern as the voice on/off preference above) ------
// How fast Listen reads aloud, chosen in Settings → Voice. Remembered in
// localStorage ('jeeguru.listen-speed') and broadcast on LISTEN_SPEED_EVENT
// so any mounted Settings row stays in step. Applied in playAudio() as the
// clip's playbackRate (pitch preserved), so it shapes every spoken unit.

export const LISTEN_SPEED_KEY = 'jeeguru.listen-speed'
export const LISTEN_SPEED_EVENT = 'jeeguru-listen-speed-change'
export const LISTEN_SPEED_MIN = 0.5
export const LISTEN_SPEED_MAX = 2

function clampListenSpeed(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(LISTEN_SPEED_MAX, Math.max(LISTEN_SPEED_MIN, value))
}

export function listenSpeed(): number {
  try {
    const raw = localStorage.getItem(LISTEN_SPEED_KEY)
    if (raw == null) return 1
    return clampListenSpeed(Number.parseFloat(raw))
  } catch {
    return 1
  }
}

export function setListenSpeed(speed: number) {
  const next = clampListenSpeed(speed)
  try {
    localStorage.setItem(LISTEN_SPEED_KEY, String(next))
  } catch {
    /* device storage unavailable: the choice still applies this session */
  }
  window.dispatchEvent(new Event(LISTEN_SPEED_EVENT))
}

export function useListenSpeed(): number {
  const [speed, setSpeed] = useState(listenSpeed)
  useEffect(() => {
    const sync = () => setSpeed(listenSpeed())
    window.addEventListener(LISTEN_SPEED_EVENT, sync)
    return () => window.removeEventListener(LISTEN_SPEED_EVENT, sync)
  }, [])
  return speed
}

// --- the pacing standard (pauseWant's shape; see the header) ---------------
const GAP_BASE_MS = 250
const GAP_PER_SEC_MS = 30
const GAP_MAX_MS = 600 // PEN.slack: the walk's sentence-end rest cap
const CHECKIN_GAP_MS = 900 // after a check-in the teacher waits for the nod

function gapAfter(unitSeconds: number): number {
  return Math.min(GAP_MAX_MS, GAP_BASE_MS + GAP_PER_SEC_MS * Math.max(0, unitSeconds))
}

// --- units -------------------------------------------------------------------

export interface SpeechUnit {
  /** SPOKEN script the voice says (pronunciation layer: "J E E"). */
  text: string
  /** WRITTEN caption the student reads ("JEE", formulas as written);
   *  empty for voice-only frame/check-in units. Never spoken. */
  caption: string
  /** frame | signpost | body | question | checkin (older servers: body) */
  kind: string
  keyTerms: string[]
  rate: string
  pitch: string
  /** The server's cache key for this unit's clip; null from older servers. */
  key: string | null
}

function plainUnit(text: string): SpeechUnit {
  return { text, caption: text, kind: 'body', keyTerms: [], rate: '+0%', pitch: '+0%', key: null }
}

// --- unit splitting (client mirror of jeeguru.speech.speech_units) ----------
// Used only when the server has no 'units' mode (an older deployment): the
// linearised text comes from mode:'text' and is split with the same rules.
const MAX_UNIT_CHARS = 360
const MIN_UNIT_CHARS = 12

export function splitSpeechUnits(spoken: string): string[] {
  const sentences = spoken
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const merged: string[] = []
  for (const s of sentences) {
    if (merged.length && merged[merged.length - 1].length < MIN_UNIT_CHARS) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${s}`
    } else {
      merged.push(s)
    }
  }
  if (merged.length > 1 && merged[merged.length - 1].length < MIN_UNIT_CHARS) {
    merged[merged.length - 2] = `${merged[merged.length - 2]} ${merged[merged.length - 1]}`
    merged.pop()
  }
  const units: string[] = []
  for (const s of merged) {
    if (s.length <= MAX_UNIT_CHARS) {
      units.push(s)
      continue
    }
    const parts = s.split(/(?<=[,;:])\s+/)
    let buf = ''
    const pieces: string[] = []
    for (const part of parts) {
      if (buf && buf.length + 1 + part.length > MAX_UNIT_CHARS) {
        pieces.push(buf)
        buf = part
      } else {
        buf = buf ? `${buf} ${part}` : part
      }
    }
    if (buf) pieces.push(buf)
    // A single clause can still exceed the cap (no punctuation at all):
    // hard-split on word boundaries, like the server splitter.
    for (let piece of pieces) {
      while (piece.length > MAX_UNIT_CHARS) {
        let cut = piece.lastIndexOf(' ', MAX_UNIT_CHARS)
        if (cut < MAX_UNIT_CHARS / 2) cut = MAX_UNIT_CHARS
        units.push(piece.slice(0, cut).trim())
        piece = piece.slice(cut).trim()
      }
      if (piece) units.push(piece)
    }
  }
  return units
}

// --- the on-device clip cache (IndexedDB 'jeeguru-audio') ---------------------
// Derived content, not student records — its own database, NOT the
// student-data store; cleared on logout all the same (clips derive from
// the student's own chats).

const AUDIO_DB_NAME = 'jeeguru-audio'
const AUDIO_STORE = 'clips'
const AUDIO_CACHE_MAX_BYTES = 50 * 1024 * 1024

interface ClipRecord {
  key: string
  blob: Blob
  size: number
  lastUsed: number
}

let persistTried = false

/**
 * Ask the browser to treat this origin's storage as persistent (the PWA
 * storage contract): without it, IndexedDB is best-effort and the
 * browser may evict the clip cache under storage pressure; with it,
 * repeat listens survive like the rest of the installed app's data.
 * Asked once, the first time a clip is actually stored.
 */
function requestPersistentStorage(): void {
  if (persistTried) return
  persistTried = true
  try {
    const s = navigator.storage
    if (s && typeof s.persist === 'function' && typeof s.persisted === 'function') {
      void s
        .persisted()
        .then((already) => (already ? undefined : s.persist()))
        .catch(() => undefined)
    }
  } catch {
    /* storage API unavailable: the cache still works, just evictable */
  }
}

let audioDbPromise: Promise<IDBDatabase | null> | null = null

function openAudioDb(): Promise<IDBDatabase | null> {
  if (audioDbPromise) return audioDbPromise
  audioDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(AUDIO_DB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(AUDIO_STORE, { keyPath: 'key' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return audioDbPromise
}

async function idbGetClip(key: string): Promise<Blob | null> {
  const db = await openAudioDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUDIO_STORE, 'readwrite')
      const store = tx.objectStore(AUDIO_STORE)
      const get = store.get(key)
      get.onsuccess = () => {
        const rec = get.result as ClipRecord | undefined
        if (rec) {
          rec.lastUsed = Date.now()
          store.put(rec)
          resolve(rec.blob)
        } else {
          resolve(null)
        }
      }
      get.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbPutClip(key: string, blob: Blob): Promise<void> {
  requestPersistentStorage()
  const db = await openAudioDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(AUDIO_STORE, 'readwrite')
      const store = tx.objectStore(AUDIO_STORE)
      store.put({ key, blob, size: blob.size, lastUsed: Date.now() } satisfies ClipRecord)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
  // LRU eviction: drop least-recently-used clips until under the cap.
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(AUDIO_STORE, 'readwrite')
      const store = tx.objectStore(AUDIO_STORE)
      const all = store.getAll()
      all.onsuccess = () => {
        const recs = (all.result as ClipRecord[]).sort((a, b) => a.lastUsed - b.lastUsed)
        let total = recs.reduce((sum, r) => sum + r.size, 0)
        for (const rec of recs) {
          if (total <= AUDIO_CACHE_MAX_BYTES) break
          store.delete(rec.key)
          total -= rec.size
        }
        resolve()
      }
      all.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** Drop every cached clip (logout: clips derive from the student's chats). */
export async function clearAudioCache(): Promise<void> {
  const db = await openAudioDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(AUDIO_STORE, 'readwrite')
      tx.objectStore(AUDIO_STORE).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

// --- server round-trips ------------------------------------------------------

async function fetchUnits(text: string, signal: AbortSignal): Promise<SpeechUnit[]> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, mode: 'units' }),
    signal,
  })
  if (res.ok) {
    const data = (await res.json().catch(() => ({}))) as {
      units?: unknown[]
      texts?: string[]
    }
    const rawUnits = Array.isArray(data.units) && data.units.length
      ? data.units
      : Array.isArray(data.texts) && data.texts.length
        ? data.texts
        : null
    if (rawUnits) {
      return rawUnits
        .map((u): SpeechUnit => {
          if (typeof u === 'string') return plainUnit(u)
          const o = (u ?? {}) as Record<string, unknown>
          return {
            text: String(o.text ?? ''),
            caption: typeof o.caption === 'string' ? o.caption : String(o.text ?? ''),
            kind: String(o.kind ?? 'body'),
            keyTerms: Array.isArray(o.key_terms) ? (o.key_terms as string[]) : [],
            rate: String(o.rate ?? '+0%'),
            pitch: String(o.pitch ?? '+0%'),
            key: typeof o.key === 'string' ? o.key : null,
          }
        })
        .filter((u) => u.text)
    }
  }
  if (res.status === 400) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error ?? 'Nothing speakable in this answer')
  }
  // Older server without a units mode: same words, split here.
  const alt = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, mode: 'text' }),
    signal,
  })
  if (!alt.ok) throw new Error('Voice is unavailable right now')
  const data = (await alt.json()) as { ok?: boolean; text?: string }
  if (!data.ok || !data.text) throw new Error('Voice is unavailable right now')
  return splitSpeechUnits(data.text).map(plainUnit)
}

interface FetchedAudio {
  blob: Blob
  /** The serving route's key for the clip it actually synthesised. */
  key: string | null
}

async function fetchAudioForText(
  text: string,
  kind: string,
  signal: AbortSignal,
): Promise<FetchedAudio> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, kind }),
    signal,
  })
  if (res.ok && (res.headers.get('content-type') ?? '').includes('audio')) {
    const blob = await res.blob()
    const key = res.headers.get('x-tts-key')
    if (key) void idbPutClip(key, blob)
    return { blob, key }
  }
  throw new Error('MP3 unavailable on this server')
}

async function getUnitAudio(unit: SpeechUnit, signal: AbortSignal): Promise<Blob> {
  if (unit.key) {
    const hit = await idbGetClip(unit.key)
    if (hit) return hit
  }
  const { blob, key } = await fetchAudioForText(unit.text, unit.kind, signal)
  // A route that announces no key (older deployment): file the clip under
  // the unit's own key when it has one — best effort, same words.
  if (!key && unit.key) void idbPutClip(unit.key, blob)
  return blob
}

// --- the fast first unit (L3) --------------------------------------------------
// The scriptifier's framing line, mirrored from jeeguru/speech.py: a long
// answer's first unit is always this exact line, so its audio can be
// fired the moment Listen is pressed — before the units call returns.
const FRAME_TEXT = 'Let us take this step by step.' // must match speech.py exactly, else first clip is discarded and intro waits
// The server adds the frame when the script reaches 4 units; a long text
// is the reliable client-side proxy for that.
const FRAME_MIN_CHARS = 600

/** First sentence of the raw text, never cutting inside a $…$ formula. */
function firstSentenceChunk(text: string): string | null {
  let i = 0
  const n = text.length
  while (i < n) {
    if (text.startsWith('$$', i)) {
      const end = text.indexOf('$$', i + 2)
      if (end < 0) return null
      i = end + 2
      continue
    }
    if (text[i] === '$') {
      const end = text.indexOf('$', i + 1)
      if (end < 0) return null
      i = end + 1
      continue
    }
    if (text.startsWith('\\[', i)) {
      const end = text.indexOf('\\]', i + 2)
      if (end < 0) return null
      i = end + 2
      continue
    }
    if (text.startsWith('\\(', i)) {
      const end = text.indexOf('\\)', i + 2)
      if (end < 0) return null
      i = end + 2
      continue
    }
    const ch = text[i]
    if (ch === '.' || ch === '!' || ch === '?') {
      const next = text[i + 1]
      if (next === undefined || /\s/.test(next)) {
        const chunk = text.slice(0, i + 1).trim()
        return chunk.length >= 2 ? chunk : null
      }
    }
    if (i > MAX_UNIT_CHARS) break
    i += 1
  }
  const slice = text.slice(0, MAX_UNIT_CHARS)
  const cut = slice.lastIndexOf(' ')
  if (cut < MAX_UNIT_CHARS / 2) return null
  const chunk = slice.slice(0, cut).trim()
  return chunk.length >= 2 ? chunk : null
}

function firstLocalFire(text: string): { raw: string; kind: string } | null {
  const t = text.trim()
  if (!t) return null
  if (t.length >= FRAME_MIN_CHARS) return { raw: FRAME_TEXT, kind: 'frame' }
  const chunk = firstSentenceChunk(t)
  return chunk ? { raw: chunk, kind: 'body' } : null
}

// --- prefetch (L5) -------------------------------------------------------------

const prefetchedTexts = new Set<string>()

/**
 * Warm the first unit of a Listen text in the background: fetch its
 * spoken script and file unit 1's clip in the device cache, so the
 * eventual press starts instantly. Fire-and-forget; failures are silent
 * (a press simply does the work itself).
 */
/** One spoken line's clip, for callers that play audio outside the
 *  speech-unit pipeline (the walk's per-section voice chunks). Goes
 *  through the same /api/tts spoken-script path as everything else —
 *  the server scriptifies the text (maths read aloud properly) — and
 *  the clip is filed in the same on-device cache. Null when the voice
 *  service cannot produce it; callers fall back to silence. */
export async function fetchClipForSay(text: string): Promise<Blob | null> {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return null
  try {
    const { blob } = await fetchAudioForText(clean, 'body', new AbortController().signal)
    return blob
  } catch {
    return null
  }
}

export function prefetchSpeech(text: string): void {
  const t = (text ?? '').trim()
  if (!t || !voiceEnabled()) return
  if (prefetchedTexts.has(t)) return
  if (prefetchedTexts.size > 64) prefetchedTexts.clear()
  prefetchedTexts.add(t)
  const warm = async () => {
    try {
      const ctrl = new AbortController()
      const units = await fetchUnits(t, ctrl.signal)
      if (units.length) await getUnitAudio(units[0], ctrl.signal)
    } catch {
      /* warm-up only */
    }
  }
  // Prefetch is background work: run it when the browser is idle (the
  // PWA way — never compete with the student's taps and typing), with a
  // plain timer as the fallback where requestIdleCallback is missing.
  const ric = (
    window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void
    }
  ).requestIdleCallback
  if (typeof ric === 'function') {
    ric(() => void warm(), { timeout: 3000 })
  } else {
    window.setTimeout(() => void warm(), 400)
  }
}

// --- playback ------------------------------------------------------------------

interface PlayHooks {
  /** Fired once, from the audio element's own `playing` event — the
   *  first moment sound exists. Caption/highlight/pen reveal here. */
  onStart?: (playingAt: number, durationMs: number) => void
  /** Animation-frame progress from the audio clock itself. */
  onProgress?: (fraction: number, currentMs: number, durationMs: number) => void
}

function playAudio(blob: Blob, signal: AbortSignal, hooks?: PlayHooks): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    // The student's Listen speed (Settings → Voice), pitch preserved so a
    // faster read stays the same voice, just quicker.
    audio.playbackRate = listenSpeed()
    audio.preservesPitch = true
    let startedAt: number | null = null
    let raf = 0
    let settled = false
    const durationMs = () =>
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : 0
    const tick = () => {
      if (settled) return
      const currentMs = (audio.currentTime || 0) * 1000
      hooks?.onProgress?.(progressFraction(currentMs, durationMs()), currentMs, durationMs())
      raf = requestAnimationFrame(tick)
    }
    const begin = () => {
      if (startedAt != null) return
      startedAt = performance.now()
      hooks?.onStart?.(startedAt, durationMs())
      if (hooks?.onProgress) raf = requestAnimationFrame(tick)
    }
    const cleanup = () => {
      settled = true
      cancelAnimationFrame(raf)
      URL.revokeObjectURL(url)
    }
    // Reveal locks to first sound, not to the request: synthesis and
    // buffering latency moves nothing on screen.
    audio.addEventListener('playing', begin)
    audio.onended = () => {
      begin() // a clip too short for `playing` still reveals, measured
      const seconds = startedAt == null ? 0 : (performance.now() - startedAt) / 1000
      cleanup()
      resolve(seconds)
    }
    audio.onerror = () => {
      cleanup()
      reject(new Error('Audio playback failed'))
    }
    signal.addEventListener('abort', () => {
      audio.pause()
      cleanup()
      resolve(0)
    })
    audio.play().catch((err: unknown) => {
      cleanup()
      reject(err instanceof Error ? err : new Error('Audio playback failed'))
    })
  })
}

function rest(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) {
      resolve()
      return
    }
    const t = window.setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(t)
        resolve()
      },
      { once: true },
    )
  })
}

// --- follow-along ---------------------------------------------------------------

interface FollowAlong {
  set: (unitIndex: number) => void
  stop: () => void
}

const BLOCK_SELECTOR = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, table'

function startFollowAlong(container: HTMLElement, units: string[]): FollowAlong | null {
  const all = Array.from(container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))
  const blocks = all.filter(
    (el) => !all.some((other) => other !== el && other.contains(el)) && (el.textContent ?? '').trim().length > 0,
  )
  if (!blocks.length || !units.length) return null
  const blockLens = blocks.map((el) => (el.textContent ?? '').length)
  const totalBlocks = blockLens.reduce((a, b) => a + b, 0)
  const totalUnits = units.reduce((a, u) => a + u.length, 0)
  if (!totalBlocks || !totalUnits) return null
  // Assign each unit to a block by cumulative speakable-length proportion:
  // both sequences come from the same source text, in the same order.
  const assignment: number[] = []
  let blockIdx = 0
  let blockEnd = blockLens[0]
  let heard = 0
  for (const unit of units) {
    heard += unit.length
    while (blockIdx < blocks.length - 1 && heard / totalUnits > blockEnd / totalBlocks) {
      blockIdx += 1
      blockEnd += blockLens[blockIdx]
    }
    assignment.push(blockIdx)
  }
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let current: HTMLElement | null = null
  return {
    set(unitIndex: number) {
      const next = blocks[assignment[unitIndex]] ?? null
      if (!next || next === current) return
      current?.classList.remove('voice-current')
      current = next
      current.classList.add('voice-current')
      current.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' })
    },
    stop() {
      current?.classList.remove('voice-current')
      current = null
    },
  }
}

// --- the public entry point -------------------------------------------------------

export interface SpeakOptions {
  /** Called when each unit's voice actually starts (the clip's
   *  `playing` event) — never during synthesis latency. Caption,
   *  highlight and pen reveal belong here. */
  onUnit?: (index: number, unit: string) => void
  /** Audio-clock progress inside the current unit, per animation
   *  frame: pen/caption position locks to this, not a timer. */
  onUnitProgress?: (index: number, fraction: number, currentMs: number, durationMs: number) => void
  /** Measured latency vs offset for every unit (offset budget
   *  SYNC_BUDGET_MS). Proof, not assumption. */
  onSync?: (sample: VoiceSyncSample) => void
  /** Rendered container whose blocks are highlighted as they are spoken. */
  followAlong?: HTMLElement | null
}

export async function speakText(
  text: string,
  signal?: AbortSignal,
  opts?: SpeakOptions,
): Promise<void> {
  if (!text.trim()) throw new Error('Nothing to read yet')
  const sig = signal ?? new AbortController().signal
  // L3: fire the first unit's audio NOW, in parallel with the units call
  // — the press no longer waits for a full serial round-trip before any
  // sound exists. The fired clip joins the session only if the key the
  // server stamps on it matches unit 1's announced key exactly; a local
  // split that diverges from the server's is simply filed in the cache
  // under its own key and unit 1 is fetched properly.
  const local = firstLocalFire(text)
  const firstFire: Promise<FetchedAudio | null> = local
    ? fetchAudioForText(local.raw, local.kind, sig).catch(() => null)
    : Promise.resolve(null)
  const units = await fetchUnits(text, sig)
  if (!units.length) throw new Error('Nothing speakable in this answer')
  const follow = opts?.followAlong
    ? startFollowAlong(opts.followAlong, units.map((u) => u.caption || u.text))
    : null
  try {
    const pending = new Map<number, Promise<Blob>>()
    const fired = await firstFire
    if (fired && fired.key && units[0].key === fired.key) {
      pending.set(0, Promise.resolve(fired.blob))
    }
    const ensureAudio = (i: number): Promise<Blob> => {
      let p = pending.get(i)
      if (!p) {
        p = getUnitAudio(units[i], sig)
        pending.set(i, p)
      }
      return p
    }
    // Every remaining unit's audio in parallel (L3): synthesis overlaps
    // playback instead of trailing one unit behind it.
    for (let i = 1; i < units.length; i++) {
      void ensureAudio(i).catch(() => undefined)
    }
    for (let i = 0; i < units.length; i++) {
      if (sig.aborted) return
      const unit = units[i]
      let seconds: number
      try {
        const requestedAt = performance.now()
        const blob = await ensureAudio(i)
        seconds = await playAudio(blob, sig, {
          onStart: (playingAt, durationMs) => {
            // One tick: voice, caption, highlight and pen together.
            opts?.onUnit?.(i, unit.text)
            follow?.set(i)
            opts?.onSync?.(makeSyncSample({
              unitIndex: i, requestedAt, playingAt,
              revealedAt: performance.now(), durationMs,
            }))
          },
          onProgress: opts?.onUnitProgress
            ? (fraction, currentMs, durationMs) => opts.onUnitProgress?.(i, fraction, currentMs, durationMs)
            : undefined,
        })
      } catch {
        if (sig.aborted) return
        // The one voice could not produce or play this unit's clip:
        // stop and let the surface say so. Never swap in the browser's
        // built-in voice — the student would hear a different voice at
        // a different speed from this unit on.
        throw new Error('Voice is unavailable right now')
      }
      if (sig.aborted) return
      if (i < units.length - 1) {
        await rest(unit.kind === 'checkin' ? CHECKIN_GAP_MS : gapAfter(seconds), sig)
      }
    }
  } finally {
    follow?.stop()
  }
}
