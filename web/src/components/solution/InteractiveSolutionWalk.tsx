import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { BookOpen, Check, RotateCcw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { QuestionText } from '@/components/question/QuestionText'
import { cn } from '@/lib/utils'
import { SolutionCheckIn, SolutionMcqStep } from './SolutionMcqStep'
import { SolutionRichText } from './SolutionRichText'
import { SolutionStep } from './SolutionStep'
import { StuckBranchView } from './StuckBranchView'
import { useSolutionProgress } from './useSolutionProgress'
import type { BoardLine, InteractiveSolutionWalkProps, SolutionStep as StepData } from './types'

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

interface FlatLine { step: StepData; stepIndex: number; line: BoardLine; lineIndex: number }

function flatten(steps: StepData[]): FlatLine[] {
  return steps.flatMap((step, stepIndex) =>
    step.lines.map((line, lineIndex) => ({ step, stepIndex, line, lineIndex })))
}

function lineDuration(line: BoardLine, reduced: boolean) {
  if (reduced) return 0
  const text = line.narration ?? line.text ?? line.tex ?? ''
  return Math.min(6000, Math.max(2200, text.length * 70))
}

function stepLineEnd(lines: FlatLine[], stepIndex: number) {
  let last = -1
  lines.forEach((item, i) => { if (item.stepIndex === stepIndex) last = i })
  return last
}

function currentStepIndex(lines: FlatLine[], cursor: number) {
  return lines[Math.min(cursor, lines.length - 1)]?.stepIndex ?? 0
}

function EvidenceStrip({ walk, onOpenNotes }: Pick<InteractiveSolutionWalkProps, 'walk' | 'onOpenNotes'>) {
  return <div className="flex flex-wrap gap-2" aria-label="Evidence linked">
    {walk.evidence.map((chip) => <button key={`${chip.file}-${chip.page}`} type="button"
      className="rounded-full border border-border bg-panel px-2.5 py-1 text-[0.7rem] uppercase tracking-[0.08em] text-[color:var(--citation)]"
      onClick={() => onOpenNotes([chip])}>
      {chip.file} · p.{chip.page}
    </button>)}
    {walk.evidence.length > 0 && <span className="rounded-full bg-[color:var(--success-solid)]/15 px-2.5 py-1 text-[0.7rem] text-[color:var(--success-text)]">Evidence linked</span>}
  </div>
}

function NotesDialog({ walk, open, onClose, answerRevealed }: Pick<InteractiveSolutionWalkProps, 'walk'> & { open: boolean; onClose: () => void; answerRevealed: boolean }) {
  if (!open) return null
  return <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" data-notes-dialog>
    <section className="max-h-[85dvh] w-full max-w-xl overflow-auto rounded-xl border border-border bg-panel p-5 shadow-xl">
      <div className="flex items-start justify-between gap-4">
        <div><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Your notes from this lesson</p><h2 className="font-serif text-title">At a glance</h2></div>
        <Button variant="ghost" size="sm" onClick={onClose}><X className="size-4" /></Button>
      </div>
      {answerRevealed && walk.notes.answer && <div className="mt-4 rounded-lg border border-[color:var(--highlight)]/60 p-3"><p className="text-meta text-ink-3">Answer</p><SolutionRichText text={walk.notes.answer} /></div>}
      {walk.notes.method && <div className="mt-3"><p className="text-meta text-ink-3">Method</p><p className="text-ui text-ink-2">{walk.notes.method}</p></div>}
      {walk.notes.keyFormula && <div className="mt-3"><p className="text-meta text-ink-3">Key formula</p><SolutionRichText text={`$${walk.notes.keyFormula}$`} /></div>}
      <ul className="mt-4 space-y-2">{walk.notes.keyPoints.map((point) => <li key={point} className="rounded-lg bg-[color:var(--bg-2)] px-3 py-2 text-ui">{point}</li>)}</ul>
    </section>
  </div>
}

export function InteractiveSolutionWalk({
  walk,
  onOpenNotes,
  onBackToAnswer,
  onRetryGeneration,
  renderStuckBranch,
  className,
}: InteractiveSolutionWalkProps) {
  const lines = useMemo(() => flatten(walk.steps), [walk.steps])
  const reduced = useReducedMotion()
  const progress = useSolutionProgress(walk.walkId, lines.length)
  const [paused, setPaused] = useState(false)
  const [detour, setDetour] = useState<StepData['stuck'] | null>(null)
  const [notesOpen, setNotesOpen] = useState(false)
  const [exitPrompt, setExitPrompt] = useState(false)
  const boardRef = useRef<HTMLDivElement | null>(null)

  const stepIndex = currentStepIndex(lines, progress.cursor)
  const currentStep = walk.steps[stepIndex]
  const stepEnd = stepLineEnd(lines, stepIndex)
  const gate = currentStep?.gate
  const gateResolved = gate ? progress.resolvedGates.includes(gate.id) : true
  const gateVisible = gate && progress.cursor >= stepEnd && !gateResolved
  const allLinesShown = progress.cursor >= lines.length - 1 && gateResolved
  const done = allLinesShown && progress.completed

  useEffect(() => {
    if (!lines.length || paused || gateVisible || detour || progress.completed) return
    if (progress.cursor >= lines.length - 1) {
      progress.setCompleted(true); return
    }
    const delay = lineDuration(lines[progress.cursor].line, reduced)
    const id = window.setTimeout(() => progress.setCursor((n) => n + 1), delay)
    return () => window.clearTimeout(id)
    // Depend on the cursor/flag primitives and stable setters, not the whole
    // progress object (new identity each render) — otherwise a re-render during
    // motion playback clears the pending advance timer before it can fire.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detour, gateVisible, lines, paused, reduced, progress.cursor, progress.completed, progress.setCursor, progress.setCompleted])

  useEffect(() => {
    const active = lines[Math.min(progress.cursor, lines.length - 1)]
    if (!active) return
    document.getElementById(`walk-line-${active.line.id}`)?.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
  }, [lines, progress.cursor, reduced])

  const closeDetour = () => {
    const lineId = detour?.lineId
    setDetour(null)
    window.setTimeout(() => {
      if (lineId) document.getElementById(`walk-line-${lineId}`)?.scrollIntoView({ block: 'center', behavior: 'auto' })
    }, 20)
  }

  const startOver = () => { progress.reset(); setPaused(false); setDetour(null); setExitPrompt(false) }
  const watchAgain = () => startOver()
  const visibleLines = lines.slice(0, reduced ? progress.cursor + 1 || lines.length : progress.cursor + 1)

  return <section className={cn('fixed inset-0 z-40 bg-background text-foreground sm:p-4', className)} data-walk-player>
    <div className="mx-auto flex h-full max-w-6xl flex-col overflow-hidden rounded-none border-border bg-background sm:rounded-xl sm:border">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-panel px-3 py-2.5 sm:px-4">
        <div className="min-w-0">
          <p className="truncate text-meta uppercase tracking-[0.12em] text-ink-3">Interactive solution</p>
          <p className="truncate font-serif text-body">{walk.opening.attemptEcho ?? walk.opening.intro ?? 'Walk me through it'}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="rounded-full border border-border bg-background p-0.5" role="group" aria-label="Language">
            {(['hi', 'en'] as const).map((lang) => <button key={lang} type="button" onClick={() => progress.setLanguage(lang)}
              className={cn('rounded-full px-2.5 py-1 text-ui', progress.language === lang && 'bg-highlight text-[color:var(--on-highlight)]')}>
              {lang === 'hi' ? 'Hinglish' : 'English'}
            </button>)}
          </div>
          <Button variant="ghost" size="sm" onClick={startOver}><RotateCcw data-icon="inline-start" /> Start over</Button>
          <Button variant="ghost" size="sm" onClick={() => done ? onBackToAnswer?.() : setExitPrompt(true)}><X className="size-4" /></Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <main className="relative min-h-0 overflow-hidden rounded-xl border border-border bg-[color:var(--bg-1)]">
          <div ref={boardRef} className="h-full overflow-auto p-4 sm:p-6" data-walk-board data-cursor={progress.cursor}>
            {walk.opening.intro && <p className="mb-4 rounded-lg bg-[color:var(--bg-2)] px-3 py-2 text-ui text-ink-2">{progress.language === 'hi' ? walk.opening.introHi ?? walk.opening.intro : walk.opening.intro}</p>}
            <div className="space-y-3">
              {visibleLines.map((item) => <SolutionStep key={item.line.id} line={item.line}
                language={progress.language} active={item.line.id === lines[Math.min(progress.cursor, lines.length - 1)]?.line.id && !gateVisible}
                instant={reduced} />)}
            </div>
            {walk.incomplete && <div className="mt-4 rounded-lg border border-border-interactive bg-[color:var(--bg-2)] p-3 text-ui text-ink-2">
              {walk.incomplete.message}{onRetryGeneration && <Button size="sm" variant="outline" className="ml-2" onClick={onRetryGeneration}>Retry</Button>}
            </div>}
            {progress.completed && <section className="mt-5 rounded-xl border border-[color:var(--highlight)]/70 p-4" data-confidence-ending>
              {!progress.confidence ? <><h3 className="font-serif text-title">{walk.ending.confidencePrompt}</h3>
                <div className="mt-3 flex flex-wrap gap-2">{['Got it', 'Mostly', 'Still unsure'].map((value) =>
                  <Button key={value} size="sm" onClick={() => progress.setConfidence(value)}>{value}</Button>)}</div></>
                : <><p className="text-ui text-[color:var(--success-text)]"><Check className="mr-2 inline size-4" />Nice. That one is yours now.</p>
                  {walk.ending.nextQuestion && <p className="mt-2 text-ui text-ink-2">Next: {walk.ending.nextQuestion}</p>}
                  <Button size="sm" variant="outline" className="mt-3" onClick={watchAgain}>Watch again</Button></>}
            </section>}
          </div>

          <AnimatePresence>
            {detour && (renderStuckBranch ? renderStuckBranch({ branch: detour, language: progress.language, onClose: closeDetour }) :
              <StuckBranchView branch={detour} language={progress.language} onClose={closeDetour} />)}
          </AnimatePresence>
          {gateVisible && gate.type === 'your-turn' && <SolutionMcqStep gate={gate} language={progress.language} onResolved={() => progress.resolveGate(gate.id)} />}
          {gateVisible && gate.type === 'check-in' && <SolutionCheckIn gate={gate} language={progress.language} onResolved={() => progress.resolveGate(gate.id)} />}
        </main>

        <aside className="grid min-h-0 gap-3 overflow-auto lg:block lg:space-y-3">
          <section className="rounded-xl border border-border bg-panel p-4"><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Question</p><div data-question-stem className="mt-2 max-h-[40dvh] overflow-y-auto text-ui text-ink-2"><QuestionText text={walk.question} /></div></section>
          <section className="rounded-xl border border-border bg-panel p-4"><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Progress</p>
            <p className="mt-2 text-ui">Step {Math.min(stepIndex + 1, walk.steps.length)} of {walk.steps.length}</p>
            <div className="mt-3 flex gap-1" aria-label="Lesson steps">{walk.steps.map((step, i) =>
              <button key={step.id} type="button" aria-label={`Step ${i + 1}`} onClick={() => progress.setCursor(stepLineEnd(lines, i))}
                className={cn('h-2 flex-1 rounded-full bg-[color:var(--bg-3)]', i <= stepIndex && 'bg-highlight')} />)}</div>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => setPaused((v) => !v)}>{paused ? 'Resume' : 'Pause'}</Button>
          </section>
          <section className="rounded-xl border border-border bg-panel p-4"><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Stuck on a step?</p>
            {currentStep?.stuck ? <Button size="sm" variant="outline" className="mt-3 w-full justify-start" onClick={() => setDetour(currentStep.stuck ?? null)}>{currentStep.stuck.title}</Button>
              : <p className="mt-2 text-ui text-ink-3">No detour for this line.</p>}
          </section>
          <section className="rounded-xl border border-border bg-panel p-4"><p className="text-meta uppercase tracking-[0.12em] text-ink-3">Notes</p>
            <div className="mt-3"><EvidenceStrip walk={walk} onOpenNotes={onOpenNotes} /></div>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => setNotesOpen(true)}><BookOpen data-icon="inline-start" /> Open notes</Button>
          </section>
        </aside>
      </div>
      <footer className="border-t border-border bg-panel px-3 py-2"><div className="h-1.5 rounded-full bg-[color:var(--bg-3)]"><div className="h-full rounded-full bg-highlight" style={{ width: `${Math.round(((progress.cursor + 1) / Math.max(1, lines.length)) * 100)}%` }} /></div></footer>
    </div>

    {exitPrompt && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4" role="dialog" aria-modal="true" data-exit-rating>
      <section className="w-full max-w-sm rounded-xl border border-border bg-panel p-5"><h2 className="font-serif text-title">Before you go, how was this lesson?</h2>
        <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => { setExitPrompt(false); onBackToAnswer?.() }}>Skip</Button><Button onClick={() => setExitPrompt(false)}>Submit</Button></div></section>
    </div>}
    <NotesDialog walk={walk} open={notesOpen} onClose={() => setNotesOpen(false)} answerRevealed={progress.completed} />
  </section>
}
