/**
 * The one voice module — every surface that speaks goes through here, and
 * every surface speaks with the QIS walk's voice standard:
 *
 * - One voice: the server's Edge neural voice (config `tts_voice`,
 *   en-IN-NeerjaNeural). /api/tts is the only synthesis route; the walk's
 *   fixture clips were generated through it too.
 * - One unit at a time: speech is split into sentence units (server-side
 *   jeerag.speech.speech_units — one sentence per unit, 360-char cap, the
 *   walk adapter's say-line discipline in lessonAdapter.ts) and played
 *   unit by unit, never as one whole-answer blob.
 * - Teacher pacing: between units the voice rests, the way the walk's
 *   player rests between lines (lesson-core.js pauseWant: a base pause
 *   plus a per-second-of-speech share, capped). The cap is the PEN
 *   contract's sentence-end slack, 600 ms (PEN.slack). Quizrr's own pause
 *   table (guides/language.json) is not vendored into jeerag, so the base
 *   and per-second values below are jeerag's filling of that shape.
 * - Maths is spoken as words on every surface: the server linearises
 *   (jeerag/speech.py) before synthesis, and the browser fallback speaks
 *   the same linearised units — never raw TeX.
 * - Follow-along: when a surface passes its rendered container, the block
 *   being spoken is highlighted as the voice reaches it (block-level,
 *   mapped by speakable-length proportion — the answer's equivalent of
 *   the board writing on the spoken word). If the mapping cannot be
 *   built, the voice still plays, unhighlighted; there is no fake
 *   highlight.
 *
 * The voice on/off preference is remembered in localStorage
 * ('jeerag.voice') and broadcast on VOICE_EVENT, as before.
 */
import { useEffect, useState } from 'react'

export const VOICE_KEY = 'jeerag.voice'
export const VOICE_EVENT = 'jeerag-voice-change'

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

// --- the pacing standard (pauseWant's shape; see the header) ---------------
const GAP_BASE_MS = 250
const GAP_PER_SEC_MS = 30
const GAP_MAX_MS = 600 // PEN.slack: the walk's sentence-end rest cap
const CHARS_PER_SEC = 16 // fallbackTiming's estimate (62 ms/char) for the browser voice

function gapAfter(unitSeconds: number): number {
  return Math.min(GAP_MAX_MS, GAP_BASE_MS + GAP_PER_SEC_MS * Math.max(0, unitSeconds))
}

// --- unit splitting (client mirror of jeerag.speech.speech_units) ----------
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

// --- server round-trips ------------------------------------------------------

async function fetchUnits(text: string, signal: AbortSignal): Promise<string[]> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, mode: 'units' }),
    signal,
  })
  if (res.ok) {
    const data = (await res.json().catch(() => ({}))) as { units?: string[] }
    if (Array.isArray(data.units) && data.units.length) return data.units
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
  return splitSpeechUnits(data.text)
}

async function fetchUnitAudio(unit: string, signal: AbortSignal): Promise<Blob> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: unit }),
    signal,
  })
  if (res.ok && (res.headers.get('content-type') ?? '').includes('audio')) {
    return res.blob()
  }
  throw new Error('MP3 unavailable on this server')
}

// --- playback ------------------------------------------------------------------

function playAudio(blob: Blob, signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    const started = performance.now()
    const cleanup = () => URL.revokeObjectURL(url)
    audio.onended = () => {
      cleanup()
      resolve((performance.now() - started) / 1000)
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

function speakUnitInBrowser(unit: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!('speechSynthesis' in window)) {
      reject(new Error('This browser has no speech voice'))
      return
    }
    const u = new SpeechSynthesisUtterance(unit)
    u.lang = 'en-IN'
    u.onend = () => resolve()
    u.onerror = (e) =>
      e.error === 'interrupted' || e.error === 'canceled'
        ? resolve()
        : reject(new Error('Browser speech failed'))
    signal.addEventListener('abort', () => window.speechSynthesis.cancel())
    window.speechSynthesis.speak(u)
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
  /** Called as each unit starts — the hook follow-along is built on. */
  onUnit?: (index: number, unit: string) => void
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
  const units = await fetchUnits(text, sig)
  if (!units.length) throw new Error('Nothing speakable in this answer')
  const follow = opts?.followAlong ? startFollowAlong(opts.followAlong, units) : null
  // Flush any orphaned browser utterance from an earlier session (a
  // surface that unmounted mid-speech) before this session starts.
  if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  try {
    let browserVoice = false
    let nextAudio: Promise<Blob> | null = fetchUnitAudio(units[0], sig).catch((e: unknown) => {
      browserVoice = true
      throw e
    })
    // The catch above flips the session to the browser voice; swallow the
    // rejection here and let the loop below handle unit 0 in-browser.
    nextAudio?.catch(() => undefined)
    for (let i = 0; i < units.length; i++) {
      if (sig.aborted) return
      const unit = units[i]
      opts?.onUnit?.(i, unit)
      follow?.set(i)
      let seconds: number
      if (browserVoice) {
        await speakUnitInBrowser(unit, sig)
        seconds = unit.length / CHARS_PER_SEC
      } else {
        try {
          const blob = await (nextAudio as Promise<Blob>)
          nextAudio =
            i + 1 < units.length
              ? fetchUnitAudio(units[i + 1], sig).catch((e: unknown) => {
                  browserVoice = true
                  throw e
                })
              : null
          nextAudio?.catch(() => undefined)
          seconds = await playAudio(blob, sig)
        } catch {
          if (sig.aborted) return
          // MP3 path failed (server cannot synthesise): same words,
          // browser voice, from this unit on.
          browserVoice = true
          await speakUnitInBrowser(unit, sig)
          seconds = unit.length / CHARS_PER_SEC
        }
      }
      if (sig.aborted) return
      if (i < units.length - 1) await rest(gapAfter(seconds), sig)
    }
  } finally {
    follow?.stop()
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }
}
