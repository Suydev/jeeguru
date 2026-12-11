// QIS live teacher wiring (2026-12-11): slices 2-6 modules into the
// player + server stream, behind a flag. Visual layer matched to the
// Quizrr QIS reference Suyash supplied: near-black board, huge white
// handwriting, gold detour box, slate question rail (sheet on phone),
// lavender Pause/Speak, thin chrome. Flag off = today's walk untouched.
import { useCallback, useEffect, useRef, useState } from 'react'

import type { InteractiveSolutionWalkData } from '@/components/solution/types'
import { loadProviderConfig } from '@/lib/api'
import { useSpeechInput } from '@/lib/speechInput'
import { speakText } from '@/lib/tts'
import { LiveSession, readingRitual, type BoardEntry, type LiveAction } from './live/live'
import { validateDraw, renderSvg, type Primitive as DrawPrim } from './live/draw'
import { checkFigure } from './live/figureCheck'
import { validateAttach } from './live/photo'
import { SESSION_LIMITS } from './live/session'

export function qisLiveEnabled(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('qis-live') === '1') return true
    return localStorage.getItem('jeeguru:qis-live') === 'on'
  } catch { return false }
}

const INK = '#f5f7fa'
const GOLD = '#f2b544'
const LAV = '#b9c6ff'
const BOARD = '#05070c'
const SLATE = '#141a24'
const HAND = "'Caveat','Playpen Sans',cursive"

function texPlain(tex: string): string {
  return tex
    .replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1/$2')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/[_^]\{([^{}]+)\}/g, '$1')
    .replace(/\\(alpha|beta|gamma|theta|pi|lambda|mu|omega|Delta|infty|approx|times|cdot|rightarrow|to)\b/g,
      (m) => ({ '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\theta': 'θ', '\\pi': 'π', '\\lambda': 'λ', '\\mu': 'μ', '\\omega': 'ω', '\\Delta': 'Δ', '\\infty': '∞', '\\approx': '≈', '\\times': '×', '\\cdot': '·', '\\rightarrow': '→', '\\to': '→' }[m] ?? m))
    .replace(/[\\{}$]/g, '')
}

function toDrawPrims(action: Extract<LiveAction, { tool: 'draw' }>): DrawPrim[] {
  const out: DrawPrim[] = []
  for (const p of action.primitives) {
    if (p.k === 'axes') out.push({ k: 'axes', origin: [0.12, 0.12], xEnd: 0.92, yEnd: 0.92, xLabel: p.xLabel, yLabel: p.yLabel, xTicks: p.xTicks, yTicks: p.yTicks } as DrawPrim)
    else if (p.k === 'line' && p.from && p.to) out.push({ k: 'line', from: p.from, to: p.to, dashed: p.dashed } as DrawPrim)
    else if (p.k === 'curve' && p.points?.length) out.push({ k: 'curve', points: p.points } as DrawPrim)
    else if (p.k === 'label' && p.at) out.push({ k: 'label', at: p.at, text: p.text ?? p.label ?? '', anchor: p.anchor ?? 'c' } as DrawPrim)
    else if (p.k === 'shape' && p.from && p.to) out.push({ k: 'rect', at: p.from, w: Math.abs(p.to[0] - p.from[0]), h: Math.abs(p.to[1] - p.from[1]) } as DrawPrim)
  }
  return out
}

async function fetchRound(body: Record<string, unknown>, signal: AbortSignal): Promise<LiveAction[]> {
  const res = await fetch('/api/qis-live/round', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, provider: loadProviderConfig() ?? undefined }), signal,
  })
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null) as { error?: string } | null
    throw new Error(data?.error ?? 'The live teacher is not switched on yet.')
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let actions: LiveAction[] | null = null
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const parts = buf.split('\n\n'); buf = parts.pop() ?? ''
    for (const part of parts) {
      const ev = /event: (\w+)/.exec(part)?.[1]
      const dataLine = part.split('\n').find((l) => l.startsWith('data:'))
      if (!dataLine) continue
      const data = JSON.parse(dataLine.slice(5)) as { actions?: LiveAction[]; message?: string }
      if (ev === 'round') actions = data.actions ?? []
      if (ev === 'error') throw new Error(data.message ?? 'The live teacher could not write this round.')
    }
  }
  if (!actions) throw new Error('The live teacher could not write this round. Your board is still there — try again.')
  return actions
}

export function LiveTeacherPanel({ walk, onClose }: {
  walk: InteractiveSolutionWalkData
  onClose: () => void
}) {
  const sessionRef = useRef<LiveSession | null>(null)
  if (!sessionRef.current) {
    sessionRef.current = new LiveSession({
      knownAnswer: walk.notes.answer ? { answerTex: walk.notes.answer } : undefined,
    })
  }
  const session = sessionRef.current
  const [board, setBoard] = useState<BoardEntry[]>([])
  const [stage, setStage] = useState('Read')
  const [status, setStatus] = useState('Reading the question…')
  const [gate, setGate] = useState<Extract<LiveAction, { tool: 'ask_gate' }> | null>(null)
  const [paused, setPaused] = useState(false)
  const [questionOpen, setQuestionOpen] = useState(false)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [doubtText, setDoubtText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const roundRef = useRef(0)
  const doubtsRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const busyRef = useRef(false)
  const speech = useSpeechInput()
  const boardEndRef = useRef<HTMLDivElement>(null)

  const sync = useCallback(() => {
    const snap = session.snapshot()
    setBoard([...snap.board]); setStage(snap.stage); setGate(snap.ask)
    requestAnimationFrame(() => boardEndRef.current?.scrollIntoView({ behavior: 'smooth' }))
  }, [session])

  // Neerja sync (2026-12-11): latency is allowed, drift is not. The
  // board line and caption reveal when the voice actually starts
  // (speakText onUnit = the clip's `playing` event), and the next
  // board action waits for the voice to finish — no timer races the
  // teacher, so pen, caption and voice cannot overlap or drift.
  // Only a voice failure falls back to a reading-time pause.
  const say = useCallback(async (text: string, signal: AbortSignal, onVoiceStart?: () => void) => {
    let revealed = false
    const reveal = () => {
      if (revealed) return
      revealed = true
      onVoiceStart?.()
      setStatus(text)
    }
    try {
      await speakText(text, signal, { onUnit: reveal })
      reveal()
    } catch {
      reveal()
      await new Promise((r) => setTimeout(r, Math.min(4200, 900 + text.length * 42)))
    }
  }, [])

  const playRound = useCallback(async (actions: LiveAction[], signal: AbortSignal) => {
    const result = session.applyRound(actions.map((a) => a.tool === 'draw' ? { ...a, check: false } : a))
    if (!result.accepted.length) throw new Error('The live teacher could not write this round. Your board is still there — try again.')
    for (let i = 0; i < result.accepted.length; i++) {
      if (signal.aborted) return
      const entry = session.playNext()
      if (!entry) break
      const a = entry.action
      const hasSay = 'say' in a && Boolean(a.say)
      if (!hasSay) sync()
      if (a.tool === 'draw') {
        const prims = toDrawPrims(a)
        const verdict = await checkFigure({ diagramId: entry.id, primitives: prims, intent: a.say })
        if (verdict.status === 'fix') setStatus('Teacher is fixing the figure…')
      }
      if ('say' in a && a.say) await say(a.say, signal, sync)
      if (a.tool === 'ask_gate') { setStatus(a.prompt); return }
      if (a.tool === 'finish') { setStatus('Done. ' + a.keyPoint); return }
    }
  }, [session, say, sync])

  const nextRound = useCallback(async (event: string, extra: Record<string, unknown> = {}) => {
    if (busyRef.current) return
    if (roundRef.current >= SESSION_LIMITS.maxRounds) {
      setError('This lesson has reached its round limit. Your board is saved.'); return
    }
    busyRef.current = true
    const ctrl = new AbortController(); abortRef.current = ctrl
    roundRef.current += 1
    try {
      setError(null); setStatus('Teacher is writing the next bit…')
      const actions = await fetchRound({
        question: walk.question,
        answer: walk.notes.answer ?? '',
        boardDigest: session.boardDigest(),
        event, round: roundRef.current,
        knownAnswer: walk.notes.answer ? { answerTex: walk.notes.answer } : undefined,
        ...extra,
      }, ctrl.signal)
      session.planReady('live')
      await playRound(actions, ctrl.signal)
      try {
        localStorage.setItem(`jeeguru:qis-live:${walk.walkId}`,
          JSON.stringify({ round: roundRef.current, digest: session.boardDigest() }))
      } catch { /* private mode */ }
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'The live teacher stopped. Your board is still there.')
    } finally { busyRef.current = false }
    // Live teacher keeps teaching: a round that ends without a gate
    // or finish flows straight into the next round.
    if (!session.ask && !session.finished && !abortRef.current?.signal.aborted) {
      void nextRound('continue')
    }
  }, [playRound, session, walk])

  useEffect(() => {
    session.start()
    const ritual = walk.reading?.lines.length
      ? { givenLines: walk.reading.lines.filter((l) => l.role !== 'find').map((l) => ({ text: l.text ?? '', say: l.narration ?? l.text ?? '' })),
          findLine: (() => { const f = walk.reading.lines.find((l) => l.role === 'find'); return f ? { text: f.text ?? '', say: f.narration ?? f.text ?? '' } : null })() }
      : readingRitual(walk.question)
    const ctrl = new AbortController(); abortRef.current = ctrl
    void (async () => {
      for (const line of ritual.givenLines) {
        if (ctrl.signal.aborted) return
        session.applyRound([{ tool: 'write_line', role: 'given', say: line.say, text: line.text }])
        session.playNext(); sync()
        await say(line.say, ctrl.signal)
      }
      if (ritual.findLine && !ctrl.signal.aborted) {
        session.applyRound([{ tool: 'write_line', role: 'find', say: ritual.findLine.say, text: ritual.findLine.text }])
        session.playNext(); sync()
        await say(ritual.findLine.say, ctrl.signal)
      }
      session.readingDone(); sync()
      if (!ctrl.signal.aborted) void nextRound('start')
    })()
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const answerGate = (index: number) => {
    if (!gate) return
    const correct = gate.correctIndex === undefined || index === gate.correctIndex
    session.answerGate(); setGate(null); sync()
    void nextRound(correct ? 'gate-correct' : 'gate-wrong', { gateAnswer: gate.options?.[index] ?? String(index) })
  }

  const sendDoubt = (text: string) => {
    const doubt = text.trim()
    if (!doubt) return
    if (doubtsRef.current >= SESSION_LIMITS.maxDoubts) {
      setError('Doubt limit for this lesson reached. Your board is saved.'); return
    }
    doubtsRef.current += 1
    abortRef.current?.abort()
    session.interrupt(); session.doubtHeard(); sync()
    setDoubtText(''); speech.reset()
    void nextRound('doubt', { doubt })
  }

  const onPhoto = async (file: File | undefined) => {
    if (!file) return
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer())
    const plan = validateAttach({ name: file.name, mime: file.type, bytes: file.size, head, width: 0, height: 0 } as never)
    if (!plan.ok) { setError(plan.error.studentWords); return }
    setPhotoUrl(URL.createObjectURL(file))
    void nextRound('photo', { photoText: `Student pinned a photo (${file.name}). Explain what to look at on it, then continue.` })
  }

  const togglePause = () => {
    if (paused) { session.resume(); setPaused(false); void nextRound('resume') }
    else { session.pause(); abortRef.current?.abort(); busyRef.current = false; setPaused(true); setStatus('Paused') }
    sync()
  }

  const options = ['A', 'B', 'C', 'D']
  const questionCard = (
    <div style={{ background: SLATE, borderRadius: 16, padding: 16, color: '#dbe4f0' }}>
      <div style={{ fontSize: 11, letterSpacing: 2, color: '#8fa3bd', fontWeight: 700 }}>QUESTION</div>
      <p style={{ margin: '10px 0', lineHeight: 1.55, fontSize: 15 }}>{walk.question}</p>
      {walk.reading?.diagram?.src && <img src={walk.reading.diagram.src} alt="" style={{ maxWidth: '100%', filter: 'invert(1)', opacity: 0.9 }} />}
      <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
        {options.map((letter) => (
          <div key={letter} style={{
            display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px', borderRadius: 10,
            background: '#0d1219', border: session.optionMarks[letter as 'A'] === 'correct' ? `1px solid ${LAV}` : '1px solid #232d3d',
          }}>
            <span style={{ width: 24, height: 24, borderRadius: 12, background: '#232d3d', display: 'grid', placeItems: 'center', fontSize: 12 }}>{letter}</span>
            <span style={{ fontFamily: HAND, fontSize: 22 }}>{letter === 'C' && walk.notes.answer ? texPlain(walk.notes.answer) : ''}</span>
            {session.optionMarks[letter as 'A'] === 'correct' && <span style={{ marginLeft: 'auto', background: LAV, color: '#141a2e', borderRadius: 999, padding: '2px 10px', fontSize: 12, fontWeight: 700 }}>Marked</span>}
          </div>
        ))}
      </div>
      <div style={{ marginTop: 16, background: '#0d1219', borderRadius: 12, padding: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>Stuck on a step?</div>
        <div style={{ color: '#8fa3bd', fontSize: 13, margin: '4px 0 10px' }}>A simpler explanation, then back to the same line</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input value={doubtText} onChange={(e) => setDoubtText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') sendDoubt(doubtText) }}
            placeholder="Ask your doubt…" aria-label="Ask your doubt"
            style={{ flex: 1, minHeight: 44, borderRadius: 10, border: '1px solid #2a3648', background: SLATE, color: INK, padding: '0 12px' }} />
          <button type="button" onClick={() => sendDoubt(doubtText)} style={{ minHeight: 44, padding: '0 16px', borderRadius: 10, border: 0, background: LAV, fontWeight: 700 }}>Ask</button>
        </div>
      </div>
    </div>
  )

  return (
    <section data-qis-live style={{ background: '#0a0e16', borderRadius: 20, overflow: 'hidden', color: INK, display: 'flex', flexDirection: 'column', height: '100dvh' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', fontSize: 14 }}>
        <strong style={{whiteSpace:'nowrap'}}>JEE Guru</strong><span className="qis-live-sub" style={{ color: '#8fa3bd', whiteSpace:'nowrap' }}>Interactive Solution</span>
        <span className="qis-live-stages" style={{ margin: '0 auto', display: 'flex', gap: 14, color: '#8fa3bd', fontSize: 13 }}>
          {['Read', 'Plan', 'Solve', 'Check', 'Done'].map((s) => (
            <span key={s} style={{ color: s === stage ? INK : undefined, fontWeight: s === stage ? 700 : 400 }}>{s}</span>
          ))}
        </span>
        <button type="button" onClick={onClose} aria-label="Close live teacher"
          style={{ width: 44, height: 44, borderRadius: 22, border: 0, background: '#1a2231', color: INK, fontSize: 18 }}>×</button>
      </header>

      <div style={{ flex: 1, display: 'flex', gap: 12, padding: '0 12px', minHeight: 0 }}>
        <div style={{ flex: 1, background: BOARD, borderRadius: 18, overflowY: 'auto', padding: '24px 26px' }} data-qis-board>
          {board.map((entry) => {
            const a = entry.action
            if (a.tool === 'write_line') return (
              <p key={entry.id} style={{
                fontFamily: HAND, fontSize: 'clamp(30px,4.2vw,44px)', lineHeight: 1.35, margin: '0 0 18px',
                color: entry.inDetour ? '#ffe9bd' : a.role === 'find' ? GOLD : INK,
              }}>{texPlain(a.tex ?? a.text ?? '')}</p>
            )
            if (a.tool === 'open_detour') return (
              <div key={entry.id} style={{ border: `1.5px solid ${GOLD}`, borderRadius: 16, padding: '14px 20px', margin: '22px 0 8px', background: 'rgba(242,181,68,0.07)' }}>
                <div style={{ color: GOLD, fontWeight: 800, letterSpacing: 1.5, fontSize: 14 }}>STUCK HERE? A SIMPLER WAY</div>
                <div style={{ fontFamily: HAND, fontSize: 38, color: GOLD }}>{a.title}</div>
              </div>
            )
            if (a.tool === 'draw') {
              const prims = toDrawPrims(a)
              const valid = validateDraw(prims as never)
              return valid.ok ? (
                <div key={entry.id} style={{ margin: '10px 0 22px', maxWidth: 560 }}
                  dangerouslySetInnerHTML={{ __html: renderSvg(prims, { width: 560, height: a.height === 'S' ? 240 : a.height === 'M' ? 340 : 440, fontFamily: HAND, fontSize: 24 }) }} />
              ) : null
            }
            if (a.tool === 'pin_image' && photoUrl) return (
              <figure key={entry.id} style={{ margin: '12px 0' }}>
                <img src={photoUrl} alt={a.caption ?? 'Your photo'} style={{ maxWidth: 420, width: '100%', borderRadius: 12, border: `1.5px solid ${GOLD}` }} />
                {a.caption && <figcaption style={{ fontFamily: HAND, fontSize: 28, color: GOLD }}>{a.caption}</figcaption>}
              </figure>
            )
            if (a.tool === 'finish') return (
              <p key={entry.id} style={{ fontFamily: HAND, fontSize: 48, margin: '18px 0' }}>
                Answer: {texPlain(a.answerTex)}{a.option ? `  (${a.option})` : ''}
              </p>
            )
            if (a.tool === 'fix') return (
              <p key={entry.id} style={{ fontFamily: HAND, fontSize: 34, textDecoration: 'line-through', opacity: 0.75 }}>
                {texPlain(a.write?.tex ?? a.write?.text ?? 'fix')}
              </p>
            )
            return null
          })}
          {photoUrl && !board.some((b) => b.action.tool === 'pin_image') && (
            <img src={photoUrl} alt="Your photo" style={{ maxWidth: 420, width: '100%', borderRadius: 12, border: `1.5px solid ${GOLD}` }} />
          )}
          {gate && (
            <div style={{ border: `1.5px solid ${GOLD}`, borderRadius: 16, padding: 20, marginTop: 20, background: 'rgba(242,181,68,0.06)' }}>
              <div style={{ color: GOLD, fontWeight: 800, letterSpacing: 1.5, fontSize: 13 }}>YOUR TURN</div>
              <p style={{ fontFamily: HAND, fontSize: 38, margin: '8px 0 16px' }}>{gate.prompt}</p>
              <div style={{ display: 'grid', gap: 10 }}>
                {(gate.options ?? ['I understand', 'I need a hint']).map((opt, i) => (
                  <button key={opt} type="button" onClick={() => answerGate(i)}
                    style={{ minHeight: 52, textAlign: 'left', borderRadius: 12, border: '1px solid #2a3648', background: SLATE, color: INK, fontFamily: HAND, fontSize: 30, padding: '6px 16px' }}>
                    {String.fromCharCode(65 + i)}&nbsp;&nbsp;{texPlain(opt)}
                  </button>
                ))}
              </div>
              {gate.hint && <p style={{ color: '#8fa3bd' }}>Hint: {gate.hint}</p>}
            </div>
          )}
          <div ref={boardEndRef} />
        </div>
        <aside className="qis-live-rail" style={{ width: 360, overflowY: 'auto' }}>{questionCard}</aside>
      </div>

      {questionOpen && <div style={{ padding: '8px 12px 0' }}>{questionCard}</div>}
      {error && <p role="alert" style={{ margin: '8px 16px 0', color: '#ffb4b4' }}>{error}
        <button type="button" onClick={() => void nextRound('retry')} style={{ marginLeft: 10, color: LAV, background: 'none', border: 0, textDecoration: 'underline', minHeight: 44 }}>Try again</button></p>}
      <p role="status" style={{ margin: '8px 16px 0', color: '#8fa3bd', fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {speech.state === 'listening' ? (speech.interim || speech.transcript || 'Listening…') : status}
      </p>

      <footer style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px 14px' }}>
        <label style={{ minWidth: 44, minHeight: 44, display: 'grid', placeItems: 'center', borderRadius: 22, background: '#1a2231', cursor: 'pointer' }} aria-label="Attach photo">
          📷<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void onPhoto(e.target.files?.[0])} />
        </label>
        <button type="button" aria-label="Speak your doubt"
          onClick={() => {
            if (speech.state === 'listening') { speech.stop(); sendDoubt(speech.transcript) }
            else { abortRef.current?.abort(); session.interrupt(); sync(); speech.start() }
          }}
          style={{ flex: 1, minWidth: 118, minHeight: 52, borderRadius: 999, border: 0, background: LAV, color: '#141a2e', fontWeight: 800, fontSize: 17 }}>
          {speech.state === 'listening' ? '■ Send doubt' : '🎙 Speak'}
        </button>
        <button type="button" onClick={() => setQuestionOpen((v) => !v)}
          style={{ minHeight: 44, padding: '0 16px', borderRadius: 999, border: 0, background: '#1a2231', color: INK }}>Question</button>
        <button type="button" onClick={togglePause}
          style={{ minHeight: 52, padding: '0 26px', borderRadius: 999, border: 0, background: LAV, color: '#141a2e', fontWeight: 800 }}>
          {paused ? '▶ Resume' : '❚❚ Pause'}
        </button>
      </footer>
      <style>{`@media (max-width: 900px){.qis-live-rail{display:none}.qis-live-sub{display:none}} @media (max-width:520px){.qis-live-stages{display:none}}`}</style>
    </section>
  )
}
