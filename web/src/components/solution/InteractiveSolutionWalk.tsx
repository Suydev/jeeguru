import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { Check, RotateCcw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SolutionCheckIn, SolutionMcqStep, type BoardGateWrite } from './SolutionMcqStep'
import { SolutionStep, WritingPen } from './SolutionStep'
import { StuckBranchView } from './StuckBranchView'
import { useSolutionProgress } from './useSolutionProgress'
import type { BoardLine, InteractiveSolutionWalkProps, SolutionStep as StepData } from './types'

const WORLD_WIDTH = 1080
const PHONE_WORLD_WIDTH = 760
const PHONE_BREAKPOINT = 640
const LINE_GAP = 30

function useReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches)
    update(); media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return reduced
}

interface FlatLine { step: StepData; stepIndex: number; line: BoardLine; lineIndex: number; y: number }
interface StepLayout { diagramY?: number; gateY?: number }

function lineHeight(line: BoardLine, phone: boolean) {
  if (phone) return line.tex ? 214 : 150
  return line.tex ? 154 : 104
}

function layout(steps: StepData[], phone: boolean) {
  const lines: FlatLine[] = []
  const stepsLayout: StepLayout[] = []
  let y = 82
  steps.forEach((step, stepIndex) => {
    step.lines.forEach((line, lineIndex) => {
      lines.push({ step, stepIndex, line, lineIndex, y })
      y += lineHeight(line, phone) + LINE_GAP
    })
    const item: StepLayout = {}
    if (step.diagram) { item.diagramY = y; y += 286 }
    if (step.gate) { item.gateY = y; y += phone ? 150 : 132 }
    stepsLayout.push(item)
    y += 34
  })
  return { lines, stepsLayout, height: Math.max(720, y + 100) }
}

function duration(line: FlatLine, reduced: boolean) {
  if (reduced) return 0
  const text = line.line.narration ?? line.line.text ?? line.line.tex ?? ''
  const weight = text.length + line.lineIndex * 26
  return Math.min(6000, Math.max(300, 200 + weight * 1.9))
}

function stepLineEnd(lines: FlatLine[], stepIndex: number) {
  let last = -1
  lines.forEach((item, i) => { if (item.stepIndex === stepIndex) last = i })
  return last
}

function stepLineStart(lines: FlatLine[], stepIndex: number) {
  return Math.max(0, lines.findIndex((item) => item.stepIndex === stepIndex))
}

function currentStepIndex(lines: FlatLine[], cursor: number) {
  return lines[Math.min(cursor, lines.length - 1)]?.stepIndex ?? 0
}

function GateMark({ y, write, blank }: { y: number; write?: BoardGateWrite; blank: boolean }) {
  return <div className="walk-gate-mark absolute left-[92px] w-[860px]" style={{ top: y }} data-board-gate
    data-board-gate-tone={write?.tone}>
    <p className="walk-board-label text-[color:var(--wb-accent)]">Your turn</p>
    {write ? <div className={write.tone === 'bad' ? 'text-[color:var(--wb-bad)]' : 'text-[color:var(--wb-good)]'}>
      <span key={`${write.tone}:${write.value}`} className="walk-gate-write">
        <span className="walk-gate-ink"><span aria-hidden="true">{write.tone === 'bad' ? '×' : '✓'}</span> {write.value}</span><WritingPen /></span>
    </div> : blank ? <div className="walk-gate-blank"><span>?</span></div> : null}
  </div>
}

export function InteractiveSolutionWalk({ walk, onOpenNotes, onBackToAnswer, onRetryGeneration, renderStuckBranch, className }: InteractiveSolutionWalkProps) {
  const [view, setView] = useState({ width: 800, height: 560 })
  const phone = view.width <= PHONE_BREAKPOINT
  const worldWidth = phone ? PHONE_WORLD_WIDTH : WORLD_WIDTH
  const board = useMemo(() => layout(walk.steps, phone), [walk.steps, phone])
  const { lines, stepsLayout } = board
  const reduced = useReducedMotion()
  const progress = useSolutionProgress(walk.walkId, Math.max(0, lines.length - 1))
  const [paused, setPaused] = useState(false)
  const [detour, setDetour] = useState<StepData['stuck'] | null>(null)
  const [exitPrompt, setExitPrompt] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [reveal, setReveal] = useState(reduced ? 1 : 0)
  const [gateWrites, setGateWrites] = useState<Record<string, BoardGateWrite>>({})
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const revealRef = useRef(reveal)
  const jumpRef = useRef<number | null>(null)

  const stepIndex = currentStepIndex(lines, progress.cursor)
  const current = lines[Math.min(progress.cursor, lines.length - 1)]
  const currentStep = walk.steps[stepIndex]
  const stepEnd = stepLineEnd(lines, stepIndex)
  const gate = currentStep?.gate
  const gateResolved = gate ? progress.resolvedGates.includes(gate.id) : true
  const lineComplete = reveal >= 1
  const gateVisible = Boolean(gate && progress.cursor === stepEnd && lineComplete && !gateResolved)

  useLayoutEffect(() => {
    const instant = reduced || jumpRef.current === progress.cursor
    jumpRef.current = null
    revealRef.current = instant ? 1 : 0
    setReveal(instant ? 1 : 0)
  }, [progress.cursor, reduced])

  useEffect(() => {
    const node = viewportRef.current
    if (!node) return
    const measure = () => setView({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!current || reduced || paused || gateVisible || detour || progress.completed || revealRef.current >= 1) return
    const ms = duration(current, reduced)
    let frame = 0
    let previous = performance.now()
    const tick = (now: number) => {
      const q = Math.min(1, revealRef.current + (now - previous) / ms)
      previous = now; revealRef.current = q; setReveal(q)
      if (q < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [current, detour, gateVisible, paused, progress.completed, reduced])

  useEffect(() => {
    if (!current || reveal < 1 || paused || detour || progress.completed) return
    const withinStep = progress.cursor < stepEnd
    const resolvedStepGate = Boolean(gate && progress.cursor === stepEnd && gateResolved)
    if (!withinStep && !resolvedStepGate) return
    const id = window.setTimeout(() => {
      if (progress.cursor < lines.length - 1) progress.setCursor((n) => n + 1)
      else progress.setCompleted(true)
    }, reduced ? 0 : 140)
    return () => window.clearTimeout(id)
  // Depend on persistence primitives rather than the hook result object, whose
  // identity changes every render and would repeatedly cancel this timer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, detour, gate, gateResolved, lines.length, paused, reduced, reveal, stepEnd, progress.cursor, progress.completed, progress.setCursor, progress.setCompleted])

  const gateY = stepsLayout[stepIndex]?.gateY
  const activeY = gateVisible && gateY !== undefined ? gateY : current?.y ?? 82
  const scale = Math.min(1.08, Math.max(0.2, (view.width - 12) / worldWidth))
  const maxTop = Math.min(0, view.height - board.height * scale)
  const desiredTop = view.height * 0.42 - activeY * scale
  const cameraY = Math.max(maxTop, Math.min(0, desiredTop))
  const cameraX = Math.max(0, (view.width - worldWidth * scale) / 2)

  const startOver = () => {
    jumpRef.current = null; revealRef.current = reduced ? 1 : 0
    setGateWrites({}); progress.reset(); setPaused(false); setDetour(null); setExitPrompt(false)
  }
  const jump = (index: number) => {
    const target = stepLineStart(lines, index)
    jumpRef.current = target; revealRef.current = 1; setReveal(1); progress.setCursor(target)
  }
  const nextStep = () => {
    if (stepIndex < walk.steps.length - 1) jump(stepIndex + 1)
    else progress.setCompleted(true)
  }
  const closeDetour = () => setDetour(null)
  const visible = progress.completed ? lines : lines.slice(0, progress.cursor + 1)

  return <section className={cn('fixed inset-0 z-40 bg-background text-foreground sm:p-4', className)} data-walk-player>
    <div className="walk-window mx-auto flex h-full max-w-6xl flex-col overflow-hidden border-border bg-background sm:rounded-xl sm:border">
      <header className="walk-header flex items-center justify-between gap-2 border-b border-border bg-panel px-3 py-2">
        <div className="min-w-0"><p className="truncate text-meta uppercase tracking-[0.12em] text-ink-3">Interactive solution</p>
          <p className="truncate text-ui">{walk.opening.attemptEcho ?? walk.opening.intro ?? 'Walk me through it'}</p></div>
        <div className="flex shrink-0 items-center gap-1">
          <div className="rounded-full border border-border bg-background p-0.5" role="group" aria-label="Language">
            {(['hi', 'en'] as const).map((lang) => <button key={lang} type="button" onClick={() => progress.setLanguage(lang)}
              className={cn('rounded-full px-2 py-1 text-meta', progress.language === lang && 'bg-highlight text-[color:var(--on-highlight)]')}>{lang === 'hi' ? 'Hinglish' : 'English'}</button>)}
          </div>
          <Button variant="ghost" size="sm" aria-label="Start over" onClick={startOver}><RotateCcw className="size-4" /><span className="hidden sm:inline">Start over</span></Button>
          <Button variant="ghost" size="sm" aria-label="Close walk" onClick={() => progress.completed ? onBackToAnswer?.() : setExitPrompt(true)}><X className="size-4" /></Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-2 lg:grid-cols-[minmax(0,1fr)_300px] lg:p-3">
        <div className="walk-stage relative min-h-0 overflow-hidden rounded-xl">
        <main ref={viewportRef} className="walk-viewport absolute inset-0 overflow-hidden" data-walk-board data-cursor={progress.cursor}>
          <div className="walk-world absolute left-0 top-0" style={{ width: worldWidth, height: board.height,
            transform: `translate3d(${cameraX}px, ${cameraY}px, 0) scale(${scale})`,
            transitionDuration: reduced ? '0ms' : '700ms' }} data-board-camera data-board-phone={phone || undefined}
            data-board-scale={scale.toFixed(3)}>
            <div className="walk-spotlight absolute" style={{ top: activeY - 35, left: 45 }} data-walk-spotlight />
            {visible.map((item, index) => <SolutionStep key={item.line.id} line={item.line} language={progress.language}
              active={index === progress.cursor && !gateVisible} reveal={index < progress.cursor || progress.completed ? 1 : reveal}
              instant={reduced || progress.completed} y={item.y} />)}
            {walk.steps.map((step, index) => step.diagram && stepsLayout[index].diagramY !== undefined && index <= stepIndex ?
              <figure key={step.id} className="walk-diagram absolute left-[150px] w-[780px]" style={{ top: stepsLayout[index].diagramY }} data-walk-diagram>
                <img src={step.diagram.src} alt={step.diagram.caption ?? `Diagram for step ${index + 1}`} />
                {step.diagram.caption && <figcaption>{step.diagram.caption}</figcaption>}
              </figure> : null)}
            {walk.steps.map((step, index) => step.gate && stepsLayout[index].gateY !== undefined && (index < stepIndex || index === stepIndex && lineComplete) ?
              <GateMark key={step.gate.id} y={stepsLayout[index].gateY as number} write={gateWrites[step.gate.id]}
                blank={index === stepIndex && gateVisible} /> : null)}
            {walk.incomplete && progress.completed && <div className="absolute left-[92px] w-[860px] text-[color:var(--wb-muted)]" style={{ top: board.height - 90 }}>
              {walk.incomplete.message} {onRetryGeneration && <button onClick={onRetryGeneration}>Retry</button>}
            </div>}
          </div>
        </main>

          <AnimatePresence>{detour && (renderStuckBranch ? renderStuckBranch({ branch: detour, language: progress.language, onClose: closeDetour }) :
            <StuckBranchView branch={detour} language={progress.language} onClose={closeDetour} />)}</AnimatePresence>
          {gateVisible && gate?.type === 'your-turn' && <SolutionMcqStep gate={gate} language={progress.language}
            onBoardWrite={(write) => setGateWrites((old) => {
              if (write) return { ...old, [gate.id]: write }
              const next = { ...old }; delete next[gate.id]; return next
            })}
            onResolved={() => progress.resolveGate(gate.id)} />}
          {gateVisible && gate?.type === 'check-in' && <SolutionCheckIn gate={gate} language={progress.language} onResolved={() => progress.resolveGate(gate.id)} />}
        </div>

        <aside className="hidden min-h-0 overflow-auto lg:block lg:space-y-3">
          <section className="rounded-xl border border-border bg-panel p-4"><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Question</p><p className="mt-2 text-ui text-ink-2">{walk.question}</p></section>
          <section className="rounded-xl border border-border bg-panel p-4"><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Evidence linked</p>
            <div className="mt-2 flex flex-wrap gap-2">{walk.evidence.map((chip) => <span key={`${chip.file}-${chip.page}`} className="text-meta text-[color:var(--citation)]">{chip.file} · p.{chip.page}</span>)}</div></section>
          <section className="rounded-xl border border-border bg-panel p-4"><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Stuck on a step?</p>
            {currentStep?.stuck ? <Button size="sm" variant="outline" className="mt-3 w-full justify-start" onClick={() => setDetour(currentStep.stuck ?? null)}>{currentStep.stuck.title}</Button>
              : <p className="mt-2 text-ui text-ink-3">No detour for this line.</p>}</section>
        </aside>
      </div>

      <footer className="walk-transport border-t border-border bg-panel px-3 py-2">
        <div className="flex items-center gap-3"><Button size="sm" variant="outline" onClick={() => setPaused((v) => !v)}>{paused ? 'Resume' : 'Pause'}</Button>
          <p className="shrink-0 text-ui">Step {Math.min(stepIndex + 1, walk.steps.length)} of {walk.steps.length}</p>
          <div className="flex min-w-0 flex-1 gap-1" aria-label="Lesson steps">{walk.steps.map((step, index) =>
            <button key={step.id} type="button" aria-label={`Step ${index + 1}`} onClick={() => jump(index)}
              className={cn('h-2 flex-1 rounded-full bg-[color:var(--bg-3)]', index <= stepIndex && 'bg-highlight')} />)}</div>
          {!progress.completed && lineComplete && !gateVisible && progress.cursor === stepEnd && !gate &&
            <Button size="sm" onClick={nextStep}>Next step</Button>}
        </div>
      </footer>
    </div>

    {progress.completed && <section className="walk-ending fixed bottom-16 left-1/2 z-40 w-[min(92vw,34rem)] -translate-x-1/2 rounded-xl border border-border bg-panel p-4 shadow-overlay" data-confidence-ending>
      <p className="text-ui"><Check className="mr-2 inline size-4 text-[color:var(--success-text)]" />Solution complete</p>
      <p className="mt-2 font-serif text-body">{walk.ending.confidencePrompt}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {['Got it', 'Mostly', 'Still unsure'].map((value) => <Button key={value} size="sm"
          variant={progress.confidence === value ? 'default' : 'outline'} onClick={() => progress.setConfidence(value)}>{value}</Button>)}
        <Button size="sm" variant="outline" onClick={() => setNotesOpen(true)}>Open notes</Button>
      </div>
      {walk.ending.nextQuestion && <p className="mt-3 text-ui text-ink-2">Next: {walk.ending.nextQuestion}</p>}
    </section>}
    {notesOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-4" role="dialog" aria-modal="true" data-notes-dialog>
      <section className="max-h-[85vh] w-full max-w-lg overflow-auto rounded-xl border border-border bg-panel p-5">
        <div className="flex items-start justify-between gap-3"><div><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Your notes from this lesson</p><h2 className="mt-1 font-serif text-title">At a glance</h2></div>
          <Button variant="ghost" size="sm" aria-label="Close notes" onClick={() => setNotesOpen(false)}><X className="size-4" /></Button></div>
        {walk.notes.answer && <p className="mt-4 text-body"><span className="text-ink-3">Answer:</span> {walk.notes.answer}</p>}
        {walk.notes.method && <p className="mt-3 text-ui text-ink-2"><span className="text-ink-3">Method:</span> {walk.notes.method}</p>}
        {walk.notes.keyFormula && <p className="mt-3 font-serif text-body text-[color:var(--highlight)]">{walk.notes.keyFormula}</p>}
        {walk.notes.keyPoints.length > 0 && <ul className="mt-4 space-y-2 text-ui text-ink-2">{walk.notes.keyPoints.map((point) => <li key={point}>• {point}</li>)}</ul>}
        <div className="mt-5 flex justify-end"><Button size="sm" variant="outline" onClick={() => onOpenNotes(walk.notes.evidence)}>Open source pages</Button></div>
      </section>
    </div>}
    {exitPrompt && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4" role="dialog" aria-modal="true" data-exit-rating>
      <section className="w-full max-w-sm rounded-xl border border-border bg-panel p-5"><h2 className="font-serif text-title">Before you go, how was this lesson?</h2>
        <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => { setExitPrompt(false); onBackToAnswer?.() }}>Skip</Button><Button onClick={() => setExitPrompt(false)}>Submit</Button></div></section>
    </div>}
  </section>
}
