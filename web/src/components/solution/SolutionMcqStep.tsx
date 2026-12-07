import { useEffect, useRef, useState } from 'react'
import { Check, Volume2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { QuestionText } from '@/components/question/QuestionText'
import { cn } from '@/lib/utils'
import type { CheckInGate, SolutionLanguage, YourTurnGate } from './types'

async function speak(text: string) {
  try {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    if (!response.ok) return
    const audio = new Audio(URL.createObjectURL(await response.blob()))
    await audio.play()
  } catch { /* Audio is an enhancement; the gate remains usable. */ }
}

export interface BoardGateWrite {
  value: string
  tone: 'bad' | 'good'
}

export function SolutionMcqStep({ gate, language, onResolved, onBoardWrite }: {
  gate: YourTurnGate
  language: SolutionLanguage
  onResolved: () => void
  onBoardWrite?: (write: BoardGateWrite | null) => void
}) {
  const [disabled, setDisabled] = useState<number[]>([])
  const [wrong, setWrong] = useState<number | null>(null)
  const [correcting, setCorrecting] = useState(false)
  const timer = useRef<number | null>(null)
  const prompt = language === 'hi' ? gate.promptHi ?? gate.prompt : gate.prompt
  const options = language === 'hi' && gate.optionsHi ? gate.optionsHi : gate.options

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])

  const choose = (index: number) => {
    if (disabled.includes(index) || wrong !== null) return
    if (index === gate.correctIndex) {
      onBoardWrite?.({ value: options[index], tone: 'good' })
      onResolved()
      return
    }
    setDisabled((old) => [...old, index])
    setWrong(index)
    setCorrecting(false)
    onBoardWrite?.({ value: options[index], tone: 'bad' })
    timer.current = window.setTimeout(() => {
      setCorrecting(true)
      onBoardWrite?.({ value: options[gate.correctIndex], tone: 'good' })
      if (gate.options.length === 2) {
        timer.current = window.setTimeout(onResolved, 900)
      } else {
        timer.current = window.setTimeout(() => {
          setWrong(null)
          setCorrecting(false)
          onBoardWrite?.(null) // re-ask: the blank returns to the board
        }, 900)
      }
    }, 5000)
  }

  const hint = language === 'hi' ? gate.hintHi ?? gate.hint : gate.hint
  return (
    <div className="walk-overlay" role="dialog" aria-modal="true" data-gate="your-turn">
      <p className="text-meta font-semibold uppercase tracking-[0.12em] text-[color:var(--wb-accent)]">Your turn</p>
      <QuestionText text={prompt} className="mt-2 font-serif text-body" />
      <div className="mt-3 grid gap-2" role="radiogroup" aria-label={prompt}>
        {options.map((option, index) => (
          <button key={option} type="button" disabled={disabled.includes(index) || wrong !== null}
            onClick={() => choose(index)}
            className={cn('rounded-lg border border-border-interactive px-3 py-2 text-left text-ui',
              disabled.includes(index) && 'opacity-45 line-through')}
          ><QuestionText text={option} /></button>
        ))}
      </div>
      {wrong !== null && (
        <div className={cn('mt-3 rounded-lg px-3 py-2', correcting
          ? 'bg-[color:var(--success-solid)]/15 text-[color:var(--success-text)]'
          : 'bg-[color:var(--error-solid)]/15 text-[color:var(--error-text)]')}
          data-wrong-held={!correcting || undefined} data-wrong-corrected={correcting || undefined}>
          {correcting ? <Check className="mr-2 inline size-4" /> : <X className="mr-2 inline size-4" />}
          <QuestionText className="inline-block align-middle" text={correcting ? options[gate.correctIndex] : options[wrong]} />
        </div>
      )}
      {hint && <Button variant="ghost" size="sm" className="mt-3" onClick={() => void speak(hint)}>
        <Volume2 data-icon="inline-start" /> Hear the hint
      </Button>}
    </div>
  )
}

export function SolutionCheckIn({ gate, language, onResolved }: {
  gate: CheckInGate
  language: SolutionLanguage
  onResolved: (feedback?: string) => void
}) {
  const [details, setDetails] = useState(false)
  const prompt = language === 'hi' ? gate.promptHi ?? gate.prompt : gate.prompt
  const chips = ['Confusing', 'Too fast', 'Too slow', 'Maths looks wrong', 'Voice sounds off', 'Hard to read the board', 'Loved this part']
  return <div className="walk-overlay" role="dialog" aria-modal="true" data-gate="check-in">
    <QuestionText text={prompt} className="font-serif text-body" />
    {!details ? <div className="mt-3 flex flex-wrap gap-2">
      <Button size="sm" onClick={() => onResolved('clear')}>Yes, go on</Button>
      <Button size="sm" variant="outline" onClick={() => setDetails(true)}>Something isn't clear</Button>
    </div> : <><p className="mt-2 text-ui text-ink-2">Pick what fits. The lesson waits for you.</p>
      <div className="mt-3 flex flex-wrap gap-2">{chips.map((chip) =>
        <Button key={chip} size="sm" variant="outline" onClick={() => onResolved(chip)}>{chip}</Button>)}</div></>}
  </div>
}
