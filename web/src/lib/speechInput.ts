// web/src/lib/speechInput.ts
import { useCallback, useEffect, useRef, useState } from 'react'

export type SpeechState = 'idle' | 'listening' | 'error'

export interface SpeechInput {
  supported: boolean
  state: SpeechState
  transcript: string
  interim: string
  seconds: number
  levels: number[] | null
  error: string | null
  start: () => void
  stop: () => Promise<string>
  discard: () => void
  reset: () => void
}

type SpeechErrorCode =
  | 'no-speech'
  | 'aborted'
  | 'audio-capture'
  | 'network'
  | 'not-allowed'
  | 'service-not-allowed'
  | 'bad-grammar'
  | 'language-not-supported'

interface SpeechRecognitionAlternative {
  transcript: string
  confidence: number
}

interface SpeechRecognitionResult {
  readonly isFinal: boolean
  readonly length: number
  item(index: number): SpeechRecognitionAlternative
  [index: number]: SpeechRecognitionAlternative
}

interface SpeechRecognitionResultList {
  readonly length: number
  item(index: number): SpeechRecognitionResult
  [index: number]: SpeechRecognitionResult
}

interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number
  readonly results: SpeechRecognitionResultList
}

interface SpeechRecognitionErrorEvent extends Event {
  readonly error: SpeechErrorCode
  readonly message: string
}

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean
  interimResults: boolean
  lang: string
  maxAlternatives: number
  start(): void
  stop(): void
  abort(): void
  onresult:
    | ((this: BrowserSpeechRecognition, event: SpeechRecognitionEvent) => void)
    | null
  onerror:
    | ((this: BrowserSpeechRecognition, event: SpeechRecognitionErrorEvent) => void)
    | null
  onend: ((this: BrowserSpeechRecognition, event: Event) => void) | null
}

interface BrowserSpeechRecognitionConstructor {
  new (): BrowserSpeechRecognition
}

declare global {
  interface Window {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor
    webkitAudioContext?: typeof AudioContext
  }
}

const BLOCKED =
  'Microphone is blocked. Allow microphone access in your browser settings, then tap the mic again.'
const NETWORK = 'Voice needs internet. Check your connection and tap the mic again.'
const NO_MIC = 'No microphone found on this device.'
const LOOP_FAIL = 'Voice could not start. Close other microphone apps, then tap the mic again.'
const UNSUPPORTED = 'Voice typing is not supported in this browser. Try Chrome or Safari.'

function speechCtor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null
}

function appendWords(base: string, words: string) {
  const next = words.trim()
  if (!next) return base
  return base.trim() ? `${base.trim()} ${next}` : next
}

/* Language rule (2026-12-10): English first. Voice starts in Indian
   English, which handles Hinglish speech best-effort. If the student's
   existing composer text is Hindi (Devanagari), the next voice session
   listens in Hindi instead — the student's own words choose. */
export function speechLangForText(text: string): 'en-IN' | 'hi-IN' {
  return /[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN'
}

export function useSpeechInput(options?: {
  lang?: string
  seedText?: string
}): SpeechInput {
  const supported = speechCtor() !== null
  const lang = options?.lang ?? speechLangForText(options?.seedText ?? '')

  const [state, setState] = useState<SpeechState>('idle')
  const [transcript, setTranscript] = useState('')
  const [interim, setInterim] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [levels, setLevels] = useState<number[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const mounted = useRef(true)
  const wanted = useRef(false)
  const recognition = useRef<BrowserSpeechRecognition | null>(null)
  const restartTimer = useRef<number | null>(null)
  const clockTimer = useRef<number | null>(null)
  const startedAt = useRef(0)
  const lastStartAt = useRef(0)
  const instantEnds = useRef(0)
  const transcriptRef = useRef('')
  const interimRef = useRef('')
  const secondsRef = useRef(0)
  const levelStream = useRef<MediaStream | null>(null)
  const levelCtx = useRef<AudioContext | null>(null)
  const levelRaf = useRef(0)
  const stopResolve = useRef<((t:string)=>void)|null>(null)

  const clearRestart = useCallback(() => {
    if (restartTimer.current !== null) {
      window.clearTimeout(restartTimer.current)
      restartTimer.current = null
    }
  }, [])

  const stopClock = useCallback(() => {
    if (clockTimer.current !== null) {
      window.clearInterval(clockTimer.current)
      clockTimer.current = null
    }
  }, [])

  const startClock = useCallback(() => {
    if (clockTimer.current !== null) return
    startedAt.current = Date.now() - secondsRef.current * 1000
    clockTimer.current = window.setInterval(() => {
      if (!wanted.current || !mounted.current) return
      const next = Math.floor((Date.now() - startedAt.current) / 1000)
      secondsRef.current = next
      setSeconds(next)
    }, 250)
  }, [])

  const stopLevels = useCallback(() => {
    cancelAnimationFrame(levelRaf.current)
    levelStream.current?.getTracks().forEach(t=>t.stop()); levelStream.current=null
    void levelCtx.current?.close().catch(()=>{}); levelCtx.current=null
    setLevels(null)
  }, [])

  const beginLevels = useCallback(async () => {
    // REAL mic levels only (Suyash: fake waveform is cheating). One
    // analyser stream drives bars from actual sound; if it fails,
    // levels stay null and bars stay flat — never pretend.
    if (levelStream.current || !navigator.mediaDevices?.getUserMedia) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}})
      if (!wanted.current) { stream.getTracks().forEach(t=>t.stop()); return }
      levelStream.current = stream
      const Ctx = window.AudioContext ?? window.webkitAudioContext
      if (!Ctx) return
      const ctx = new Ctx(); levelCtx.current = ctx
      const src = ctx.createMediaStreamSource(stream)
      const an = ctx.createAnalyser(); an.fftSize = 256; an.smoothingTimeConstant = 0.55
      src.connect(an)
      const data = new Uint8Array(an.frequencyBinCount)
      const tick = () => {
        if (!wanted.current) return
        an.getByteTimeDomainData(data)
        let sum=0; for (const v of data) { const d=(v-128)/128; sum+=d*d }
        const rms = Math.min(1, Math.sqrt(sum/data.length)*3.2)
        setLevels(prev => [...(prev ?? Array(56).fill(0.04)).slice(-55), Math.max(0.04,rms)])
        levelRaf.current = requestAnimationFrame(tick)
      }
      tick()
    } catch { setLevels(null) }
  }, [])

  const fail = useCallback(
    (message: string) => {
      wanted.current = false
      clearRestart()
      stopClock()
      stopLevels()
      recognition.current?.abort()
      recognition.current = null
      if (!mounted.current) return
      setInterim('')
      setError(message)
      setState('error')
    },
    [clearRestart, stopClock, stopLevels],
  )

  const startRecognition = useCallback(() => {
    const Ctor = speechCtor()
    if (!Ctor) {
      fail(UNSUPPORTED)
      return
    }

    clearRestart()

    const rec = new Ctor()
    rec.lang = lang
    rec.continuous = true
    rec.interimResults = true
    rec.maxAlternatives = 1

    rec.onresult = (event) => {
      let finalWords = ''
      let interimWords = ''

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]
        const text = result[0]?.transcript ?? ''
        if (result.isFinal) finalWords = appendWords(finalWords, text)
        else interimWords = appendWords(interimWords, text)
      }

      if (finalWords) {
        transcriptRef.current = appendWords(transcriptRef.current, finalWords)
        setTranscript(transcriptRef.current)
      }
      interimRef.current = interimWords
      setInterim(interimWords)
    }

    rec.onerror = (event) => {
      if (!wanted.current) return

      if (event.error === 'no-speech' || event.error === 'aborted') return
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        fail(BLOCKED)
        return
      }
      if (event.error === 'network') {
        fail(NETWORK)
        return
      }
      if (event.error === 'audio-capture') {
        fail(NO_MIC)
      }
    }

    rec.onend = () => {
      if (recognition.current === rec) recognition.current = null
      if (!wanted.current) { const t=appendWords(transcriptRef.current, interimRef.current); interimRef.current=''; setInterim(''); stopResolve.current?.(t); stopResolve.current=null }

      if (!wanted.current) return

      const instant = Date.now() - lastStartAt.current < 800
      instantEnds.current = instant ? instantEnds.current + 1 : 0

      if (instantEnds.current > 5) {
        fail(LOOP_FAIL)
        return
      }

      restartTimer.current = window.setTimeout(startRecognition, instant ? 900 : 700) // slow restart = fewer Google beeps
    }

    recognition.current = rec
    lastStartAt.current = Date.now()

    try {
      rec.start()
      setError(null)
      setState('listening')
      startClock()
      void beginLevels()
    } catch {
      recognition.current = null
      fail(LOOP_FAIL)
    }
  }, [beginLevels, clearRestart, fail, lang, startClock])

  const start = useCallback(() => {
    if (!supported) {
      fail(UNSUPPORTED)
      return
    }
    if (wanted.current) return

    wanted.current = true
    instantEnds.current = 0
    setError(null)
    setInterim('')
    setState('listening')
    startRecognition()
  }, [fail, startRecognition, supported])

  const stop = useCallback((): Promise<string> => {
    // Wait for recognition's final words (max 1.4s) — sending the
    // interim tail truncated Suyash's question mid-sentence.
    wanted.current = false
    clearRestart(); stopClock(); stopLevels(); setError(null); setState('idle')
    const rec = recognition.current
    if (!rec) return Promise.resolve(appendWords(transcriptRef.current, interimRef.current))
    return new Promise<string>((resolve) => {
      let done=false
      const finish=(t:string)=>{ if(!done){done=true; resolve(t)} }
      stopResolve.current = finish
      window.setTimeout(()=>finish(appendWords(transcriptRef.current, interimRef.current)), 1400)
      try { rec.stop() } catch { finish(appendWords(transcriptRef.current, interimRef.current)) }
    })
  }, [clearRestart, stopClock, stopLevels])

  const discard = useCallback(() => {
    wanted.current = false
    clearRestart()
    stopClock()
    stopLevels()
    recognition.current?.abort()
    recognition.current = null
    transcriptRef.current = ''
    secondsRef.current = 0
    setTranscript('')
    setInterim('')
    setSeconds(0)
    setError(null)
    setState('idle')
  }, [clearRestart, stopClock, stopLevels])

  const reset = useCallback(() => {
    transcriptRef.current = ''
    secondsRef.current = 0
    setTranscript('')
    setInterim('')
    setSeconds(0)
    setError(null)
  }, [])

  useEffect(() => {
    return () => {
      mounted.current = false
      wanted.current = false
      clearRestart()
      stopClock()
      stopLevels()
      recognition.current?.abort()
      recognition.current = null
    }
  }, [clearRestart, stopClock, stopLevels])

  return {
    supported,
    state,
    transcript,
    interim,
    seconds,
    levels,
    error,
    start,
    stop,
    discard,
    reset,
  }
}
