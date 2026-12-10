/**
 * answerPipeline — untrusted answer text → prepared markdown + maths +
 * citations, ready for react-markdown.
 *
 * The maths span protection is a port of the vanilla frontend's
 * extractMath (jeeguru/static/js/markdown.js), the implementation the
 * Phase 0 backend pass verified end to end: markdown parsers know
 * nothing about TeX — left alone they eat the backslashes of \(...\),
 * collapse \\ row breaks inside environments, and pair underscores
 * across separate $...$ spans into <em>. So maths spans are lifted out
 * BEFORE the parser runs and replaced with inert links the renderer
 * swaps back for KaTeX:
 *
 *   maths      → [JEEMATHn](https://jeemath.invalid/n)
 *   citations  → [n](https://cite.invalid/n)   (the 18px pill)
 *
 * The hrefs use reserved .invalid hosts on https because mdast's URL
 * sanitiser strips unknown schemes (a bare jeemath: scheme arrives at
 * the renderer as an empty href). The renderer intercepts both hosts
 * before anything can navigate.
 *
 * Structurally invalid TeX (unbalanced braces, mismatched environments)
 * degrades to a muted code span — never red raw TeX (DESIGN-DIRECTION
 * §7). The trailing PYQ-CHOICE line the model appends is stripped here;
 * the chosen set arrives separately in the SSE `done` event.
 */

export interface MathSpan {
  tex: string
  display: boolean
  /** OCR placeholder tokens (n0, n2, n9) instead of real TeX: shown as
      an honest "unreadable" mark, never typeset. */
  unreadable?: boolean
}

/** A bare `n` + digit run, not part of a command, identifier or subscript,
    is the indexer's lost-symbol placeholder, not maths. */
const OCR_TOKEN = /(?<![A-Za-z\\_^{])n\d{1,2}(?![A-Za-z\d_^}])/

export function texHasOcrTokens(tex: string): boolean {
  return OCR_TOKEN.test(tex)
}

export interface Citation {
  /** 1-based, answer-scoped, in first-appearance order. */
  n: number
  file: string
  page: number
  key: string
}

export interface PreparedAnswer {
  markdown: string
  maths: MathSpan[]
  citations: Citation[]
}

export interface PassageLike {
  file: string
  page: number
  text?: string
}

/** One citation per distinct passage page, in first-appearance order —
 *  the citation list for a passage set when there is no answer text to
 *  extract citations from (the generation-failed fallback renders these
 *  as capsules, exactly like a generated answer's sources). */
export function citationsForPassages(passages: PassageLike[]): Citation[] {
  const citations: Citation[] = []
  const seen = new Set<string>()
  for (const p of passages) {
    const key = `${p.file}|${p.page}`
    if (seen.has(key)) continue
    seen.add(key)
    citations.push({ n: citations.length + 1, file: p.file, page: p.page, key })
  }
  return citations
}

/* ————— TeX structural check (ported) ————— */

export function texLooksValid(tex: string): boolean {
  let depth = 0
  const envs: string[] = []
  for (let j = 0; j < tex.length; j++) {
    const ch = tex[j]
    if (ch === '\\') {
      const m = tex.slice(j).match(/^\\(begin|end)\{([a-zA-Z*]+)\}/)
      if (m) {
        if (m[1] === 'begin') envs.push(m[2])
        else if (envs.pop() !== m[2]) return false
        j += m[0].length - 1
      } else {
        j++ // skip the escaped char
      }
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth < 0) return false
    }
  }
  return depth === 0 && envs.length === 0
}

/* ————— inline $...$ close finder (ported) ————— */

function findInlineDollarClose(t: string, from: number): number {
  // Next unescaped $ that can close an inline span: not preceded by
  // whitespace, not followed by a digit (currency), span non-empty.
  for (let j = from; j < t.length; j++) {
    if (t[j] === '\\') {
      j++
      continue
    }
    if (t[j] !== '$') continue
    const content = t.slice(from, j)
    if (!content || /\s$/.test(content) || /\n\s*\n/.test(content)) return -1
    if (/\d/.test(t[j + 1] || '')) continue
    if (content.includes('$')) return -1
    return j
  }
  return -1
}

/* ————— maths extraction (ported, placeholder → inert link) ————— */

export function extractMath(text: string): {
  text: string
  maths: MathSpan[]
} {
  const maths: MathSpan[] = []
  let out = ''
  let i = 0
  const n = text.length
  const push = (raw: string, display: boolean, end: number) => {
    const inner = raw
      .replace(/^\$\$|^\\\[|^\\\(|^\$/, '')
      .replace(/\$\$$|\\\]$|\\\)$|\$$/, '')
    if (!texLooksValid(inner)) {
      out += '`' + inner.replace(/`/g, '') + '`' // muted code span, never red TeX
      i = end
      return
    }
    maths.push({ tex: inner, display, unreadable: texHasOcrTokens(inner) })
    out += `[JEEMATH${maths.length - 1}](https://jeemath.invalid/${maths.length - 1})`
    i = end
  }
  while (i < n) {
    // fenced code block: a ``` or ~~~ line — copy through the closing fence
    if (
      (i === 0 || text[i - 1] === '\n') &&
      /^( {0,3})(`{3,}|~{3,})/.test(text.slice(i))
    ) {
      const fence = text.slice(i).match(/^( {0,3})(`{3,}|~{3,})[^\n]*(\n|$)/)!
      const marker = fence[2][0]
      const len = fence[2].length
      let j = i + fence[0].length
      let closed = false
      while (j < n) {
        const lineEnd = text.indexOf('\n', j)
        const line = text.slice(j, lineEnd < 0 ? n : lineEnd)
        const m = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/)
        if (m && m[1][0] === marker && m[1].length >= len) {
          j = lineEnd < 0 ? n : lineEnd + 1
          closed = true
          break
        }
        if (lineEnd < 0) {
          j = n
          break
        }
        j = lineEnd + 1
      }
      out += text.slice(i, j)
      i = j
      if (!closed && j >= n) break
      continue
    }
    const ch = text[i]
    // inline code span: a backtick run — copy through the matching run
    if (ch === '`') {
      let run = 1
      while (text[i + run] === '`') run++
      const closer = text.indexOf('`'.repeat(run), i + run)
      if (closer < 0) {
        out += text.slice(i, i + run)
        i += run
        continue
      }
      out += text.slice(i, closer + run)
      i = closer + run
      continue
    }
    const prevBs = i > 0 && text[i - 1] === '\\'
    if (!prevBs && ch === '$' && text[i + 1] === '$') {
      const close = text.indexOf('$$', i + 2)
      if (close > i + 2 && text.slice(i + 2, close).trim()) {
        push(text.slice(i, close + 2), true, close + 2)
        continue
      }
    }
    if (!prevBs && ch === '\\' && (text[i + 1] === '[' || text[i + 1] === '(')) {
      const display = text[i + 1] === '['
      const closer = display ? '\\]' : '\\)'
      const close = text.indexOf(closer, i + 2)
      if (close > i + 2) {
        push(text.slice(i, close + 2), display, close + 2)
        continue
      }
    }
    if (!prevBs && ch === '$' && text[i + 1] !== '$') {
      const next = text[i + 1] || ''
      if (next && !/\s/.test(next)) {
        const close = findInlineDollarClose(text, i + 1)
        if (close > i + 1) {
          push(text.slice(i, close + 1), false, close + 1)
          continue
        }
      }
    }
    out += ch
    i++
  }
  return { text: out, maths }
}

/* ————— PYQ-CHOICE strip ————— */

/** Remove the model's trailing `PYQ-CHOICE: <bank-qid>` control line
 * (complete or partial). The qid is delivered separately as a full bank
 * record in the SSE done event and must never flash in answer prose. */
export function stripPyqChoice(text: string, streaming = false): string {
  let t = text.replace(/^PYQ-CHOICE:.*$/m, '')
  if (streaming) {
    // a half-typed marker on the final line must never flash on screen
    const nl = t.lastIndexOf('\n')
    const tail = nl < 0 ? t : t.slice(nl + 1)
    if (/^PYQ(-CHOICE:?)?\s/.test(tail) || tail === 'PYQ' || tail === 'PYQ-CHOICE') {
      t = nl < 0 ? '' : t.slice(0, nl)
    }
  }
  return t
}

/* ————— streaming safety ————— */

/**
 * While streaming, an unclosed maths opener at the tail would flash raw
 * TeX. Cut the text at the last unclosed opener; the span renders whole
 * once its closing delimiter arrives (DESIGN-DIRECTION §8.4).
 */
export function truncateUnclosedMath(text: string): string {
  // display openers first: an odd count of $$ means one is open
  const dd = text.split('$$').length - 1
  if (dd % 2 === 1) {
    return text.slice(0, text.lastIndexOf('$$'))
  }
  const bracket = text.lastIndexOf('\\[')
  if (bracket >= 0 && text.indexOf('\\]', bracket) < 0) {
    return text.slice(0, bracket)
  }
  const paren = text.lastIndexOf('\\(')
  if (paren >= 0 && text.indexOf('\\)', paren) < 0) {
    return text.slice(0, paren)
  }
  return text
}

/* ————— citations ————— */

const FULL_CITE = /\(([^()]+?\.pdf),\s*p\.(\d{1,4})\)/g
const BARE_CITE = /\(p\.(\d{1,4})\)/g

/**
 * Replace `(file.pdf, p.N)` and bare `(p.N)` references with numbered
 * pill links. A bare page reference belongs to the file most recently
 * named in full; failing that, to a retrieved passage on that page.
 * Unresolvable references are left as plain text — never faked.
 */
export function extractCitations(
  text: string,
  passages: PassageLike[],
): { text: string; citations: Citation[] } {
  const citations: Citation[] = []
  const byKey = new Map<string, Citation>()
  const add = (file: string, page: number): Citation => {
    const key = `${file}|${page}`
    let c = byKey.get(key)
    if (!c) {
      c = { n: citations.length + 1, file, page, key }
      byKey.set(key, c)
      citations.push(c)
    }
    return c
  }
  let lastFile: string | null = null
  let out = text.replace(FULL_CITE, (_m, file: string, page: string) => {
    lastFile = file.trim()
    const c = add(lastFile, parseInt(page, 10))
    return `[${c.n}](https://cite.invalid/${c.n})`
  })
  out = out.replace(BARE_CITE, (m, page: string) => {
    const p = parseInt(page, 10)
    const file =
      lastFile ??
      passages.find((x) => x.page === p)?.file ??
      null
    if (!file) return m
    const c = add(file, p)
    return `[${c.n}](https://cite.invalid/${c.n})`
  })
  return { text: out, citations }
}

/* ————— the full pre-pass ————— */

export function prepareAnswer(
  raw: string,
  passages: PassageLike[],
  opts: { streaming?: boolean } = {},
): PreparedAnswer {
  let t = stripPyqChoice(raw, opts.streaming)
  if (opts.streaming) t = truncateUnclosedMath(t)
  const { text: cited, citations } = extractCitations(t, passages)
  const { text, maths } = extractMath(cited)
  return { markdown: text, maths, citations }
}

/* ————— six-block anatomy: split on ## headings ————— */

export type BlockKind =
  | 'verdict'
  | 'given'
  | 'principle'
  | 'derivation'
  | 'substitution'
  | 'limitations'
  | 'pitfall'
  | 'other'

export interface AnswerSection {
  heading: string | null
  kind: BlockKind
  body: string
}

function classify(heading: string): BlockKind {
  const h = heading.toLowerCase()
  if (/verdict/.test(h)) return 'verdict'
  if (/given|find/.test(h)) return 'given'
  if (/principle/.test(h)) return 'principle'
  if (/derivation|working|solution/.test(h)) return 'derivation'
  if (/substitut|result/.test(h)) return 'substitution'
  if (/limitation/.test(h)) return 'limitations'
  if (/pitfall|pattern|trap|mistake/.test(h)) return 'pitfall'
  return 'other'
}

/**
 * The model writes the anatomy two ways: `## 1. Verdict` headings, or
 * bold lead-in paragraphs (`**Verdict** — …`). Promote the lead-ins of
 * known blocks to headings so both forms get the same anatomy. The
 * promotion is deliberately strict — the label must classify to a
 * known block AND carry the lead-in punctuation (a full stop inside
 * the bold, or an em dash after it) — so an ordinary bold phrase like
 * "**Assumptions used in the derivation**" never becomes a section.
 */
function promoteBoldLeadIns(markdown: string): string {
  return markdown.replace(
    /(^|\n\n)\*\*([^*]{2,44})\*\*(\s*[—–]\s*)?/g,
    (m, pre: string, rawLabel: string, dash?: string) => {
      const label = rawLabel.trim().replace(/\.$/, '')
      const stopInside = rawLabel.trim().endsWith('.')
      if (classify(label) === 'other' || (!stopInside && !dash)) return m
      return `${pre}## ${label}\n\n`
    },
  )
}

export function splitSections(markdown: string): AnswerSection[] {
  const parts = promoteBoldLeadIns(markdown).split(/^##\s+/m)
  const sections: AnswerSection[] = []
  parts.forEach((part, idx) => {
    if (idx === 0) {
      if (part.trim()) {
        sections.push({ heading: null, kind: 'other', body: part.trim() })
      }
      return
    }
    const nl = part.indexOf('\n')
    const rawHeading = (nl < 0 ? part : part.slice(0, nl)).trim()
    const body = (nl < 0 ? '' : part.slice(nl + 1)).trim()
    // headings arrive as "1. Verdict" / "**Verdict**" — normalise both
    const heading = rawHeading
      .replace(/^\d+[.)]\s*/, '')
      .replace(/\*\*/g, '')
      .trim()
    sections.push({ heading, kind: classify(rawHeading), body })
  })
  return sections
}
