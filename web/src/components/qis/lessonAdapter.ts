import type { InteractiveSolutionWalkData, BoardLine } from '@/components/solution/types'

export const QIS_PLAYER_VERSION = '047a2d8ff504'
export const JEERAG_QIS_LESSON_KEY = 'jeeragwalk00000000000001'

export interface QisBundle {
  version: string
  lessonKey: string
  thumbnailUrl: null
  expiresAt: number
  serverNow: number
  files: Record<string, unknown>
  clips: Record<string, string>
}

/** say text -> clip path (relative to the player folder), per language. */
export type QisClips = Partial<Record<'en' | 'hi', Record<string, string>>>

function clean(value: string | undefined, fallback = ''): string {
  return (value ?? fallback).replace(/\s+/g, ' ').trim()
}

function lineSay(line: BoardLine, lang: 'en' | 'hi', fallback: string): string {
  const raw =
    lang === 'hi'
      ? (line.narrationHi ?? line.textHi ?? line.narration ?? line.text ?? line.tex)
      : (line.narration ?? line.text ?? line.tex)
  return clean(raw, fallback).slice(0, 360)
}

function lineBoard(line: BoardLine, lang: 'en' | 'hi'): string {
  const text = lang === 'hi' ? clean(line.textHi ?? line.text) : clean(line.text)
  if (line.tex && text) return `${text}: $${line.tex}$`
  if (line.tex) return `$${line.tex}$`
  return text
}

function title(walk: InteractiveSolutionWalkData): string {
  return clean(walk.notes.method ?? walk.insight ?? walk.opening.intro, 'Guided solution').slice(0, 90)
}

function playerOptions(walk: InteractiveSolutionWalkData): Array<{ id: string; text: string; isCorrect: boolean }> {
  const gate = walk.steps.find((step) => step.gate?.type === 'your-turn')?.gate
  const choices = gate?.type === 'your-turn' ? gate.options.slice(0, 5) : ['I understand', 'I need a hint']
  const answer = clean(walk.notes.answer)
  return choices.map((text, index) => ({
    id: String.fromCharCode(65 + index),
    text,
    isCorrect: answer ? clean(text).toLowerCase() === answer.toLowerCase() : index === 0,
  }))
}

export function toQisQuestion(walk: InteractiveSolutionWalkData): Record<string, unknown> {
  return {
    id: JEERAG_QIS_LESSON_KEY,
    type: 'singleCorrect',
    subject: 'JEE',
    chapter: 'jeerag answer',
    topic: 'Guided Walk',
    options: playerOptions(walk),
    correctValue: walk.notes.answer ?? '',
    markedOptions: walk.opening.attempt?.markedAnswer ? [walk.opening.attempt.markedAnswer] : [],
    status: walk.opening.attempt ? 'answered' : 'skipped',
    marksScored: walk.opening.attempt?.correct ? 4 : 0,
    timeTaken: 0,
    timeAllotted: 180,
    figures: [],
    n: 1,
    section: 'Walk',
  }
}

/**
 * Split the question into reading clauses. The player reads the question
 * clause by clause, underlining each in the sidebar (the `point` items and
 * the [[pN|...]] markers in question.text are the two halves of that).
 */
export function questionClauses(question: string): string[] {
  const text = clean(question)
  if (!text) return []
  const sentences = text.match(/[^.;?]+[.;?]+["']?|[^.;?]+$/g) ?? [text]
  const clauses: string[] = []
  for (const sentence of sentences) {
    const s = sentence.trim()
    if (!s) continue
    if (s.length > 90) {
      const parts = s.split(/,\s+/)
      let buf = ''
      for (const part of parts) {
        if (buf && (buf + ', ' + part).length > 90) {
          clauses.push(buf.endsWith(',') ? buf : buf + ',')
          buf = part
        } else {
          buf = buf ? `${buf}, ${part}` : part
        }
      }
      if (buf) clauses.push(buf)
    } else {
      clauses.push(s)
    }
  }
  return clauses.slice(0, 6)
}

function makeLesson(walk: InteractiveSolutionWalkData, lang: 'en' | 'hi', clips: Record<string, string>) {
  const items: Record<string, unknown>[] = []
  const audio: Record<string, string | null> = {}
  const note = (say: string) => {
    if (say && !(say in audio)) audio[say] = clips[say] ?? null
  }
  const addSay = (raw: string) => {
    const say = clean(raw).slice(0, 360)
    if (!say) return
    note(say)
    items.push({ type: 'say', say, caption: say })
  }

  addSay(walk.opening.attemptEcho ?? walk.opening.intro ?? 'Let us walk through the solution step by step.')

  // Reading phase: one point item per question clause; the sidebar laser
  // underlines the clause while it is spoken (see questionClauses).
  const clauses = questionClauses(walk.question)
  clauses.forEach((clause, i) => {
    note(clause)
    items.push({ type: 'point', target: `p${i + 1}`, mark: 'underline', say: clause, caption: clause })
  })
  if (clauses.length) items.push({ type: 'pause', ms: 600 })

  const sides: Record<string, unknown[]> = {}
  walk.steps.slice(0, 14).forEach((step, index) => {
    const stepId = step.id || `step-${index + 1}`
    step.lines.forEach((line, lineIndex) => {
      const say = lineSay(line, lang, clean(step.title, `Step ${index + 1}`))
      note(say)
      items.push({
        type: 'write',
        id: line.id || `${stepId}-line-${lineIndex + 1}`,
        board: lineBoard(line, lang),
        say,
        caption: say,
      })
    })
    if (step.stuck) {
      const host = step.stuck.lineId || step.lines[0]?.id || stepId
      const body = clean(lang === 'hi' ? (step.stuck.bodyHi ?? step.stuck.body) : step.stuck.body)
      if (body) {
        note(body)
        sides[host] = [
          {
            id: `${host}-stuck`,
            label: {
              en: clean(step.stuck.title, 'Simpler explanation'),
              hi: clean(step.stuck.titleHi ?? step.stuck.title, 'Simpler explanation'),
            },
            steps: [{ type: 'say', say: body, caption: body }],
          },
        ]
      }
    }
    if (step.gate?.type === 'your-turn') {
      const gate = step.gate
      const prompt = clean(lang === 'hi' ? (gate.promptHi ?? gate.prompt) : gate.prompt)
      note(prompt)
      const right = clean(gate.correctExplanation, 'Correct. Let us continue.')
      const wrongSay = clean(gate.wrongExplanation, 'That does not fit. Look once more.')
      const hint = clean(gate.hint, 'Look once more at the previous line.')
      note(right)
      note(wrongSay)
      note(hint)
      const options = lang === 'hi' ? (gate.optionsHi ?? gate.options) : gate.options
      const wrong: Record<string, { say: string; caption: string }> = {}
      options.forEach((_, i) => {
        if (i !== gate.correctIndex) wrong[String(i)] = { say: wrongSay, caption: wrongSay }
      })
      items.push({
        type: 'ask',
        id: `${stepId}-ask`,
        kind: 'choice',
        board: prompt,
        choices: options,
        answer: gate.correctIndex,
        explain: right,
        say: prompt,
        caption: prompt,
        right: { say: right, caption: right },
        wrong,
        hint: { say: hint, caption: hint },
      })
    }
  })
  addSay(walk.ending.confidencePrompt || 'How sure are you now?')
  note('That does not fit. Look once more.')
  note('Here is the right answer.')
  if (walk.notes.keyPoints[0]) note(clean(walk.notes.keyPoints[0]))

  const markedQuestion = clauses.length
    ? clauses.map((clause, i) => `[[p${i + 1}|${clause}]]`).join(' ')
    : walk.question
  const points: Record<string, unknown> = {}
  clauses.forEach((clause, i) => {
    points[`p${i + 1}`] = { at: [clause.split(/\s+/).find((w) => w.length > 2) ?? clause], hands: [] }
  })

  return {
    lesson: {
      format: 5,
      lang,
      questionId: JEERAG_QIS_LESSON_KEY,
      title: title(walk),
      poster: { title: title(walk), sub: 'jeerag guided walk' },
      estMinutes: Math.max(2, Math.ceil(items.length / 4)),
      teacher: { id: 'jeerag', subject: 'JEE', branch: null, gender: 'male', name: 'jeerag', sharedClips: null },
      voice: { provider: 'edge', language: lang },
      question: {
        html: true,
        text: markedQuestion,
        options: playerOptions(walk).map((option) => option.text),
      },
      generic: {
        tryAgain: { say: 'That does not fit. Look once more.', caption: 'That does not fit. Look once more.' },
        reveal: { say: 'Here is the right answer.', caption: 'Here is the right answer.' },
      },
      scenes: [{ id: 'main', items }],
      remember: walk.notes.keyPoints[0]
        ? { board: walk.notes.keyPoints[0], say: walk.notes.keyPoints[0], caption: walk.notes.keyPoints[0] }
        : undefined,
      glance: { method: walk.notes.method ?? walk.insight, formula: walk.notes.keyFormula ?? '' },
      speak: [],
    },
    audio,
    sidecar: { points, lines: {}, sides },
  }
}

export function toQisBundle(walk: InteractiveSolutionWalkData, clips: QisClips = {}): QisBundle {
  const en = makeLesson(walk, 'en', clips.en ?? {})
  const hi = makeLesson(walk, 'hi', clips.hi ?? {})
  const now = Date.now()
  const key = JEERAG_QIS_LESSON_KEY
  // The player resolves a clip path through the bundle's clips map first;
  // an assets/audio/* path missing from it is reported missing and the line
  // loses its voice. Our clips are static files under the player folder.
  const clipUrls: Record<string, string> = {}
  for (const lang of ['en', 'hi'] as const) {
    for (const path of Object.values(clips[lang] ?? {})) {
      clipUrls[path] = `/qis/${QIS_PLAYER_VERSION}/${path}`
    }
  }
  return {
    version: walk.walkId || key,
    lessonKey: key,
    thumbnailUrl: null,
    serverNow: now,
    expiresAt: now + 12 * 60 * 60 * 1000,
    clips: clipUrls,
    files: {
      [`guides/${key}.en.json`]: en.lesson,
      [`guides/${key}.hi.json`]: hi.lesson,
      [`guides/${key}.en.audio.json`]: en.audio,
      [`guides/${key}.hi.audio.json`]: hi.audio,
      [`guides/${key}.board.json`]: en.sidecar,
      [`guides/figures/${key}.json`]: null,
      [`guides/${key}.en.timing.json`]: null,
      [`guides/${key}.hi.timing.json`]: null,
    },
  }
}
