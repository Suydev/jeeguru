import type { InteractiveSolutionWalkData, BoardLine, SolutionStep } from '@/components/solution/types'
import { renderWalkFigures } from './figureToQis.ts'

export const QIS_PLAYER_VERSION = '047a2d8ff504'
export const JEEGURU_QIS_LESSON_KEY = 'jeeguruwalk00000000000001'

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

/** One citation strip for every surface. A parenthesised chunk naming
 * a .pdf file is a source marker: it belongs in the answer's citation
 * capsules, never on the board and never in the spoken script — the
 * voice read "(59 ELECTROMAGNETIC WAVES ….pdf, p.2)" aloud on a cached
 * walk because only board text was stripped. clean() is the funnel
 * every adapter string passes through (board, says, options, titles),
 * so the strip lives here and covers them all. */
const CITATION_RE = /\s*\([^()]*\.pdf\b[^()]*\)/gi

function clean(value: string | undefined, fallback = ''): string {
  return (value ?? fallback).replace(CITATION_RE, '').replace(/\s+/g, ' ').trim()
}

function lineSay(line: BoardLine, lang: 'en' | 'hi', fallback: string): string {
  const raw =
    lang === 'hi'
      ? (line.narrationHi ?? line.textHi ?? line.narration ?? line.text ?? line.tex)
      : (line.narration ?? line.text ?? line.tex)
  return clean(raw, fallback).slice(0, 360)
}

/** Board writing is not speech. It must never carry the spoken script's
 * source citations ("(43 GAUSS LAW NOTES ….pdf, p.8)" — citations belong
 * in the answer's citation capsules, never written on the board), and it
 * writes real symbols where the voice spells them out ("mu0" is how the
 * voice says it; the board writes $\mu_0$). Board text only: the say and
 * caption text keep the spoken words. This is also the safety net for
 * walks generated before the generation prompt learned the rule. */
export function boardText(text: string): string {
  const cleanPart = (part: string): string =>
    part
      .replace(CITATION_RE, '')
      .replace(/\bmu_?0\b/gi, '$\\mu_0$')
      .replace(/\bepsilon_?0\b/gi, '$\\epsilon_0$')
      // Statement style (walk rule B6): "::" is never board writing.
      // New walks are cleaned at generation; this is the net that keeps
      // a cached old-shape walk from writing it either.
      .replace(/:{2,}/g, ':')
      .replace(/\s+/g, ' ')
  // A formula the model already wrote in the text keeps its own dollars:
  // rewriting mu_0 inside $…$ would turn valid `$\mu_0$` into the
  // mangled `$\$\mu_0$$`. Only the bare words outside maths are
  // converted (the $$…$$ alternative first, so display maths is one span).
  return text
    .split(/(\$\$[^$]*\$\$|\$[^$]*\$)/g)
    .map((part, i) => (i % 2 === 1 ? part : cleanPart(part)))
    .join('')
    .trim()
}

function lineBoard(line: BoardLine, lang: 'en' | 'hi'): string {
  const raw = boardText(lang === 'hi' ? clean(line.textHi ?? line.text) : clean(line.text))
  // The join below adds the one colon that introduces the formula, so
  // the text itself must not end with one — a trailing colon in the
  // text is exactly how "::" reached the board on cached walks.
  const text = line.tex ? raw.replace(/:\s*$/, '') : raw
  if (line.tex && text) return `${text}: $${line.tex}$`
  if (line.tex) return `$${line.tex}$`
  return text
}

/** Gate choices, prompts and panel options are plain strings, but a
 * choice can carry a formula ("kinetic, f_k = μ_k N"). Everywhere else
 * the walk typesets maths from $…$ spans; a choice written with a bare
 * formula stayed flat text because nothing wrapped it. Wrap each run
 * of formula-looking tokens in $…$ so the engine typesets choices
 * exactly like board lines. Conservative by design: a run only opens
 * on a token carrying a formula mark (_, ^, \, or an equation sign),
 * and plain-word options pass through untouched. Text that already
 * carries $…$ spans keeps them (boardText's split protects them). */
export function mathsText(text: string): string {
  const wrapRuns = (part: string): string => {
    const tokens = part.split(/(\s+)/)
    const isMark = (t: string) => /[_^\\]/.test(t) || /^[A-Za-z0-9.]+[=<>]/.test(t) || /[=<>]$/.test(t)
    const isJoiner = (t: string) => /^[A-Za-z0-9.]+$/.test(t) || /^[+\-*/=<>(),.]$/.test(t)
    let out = ''
    let run: string[] = []
    const flush = () => {
      if (run.length) out += `$${run.join(' ')}$`
      run = []
    }
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (/^\s+$/.test(t) || t === '') {
        if (run.length) {
          // A space inside a run survives only when the next real
          // token continues the formula.
          const next = tokens.slice(i + 1).find((x) => x.trim() !== '')
          if (next !== undefined && (isMark(next) || isJoiner(next))) continue
          flush()
        }
        out += t
        continue
      }
      if (isMark(t) || (run.length && isJoiner(t))) run.push(t)
      else {
        flush()
        out += t
      }
    }
    flush()
    return out
  }
  return text
    .split(/(\$\$[^$]*\$\$|\$[^$]*\$)/g)
    .map((part, i) => (i % 2 === 1 ? part : wrapRuns(part)))
    .join('')
}

/** A detour body as the short lines the player writes and speaks one
 * by one — never one paragraph. ONE source for the lesson and the
 * voice prefetch (walkSections): a line the lesson speaks but the
 * prefetch never fetched would play silent. Sentences are the lines;
 * an over-long sentence is cut at its commas so no single board line
 * becomes a wall either. */
export function detourLines(body: string): string[] {
  const sentences = clean(body).match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) ?? []
  const lines: string[] = []
  for (const raw of sentences) {
    let s = raw.trim()
    if (!s) continue
    while (s.length > 140) {
      const cut = s.lastIndexOf(', ', 140)
      if (cut < 40) break
      lines.push(s.slice(0, cut + 1).trim())
      s = s.slice(cut + 2).trim()
    }
    if (s) lines.push(s)
  }
  return lines.length ? lines : [clean(body)].filter(Boolean)
}

/** Shorten at a word boundary: a hard slice can cut a word — or a formula —
 * in half, and the launch card prints whatever it is given verbatim. */
function shortenTitle(text: string): string {
  if (text.length <= 90) return text
  const cut = text.slice(0, 90)
  const at = cut.lastIndexOf(' ')
  return `${(at > 40 ? cut.slice(0, at) : cut).trimEnd()}…`
}

function title(walk: InteractiveSolutionWalkData): string {
  // The launch card's title is a heading, not a sentence: the first step's
  // own title is written as one. The sentence fallbacks (insight, method,
  // intro) can carry formula text the card would print raw, so a candidate
  // with maths in it is skipped for the next one.
  const stepTitle = clean(walk.steps[0]?.title)
  if (stepTitle) return shortenTitle(stepTitle)
  for (const candidate of [walk.insight, walk.notes.method, walk.opening.intro]) {
    const text = clean(candidate)
    if (text && !/[=|^$]|\b(?:sqrt|frac)\b/.test(text)) return shortenTitle(text)
  }
  return 'Guided solution'
}

function playerOptions(walk: InteractiveSolutionWalkData): Array<{ id: string; text: string; isCorrect: boolean }> {
  const gate = walk.steps.find((step) => step.gate?.type === 'your-turn')?.gate
  const choices = gate?.type === 'your-turn' ? gate.options.slice(0, 5) : ['I understand', 'I need a hint']
  const answer = clean(walk.notes.answer)
  return choices.map((text, index) => ({
    id: String.fromCharCode(65 + index),
    text: mathsText(clean(text)),
    isCorrect: answer ? clean(text).toLowerCase() === answer.toLowerCase() : index === 0,
  }))
}

export function toQisQuestion(walk: InteractiveSolutionWalkData): Record<string, unknown> {
  return {
    id: JEEGURU_QIS_LESSON_KEY,
    type: 'singleCorrect',
    subject: 'JEE',
    chapter: 'JEE Guru answer',
    topic: 'Guided Walk',
    options: playerOptions(walk),
    correctValue: walk.notes.answer ?? '',
    markedOptions: walk.opening.attempt?.markedAnswer ? [walk.opening.attempt.markedAnswer] : [],
    // No attempt means the student asked this question in chat — the
    // engine's 'unseen' state. 'skipped' would print "You left this one",
    // which is only true of a test question the student opened and left.
    status: walk.opening.attempt ? 'answered' : 'notVisited',
    marksScored: walk.opening.attempt?.correct ? 4 : 0,
    timeTaken: 0,
    timeAllotted: 180,
    // The notes figure for this question, when the walk carries one:
    // the reading phase's diagram first, else the first step's. The
    // player shows it in the question panel while the teacher reads
    // and explains it.
    figures: [
      ...(walk.reading?.diagram?.src || walk.steps.find((step) => step.diagram?.src)?.diagram?.src
        ? [{
            src: (walk.reading?.diagram?.src
              ?? walk.steps.find((step) => step.diagram?.src)?.diagram?.src) as string,
            spots: {},
          }]
        : []),
      // Drawn figures (figure specs) are NOT panel pictures: they are
      // drawn on the board itself, stroke by stroke, through
      // figureSidecar below — the panel keeps only scanned diagrams.
    ],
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

const BANK_FIGURE_BASE = 'https://suydev.github.io/jeeguru/'

/** Bank question HTML is content from the question bank, not markup to
 * trust blindly: style and script blocks go WITH their contents (the
 * bank's table CSS printed as raw text on student surfaces before),
 * and bank figures are pointed at the published figure host, the
 * same rule QuestionText uses.
 *
 * The table rides into the question panel through dangerouslySetInnerHTML,
 * so this is the only barrier between bank HTML and script running in
 * the app's origin. It is an ALLOWLIST, not a blocklist (security
 * audit 2026-12-10, part C — the old pattern-stripper let unquoted
 * handlers, entity-encoded schemes and foreign-content tags such as
 * svg/math through): only table-and-text tags survive, only a few
 * named attributes on them, and a link/image address survives only
 * as https (or a bank figure path, repointed). Every other tag is
 * unwrapped to its text; script/style/foreign-content blocks go
 * with their contents. Text between tags is untouched, so cell
 * wording like "onward=5" is never eaten. */
const TABLE_TAGS = new Set([
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'colgroup', 'col', 'br', 'span', 'div', 'p', 'b', 'strong', 'i',
  'em', 'u', 'sub', 'sup', 'small', 'ul', 'ol', 'li', 'a', 'img',
])
const TABLE_ATTRS: Record<string, Set<string>> = {
  td: new Set(['colspan', 'rowspan', 'align', 'valign']),
  th: new Set(['colspan', 'rowspan', 'align', 'valign', 'scope']),
  col: new Set(['span', 'align']),
  colgroup: new Set(['span', 'align']),
  a: new Set(['href']),
  img: new Set(['src', 'alt']),
}

function cleanTableTag(tag: string): string {
  const m = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)([\s\S]*?)\/?>$/.exec(tag)
  if (!m) return ''
  const closing = m[1] === '/'
  const name = m[2].toLowerCase()
  if (!TABLE_TAGS.has(name)) return ''
  if (closing) return `</${name}>`
  const allowed = TABLE_ATTRS[name]
  const kept: string[] = []
  if (allowed) {
    const attrRe = /([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/g
    let a: RegExpExecArray | null
    while ((a = attrRe.exec(m[3])) !== null) {
      const attr = a[1].toLowerCase()
      if (!allowed.has(attr)) continue
      let value = a[2] ?? a[3] ?? a[4] ?? ''
      if (attr === 'href' || attr === 'src') {
        // Decode the entities a browser would, then demand https —
        // "java&#115;cript:" and friends never reach the page.
        const decoded = value
          .replace(/&#x([0-9a-f]+);?/gi, (_x, h) => String.fromCodePoint(parseInt(h, 16)))
          .replace(/&#(\d+);?/g, (_x, d) => String.fromCodePoint(parseInt(d, 10)))
          .replace(/[\u0000-\u0020\u007f]/g, '')
        if (name === 'img' && /^img\/[A-Za-z0-9_\-.]+$/.test(decoded)) {
          value = BANK_FIGURE_BASE + decoded
        } else if (/^https:\/\//i.test(decoded)) {
          value = decoded
        } else {
          continue
        }
      } else if (!/^[A-Za-z0-9 _\-.%]+$/.test(value)) {
        continue
      }
      kept.push(` ${attr}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
    }
  }
  if (name === 'img' && !kept.some((k) => k.startsWith(' src='))) return ''
  if (name === 'img' && !kept.some((k) => k.startsWith(' alt='))) kept.push(' alt=""')
  return `<${name}${kept.join('')}>`
}

export function sanitiseQuestionHtml(html: string): string {
  return html
    .replace(/<(style|script|iframe|object|embed|form|svg|math|template|noscript|title|textarea|select|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(style|script|iframe|object|embed|form|svg|math|template|noscript|title|textarea|select|button|link|meta|base|input|audio|video|source|track)\b[^>]*\/?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]*>/g, cleanTableTag)
    .trim()
}

/** The question's reading clauses, exactly as the lesson speaks them:
 *  a table question reads its lead-in AND closing clauses (from the
 *  bank HTML); anything else reads the plain stem's clauses. The
 *  lesson (makeLesson) and the voice prefetch (walkSections) MUST use
 *  this one source — a clause the lesson speaks but the prefetch never
 *  fetches plays caption-only (silent), which is how the table's
 *  closing lines lost their voice when the table feature landed. */
export function walkReadingClauses(walk: InteractiveSolutionWalkData): string[] {
  const table = walk.questionHtml ? questionWithTable(walk.questionHtml) : null
  return table ? table.clauses : questionClauses(walk.question)
}

/** The lesson's fallback replies: the wrong-pick nudge and the reveal.
 *  The engine speaks them when a gate has no per-pick text of its own,
 *  so they are spoken lines like any other — the prefetch covers them
 *  (walkSections' `generic` section), never just the note() calls here. */
const GENERIC_TRY_AGAIN = 'That does not fit. Look once more.'
const GENERIC_REVEAL = 'Here is the right answer.'

/** A question whose content IS a table ("Match List I with List II"):
 * the plain-text stem keeps only the lead-in line, so the question
 * panel would show a question with no content. When the bank's HTML
 * for the question carries a table, the panel's question becomes the
 * marked lead-in clauses + the table itself (rendered as a table) +
 * the marked closing clauses, so the reading laser still underlines
 * the words while they are spoken. */
export function questionWithTable(html: string): { text: string; clauses: string[] } | null {
  const tableAt = html.search(/<table[\s>]/i)
  if (tableAt < 0) return null
  const tableEnd = html.toLowerCase().indexOf('</table>', tableAt)
  if (tableEnd < 0) return null
  // Style/script blocks go with their contents first — the bank puts
  // its table CSS between the lead-in and the table, and its text is
  // not question text.
  const stripTags = (s: string) => clean(
    s.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<[^>]+>/g, ' '))
  const leadClauses = questionClauses(stripTags(html.slice(0, tableAt)))
  const tailClauses = questionClauses(stripTags(html.slice(tableEnd + '</table>'.length)))
  const table = sanitiseQuestionHtml(html.slice(tableAt, tableEnd + '</table>'.length))
  if (!table) return null
  const marked = (clauses: string[], from: number) =>
    clauses.map((clause, i) => `[[p${from + i + 1}|${clause}]]`)
  return {
    text: [...marked(leadClauses, 0), table, ...marked(tailClauses, leadClauses.length)]
      .filter(Boolean)
      .join(' '),
    clauses: [...leadClauses, ...tailClauses],
  }
}

interface LessonSink {
  items: Record<string, unknown>[]
  sides: Record<string, unknown[]>
  note: (say: string) => void
}

/** A step's heading: the title written on the board as its own line
 * when the step starts (Quizrr writes its section headings on the
 * board; jeeguru's adapter used to drop titles entirely, so a student
 * never saw where a new idea began). The title is also spoken when it
 * is speakable (a plain-words title — one carrying maths stays a
 * silent written heading). ONE source for the lesson and the voice
 * prefetch: a spoken heading the prefetch never fetched would play
 * silent. */
export function stepHeading(
  step: SolutionStep,
  lang: 'en' | 'hi',
): { board: string; say: string } | null {
  const title = clean(lang === 'hi' ? (step.titleHi ?? step.title) : step.title)
  if (!title) return null
  const speakable = !/[$\\]/.test(title) && title.length <= 80
  return { board: mathsText(boardText(title)), say: speakable ? title : '' }
}

/** One step's board items: its heading, its lines written in order,
 *  its stuck detour as a side branch, its your-turn gate as a choice
 *  question. Shared by the main walk and the alternate route so both
 *  play identically. `starts`, when given, records the item index at
 *  which each step begins (its heading) — the concept map is built
 *  from it. */
function buildStepItems(
  steps: SolutionStep[],
  lang: 'en' | 'hi',
  sink: LessonSink,
  idPrefix = '',
  starts?: Map<string, number>,
) {
  const { items, sides, note } = sink
  steps.slice(0, 16).forEach((step, index) => {
    const stepId = step.id || `step-${index + 1}`
    if (starts && !starts.has(stepId)) starts.set(stepId, items.length)
    const heading = stepHeading(step, lang)
    if (heading) {
      if (heading.say) note(heading.say)
      items.push({
        type: 'write',
        id: `${idPrefix}${stepId}-head`,
        board: heading.board,
        ...(heading.say ? { say: heading.say, caption: heading.say } : {}),
      })
    }
    step.lines.forEach((line, lineIndex) => {
      const say = lineSay(line, lang, clean(step.title, `Step ${index + 1}`))
      note(say)
      items.push({
        type: 'write',
        id: idPrefix + (line.id || `${stepId}-line-${lineIndex + 1}`),
        board: lineBoard(line, lang),
        say,
        caption: say,
      })
    })
    if (step.stuck) {
      const host = idPrefix + (step.stuck.lineId || step.lines[0]?.id || stepId)
      const body = clean(lang === 'hi' ? (step.stuck.bodyHi ?? step.stuck.body) : step.stuck.body)
      if (body) {
        // The detour is written onto the board line by line and spoken
        // line by line (detourLines — the same split the voice
        // prefetch fetches), never as one paragraph wall.
        const lines = detourLines(body)
        lines.forEach((line) => note(line))
        sides[host] = [
          {
            id: `${host}-stuck`,
            label: {
              en: clean(step.stuck.title, 'Simpler explanation'),
              hi: clean(step.stuck.titleHi ?? step.stuck.title, 'Simpler explanation'),
            },
            // Each side step needs a board text of its own: the player
            // writes `board` on the detour card and speaks `say`. Without
            // it the card wrote the word "undefined" (the engine now also
            // falls back to the spoken words, so a missing board can
            // never print raw again).
            steps: lines.map((line) => ({ type: 'say', say: line, caption: line, board: boardText(line) })),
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
        id: `${idPrefix}${stepId}-ask`,
        kind: 'choice',
        board: mathsText(boardText(prompt)),
        choices: options.map((option) => mathsText(clean(option))),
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
  // underlines the clause while it is spoken (see questionClauses). A
  // question whose bank HTML carries a table (a match-the-lists
  // question) reads its lead-in and closing lines as clauses and shows
  // the table itself in the panel — the plain-text stem alone would
  // show the panel a question with no content. The clauses come from
  // walkReadingClauses — the same source the voice prefetch uses — so
  // a spoken clause always has a clip.
  const tableQuestion = walk.questionHtml ? questionWithTable(walk.questionHtml) : null
  const clauses = walkReadingClauses(walk)
  clauses.forEach((clause, i) => {
    note(clause)
    items.push({ type: 'point', target: `p${i + 1}`, mark: 'underline', say: clause, caption: clause })
  })
  if (clauses.length) items.push({ type: 'pause', ms: 600 })

  // Reading on the board: while the question is being read, the teacher
  // writes what it gives and what it asks for — the walk's reading
  // section becomes ordinary board writing before step 1 begins.
  if (walk.reading?.lines.length) {
    walk.reading.lines.forEach((line, lineIndex) => {
      const say = lineSay(line, lang, 'Reading the question')
      note(say)
      items.push({
        type: 'write',
        id: line.id || `reading-line-${lineIndex + 1}`,
        board: lineBoard(line, lang),
        say,
        caption: say,
      })
    })
    items.push({ type: 'pause', ms: 400 })
  }

  const sides: Record<string, unknown[]> = {}
  const starts = new Map<string, number>()
  buildStepItems(walk.steps, lang, { items, sides, note }, '', starts)

  // Concept marks for the player: the item index where each concept
  // begins. The engine builds its seek segments from these, so every
  // seek and every resume lands on a concept start — never
  // mid-concept. The first concept starts at the very first item
  // (the opening and reading belong to it). A walk without marks
  // falls back to step starts as the snap points until it is
  // regenerated with real marks (walk rule K1).
  const conceptStarts: Array<{ idx: number; title: string }> = []
  const seenIdx = new Set<number>()
  const pushConcept = (idx: number, conceptTitle: string) => {
    if (idx < 0 || seenIdx.has(idx)) return
    seenIdx.add(idx)
    conceptStarts.push({
      idx,
      title: mathsText(boardText(clean(conceptTitle))) || `Part ${conceptStarts.length + 1}`,
    })
  }
  if (walk.concepts?.length) {
    walk.concepts.forEach((concept, i) => {
      const idx = i === 0 ? 0 : starts.get(concept.stepId)
      if (idx !== undefined) pushConcept(idx, concept.title)
    })
  }
  if (!conceptStarts.length) {
    walk.steps.slice(0, 16).forEach((step, index) => {
      const idx = index === 0 ? 0 : starts.get(step.id || `step-${index + 1}`)
      if (idx !== undefined) pushConcept(idx, step.title || `Step ${index + 1}`)
    })
  }
  conceptStarts.sort((a, b) => a.idx - b.idx)

  addSay(walk.ending.confidencePrompt || 'How sure are you now?')
  note(GENERIC_TRY_AGAIN)
  note(GENERIC_REVEAL)
  if (walk.notes.keyPoints[0]) note(clean(walk.notes.keyPoints[0]))

  const markedQuestion = tableQuestion
    ? tableQuestion.text
    : clauses.length
      ? clauses.map((clause, i) => `[[p${i + 1}|${clause}]]`).join(' ')
      : walk.question
  const points: Record<string, unknown> = {}
  clauses.forEach((clause, i) => {
    points[`p${i + 1}`] = { at: [clause.split(/\s+/).find((w) => w.length > 2) ?? clause], hands: [] }
  })

  // Alternate route: offered only when the generator produced the
  // alternate method's own steps. The player reads route names from
  // the English lesson, so the label (the method's name) rides there.
  const alternate = walk.alternateSolutions?.find((alt) => alt.steps?.length)
  let faster: Record<string, unknown> | undefined
  if (alternate?.steps?.length) {
    const altItems: Record<string, unknown>[] = []
    const altSides: Record<string, unknown[]> = {}
    buildStepItems(alternate.steps, lang, { items: altItems, sides: altSides, note }, 'alt-')
    Object.assign(sides, altSides)
    if (altItems.length) {
      faster = { kind: 'different', label: clean(alternate.label, 'Alternate solution'), items: altItems }
    }
  }

  return {
    lesson: {
      format: 5,
      lang,
      questionId: JEEGURU_QIS_LESSON_KEY,
      title: title(walk),
      poster: { title: title(walk), sub: 'JEE Guru guided walk' },
      estMinutes: Math.max(2, Math.ceil(items.length / 4)),
      teacher: { id: 'jeeguru', subject: 'JEE', branch: null, gender: 'male', name: 'JEE Guru', sharedClips: null },
      voice: { provider: 'edge', language: lang },
      question: {
        html: true,
        text: markedQuestion,
        options: playerOptions(walk).map((option) => option.text),
      },
      generic: {
        tryAgain: { say: GENERIC_TRY_AGAIN, caption: GENERIC_TRY_AGAIN },
        reveal: { say: GENERIC_REVEAL, caption: GENERIC_REVEAL },
      },
      scenes: [{ id: 'main', items }],
      ...(conceptStarts.length ? { concepts: conceptStarts } : {}),
      ...(faster ? { faster } : {}),
      remember: walk.notes.keyPoints[0]
        ? {
            board: mathsText(boardText(clean(walk.notes.keyPoints[0]))),
            say: walk.notes.keyPoints[0],
            caption: walk.notes.keyPoints[0],
          }
        : undefined,
      glance: {
        method: walk.notes.method ?? walk.insight,
        formula: walk.notes.keyFormula ? `$${walk.notes.keyFormula}$` : '',
      },
      speak: [],
    },
    audio,
    sidecar: { points, lines: {}, sides, ...figureSidecar(walk) },
  }
}

/** The walk's figures, rendered into the sidecar's diagrams + draws
 *  (the player's own board-drawing contract) by the shared figure kit
 *  (lib/figures) through its QIS adapter. A walk without figures —
 *  or whose figures all fail their checks — contributes nothing:
 *  its sidecar is exactly what it was before figures existed. */
function figureSidecar(walk: InteractiveSolutionWalkData) {
  const { diagrams, draws } = renderWalkFigures(walk)
  if (!diagrams.length) return {}
  return { diagrams, draws }
}

/** Every spoken line of the walk in one language, in play order — the
 *  single source of truth the voice prefetch works from, so the clips
 *  it fetches are exactly the says the lesson will ask for. */
export function walkSayTexts(walk: InteractiveSolutionWalkData, lang: 'en' | 'hi'): string[] {
  return Object.keys(makeLesson(walk, lang, {}).audio)
}

/** The walk's spoken lines grouped into board sections, in play order:
 *  the opening, the reading clauses, the reading board lines, then one
 *  section per step (its lines, its gate's voices, its stuck detour),
 *  and the ending. Voice chunks are fetched per section, in parallel
 *  inside the section, so a section's handwriting can be timed to its
 *  own chunk of speech. Mirrors makeLesson's say production exactly —
 *  the sections' says ARE walkSayTexts as a set (the reading clauses
 *  come from walkReadingClauses, the fallback replies ride as `generic`
 *  last so they never delay the lesson's own sections): a spoken line
 *  missing here gets no clip and plays silent. */
export function walkSections(
  walk: InteractiveSolutionWalkData,
  lang: 'en' | 'hi',
): Array<{ id: string; says: string[] }> {
  const sections: Array<{ id: string; says: string[] }> = []
  const push = (id: string, says: string[]) => {
    const seen = new Set<string>()
    const unique = says.filter((say) => {
      if (!say || seen.has(say)) return false
      seen.add(say)
      return true
    })
    if (unique.length) sections.push({ id, says: unique })
  }
  push('opening', [
    clean(walk.opening.attemptEcho ?? walk.opening.intro
      ?? 'Let us walk through the solution step by step.').slice(0, 360),
  ])
  // The same clauses the lesson speaks (walkReadingClauses): a table
  // question's closing lines are spoken, so they are prefetched here
  // too — the plain stem alone would leave them silent.
  push('reading-clauses', walkReadingClauses(walk))
  if (walk.reading?.lines.length) {
    push('reading-board', walk.reading.lines.map(
      (line, i) => lineSay(line, lang, 'Reading the question') || `reading-${i + 1}`))
  }
  walk.steps.slice(0, 16).forEach((step, index) => {
    const says: string[] = []
    const heading = stepHeading(step, lang)
    if (heading?.say) says.push(heading.say)
    step.lines.forEach((line) => {
      says.push(lineSay(line, lang, clean(step.title, `Step ${index + 1}`)))
    })
    if (step.gate?.type === 'your-turn') {
      const gate = step.gate
      says.push(clean(lang === 'hi' ? (gate.promptHi ?? gate.prompt) : gate.prompt))
      says.push(clean(gate.correctExplanation, 'Correct. Let us continue.'))
      says.push(clean(gate.wrongExplanation, 'That does not fit. Look once more.'))
      says.push(clean(gate.hint, 'Look once more at the previous line.'))
    }
    push(step.id || `step-${index + 1}`, says)
    if (step.stuck) {
      const body = clean(lang === 'hi' ? (step.stuck.bodyHi ?? step.stuck.body) : step.stuck.body)
      if (body) push(`${step.id || `step-${index + 1}`}-stuck`, detourLines(body))
    }
  })
  const ending = [clean(walk.ending.confidencePrompt || 'How sure are you now?')]
  if (walk.notes.keyPoints[0]) ending.push(clean(walk.notes.keyPoints[0]))
  push('ending', ending)
  // Last, so it never delays the lesson's own sections: the fallback
  // replies the engine speaks when a gate has no per-pick text. They
  // are spoken lines like any other — prefetching them is what makes
  // walkSections cover exactly walkSayTexts.
  push('generic', [GENERIC_TRY_AGAIN, GENERIC_REVEAL])
  return sections
}

export function toQisBundle(walk: InteractiveSolutionWalkData, clips: QisClips = {}): QisBundle {
  const en = makeLesson(walk, 'en', clips.en ?? {})
  const hi = makeLesson(walk, 'hi', clips.hi ?? {})
  const now = Date.now()
  const key = JEEGURU_QIS_LESSON_KEY
  // The player resolves a clip path through the bundle's clips map first;
  // an assets/audio/* path missing from it is reported missing and the line
  // loses its voice. Our clips are static files under the player folder.
  const clipUrls: Record<string, string> = {}
  for (const lang of ['en', 'hi'] as const) {
    for (const path of Object.values(clips[lang] ?? {})) {
      // A value that is already a playable URL (a prefetched voice
      // chunk's object URL, an /api path, an https clip) passes
      // through untouched; a bare asset path is one of the player's
      // own static files, as before.
      clipUrls[path] = /^(blob:|https?:|\/api\/)/.test(path)
        ? path
        : `/qis/${QIS_PLAYER_VERSION}/${path}`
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
