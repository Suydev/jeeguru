import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { prepareAnswer, texLooksValid } from '../src/lib/answerPipeline.ts'
import {
  closeCutSpans,
  plainExcerpt,
  richExcerpt,
  texToReadableText,
} from '../src/lib/bankTextNormalise.ts'
import { sheetSegments } from '../src/lib/sheetText.ts'
import { repairTex } from '../src/lib/texRepair.ts'

// Maths-rendering gate, second front (2026-12-10): the concept-sheet leak
// Suyash screenshotted — a Heat sheet paragraph printing the raw source
// "$1\ \mathrm{cal} = 4.186\ \mathrm{J}$" — plus every surface the app-wide
// sweep catalogued. Pins:
//   1. the exact screenshot segment + its highlighter marks, through the
//      sheet decomposition the dialog now renders from;
//   2. a $$...$$ display span inside a sheet paragraph (Surface Energy);
//   3. the FULL stored sheet corpus: no plain segment may carry raw TeX,
//      every maths segment must be structurally valid after repair;
//   4. repairTex on the bank's real KaTeX-crashing span shapes;
//   5. the excerpt helpers: plain previews read maths out, rich excerpts
//      never cut a span in half;
//   6. a chat answer carrying both pinned shapes through prepareAnswer.
// KaTeX itself is checked when web/node_modules is installed (the browser
// layer of check_question_render.py needs it too); the structural checks
// run everywhere.

let katex: { renderToString: (tex: string, opts: object) => string } | null = null
try {
  katex = (await import('../node_modules/katex/dist/katex.mjs')).default
} catch {
  console.log('sheet_render_test: katex not installed — structural checks only')
}
const MACROS = {
  '\\matrix': '\\begin{matrix}#1\\end{matrix}',
  '\\cr': '\\\\',
  '\\hfill': '',
}
function renders(tex: string, display = false): boolean {
  const repaired = repairTex(tex, display)
  if (!texLooksValid(repaired)) return false
  if (!katex) return true
  try {
    katex.renderToString(repaired, { throwOnError: true, displayMode: display, macros: MACROS })
    return true
  } catch {
    return false
  }
}

const CMD_SIG = /\\(mathrm|frac|times|Delta|int|left|right|sqrt|omega|phi|pi|mu|rho|vec|alpha|beta|theta|cdot|le|ge|infty|sum|prod|partial|hat|bar|text)/
function assertNoRawPlain(owner: string, text: string, marks: string[] = []) {
  for (const seg of sheetSegments(text, marks)) {
    if (seg.math) {
      assert.ok(renders(seg.text), `${owner}: maths segment does not render: ${seg.text.slice(0, 80)}`)
    } else {
      assert.ok(!seg.text.includes('$'), `${owner}: raw $ in plain segment: ${seg.text.slice(0, 80)}`)
      assert.ok(!CMD_SIG.test(seg.text), `${owner}: raw TeX command in plain segment: ${seg.text.slice(0, 80)}`)
    }
  }
}

/* 1 — the screenshot pin: Heat and Thermodynamics, Calorimetry sheet. The
 * mark "4.186" sits inside the last maths span; the old renderer split the
 * paragraph at the marks first and the span's two halves printed raw. */
const CALORIE_TEXT =
  'One calorie is defined precisely: the amount of heat needed to increase the temperature of $1\\ \\mathrm{g}$ of water from $14.5^\\circ\\mathrm{C}$ to $15.5^\\circ\\mathrm{C}$ at a pressure of $1\\ \\mathrm{atm}$, and $1\\ \\mathrm{cal} = 4.186\\ \\mathrm{J}$.'
const CALORIE_MARKS = ['One calorie', '4.186']
{
  const segs = sheetSegments(CALORIE_TEXT, CALORIE_MARKS)
  const calorie = segs.find((s) => s.math && s.text.includes('4.186'))
  assert.ok(calorie, 'the calorie span survives as ONE maths segment')
  assert.equal(calorie.text, '1\\ \\mathrm{cal} = 4.186\\ \\mathrm{J}')
  assert.equal(calorie.marked, true, 'the highlight lands on the whole formula')
  assertNoRawPlain('calorie pin', CALORIE_TEXT, CALORIE_MARKS)
}

/* 2 — a $$...$$ span inside a paragraph must not derail the spans after it. */
{
  const text =
    'one drop of radius $R$ split into $n$ equal droplets gives $$r = R/n^{1/3}$$ — and the total area grows, so $\\Delta U = T \\times (\\text{final area} - \\text{initial area}) > 0$; the worked example gains $36\\pi T R^2$ of area factor.'
  const segs = sheetSegments(text, ['$$r = R/n^{1/3}$$'])
  const maths = segs.filter((s) => s.math).map((s) => s.text)
  assert.deepEqual(maths, [
    'R',
    'n',
    'r = R/n^{1/3}',
    '\\Delta U = T \\times (\\text{final area} - \\text{initial area}) > 0',
    '36\\pi T R^2',
  ])
  assertNoRawPlain('display-span pin', text, ['$$r = R/n^{1/3}$$'])
}

/* 3 — the full stored sheet corpus, every field RichText renders. */
{
  const here = path.dirname(fileURLToPath(import.meta.url))
  const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
  let fields = 0
  const walk = (owner: string, e: Record<string, unknown>) => {
    const check = (label: string, text: unknown, marks: string[] = []) => {
      if (typeof text !== 'string' || !text) return
      fields++
      assert.ok(!CTRL.test(text), `${owner} ${label}: control character in stored text`)
      assertNoRawPlain(`${owner} ${label}`, text, marks)
    }
    for (const c of (e.core as { text: string; marks?: string[] }[]) || []) check('core', c.text, c.marks || [])
    for (const c of (e.concepts as { text: string; marks?: string[] }[]) || []) check('concepts', c.text, c.marks || [])
    for (const f of (e.formulas as { label: string; tex: string }[]) || []) {
      check('formula label', f.label)
      assert.ok(renders(f.tex, true), `${owner}: formula does not render: ${f.tex.slice(0, 80)}`)
    }
    for (const s of (e.symbols as { meaning: string }[]) || []) check('symbol meaning', s.meaning)
    for (const p of (e.patterns as { pattern: string; move: string }[]) || []) {
      check('pattern', p.pattern)
      check('move', p.move)
    }
    for (const r of (e.remember as string[]) || []) check('remember', r)
    const callout = e.callout as { title: string; lines: string[] } | undefined
    if (callout) {
      check('callout title', callout.title)
      for (const l of callout.lines) check('callout line', l)
    }
    for (const t of (e.topics as Record<string, unknown>[]) || []) walk(`${owner}::${t.name}`, t)
  }
  for (const file of ['concept_notes.json', 'concept_topics.json', 'concept_links.json']) {
    const data = JSON.parse(readFileSync(path.join(here, '../../jeeguru', file), 'utf8'))
    for (const [key, entry] of Object.entries(data)) walk(`${file}:${key}`, entry as Record<string, unknown>)
  }
  assert.ok(fields > 5000, `corpus scan covered ${fields} fields`)
  console.log(`sheet corpus: ${fields} fields clean`)
}

/* 4 — repairTex on the bank's real KaTeX-crashing shapes (sweep counts:
 * \buildrel ~300 occurrences, \tag 32, equation environments 11, plain-TeX
 * debris ~40, doubled scripts ~50, bare % ~8). */
{
  const buildrel = '{(CH)_3}C - Br\\buildrel {{H_2}O} \\over \\longrightarrow {(CH)_3}C - OH'
  assert.ok(repairTex(buildrel).includes('\\overset'), 'buildrel becomes overset')
  assert.ok(renders(buildrel), 'buildrel span renders after repair')
  assert.ok(renders('x^{2}^{}'), 'doubled script renders after repair')
  assert.ok(renders('t_{75%}'), 'bare % renders after repair')
  assert.ok(renders('E = mc^2 \\tag{1}'), 'inline tag renders after repair')
  assert.ok(
    renders('\\begin{equation} E = mc^2 \\end{equation}'),
    'inline equation environment renders after repair',
  )
  assert.ok(renders('a\t' + 'ext{kg}'), 'JSON-eaten \\text renders after repair')
  assert.ok(renders('{\\left( {\\sqrt 3 + \\root 8 \\of 5 } \\right)^{256}}'), '\\root n \\of x renders after repair')
  assert.ok(renders('k^{\\ext{th}}'), 't-eaten \\text renders after repair')
  assert.ok(renders('2\\textsuperscript{nd}'), '\\textsuperscript renders after repair')
  assert.ok(renders('v = \\sqrt {{{2c} \\over m}} \\times {t^{{\\frac{1}{2}}}}\\(\\n\\n\\){{dx} \\over {dt}}'), 'span with stranded \\( \\) renders after repair')
  assert.equal(repairTex('\\raise'), '', 'a lone debris fragment becomes empty')
  // Identity on healthy spans — a repair that touches good TeX is a bug.
  for (const good of ['\\frac{1}{2}', '\\Delta H - T\\Delta S', 'e^{-x}', '\\sqrt{2}', '\\left( \\frac{a}{b} \\right)', 'x^{2}'])
    assert.equal(repairTex(good), good, `repairTex must not touch: ${good}`)
}

/* 5 — excerpts: previews read maths out; rich excerpts never cut a span. */
{
  const stem =
    'The enthalpy change $\\Delta H = -393\\ \\mathrm{kJ\\,mol^{-1}}$ when $\\mathrm{CO_2}$ forms from $\\mathrm{C} + \\mathrm{O_2}$ is measured directly.'
  const plain = plainExcerpt(stem, 280)
  assert.ok(!plain.includes('\\') && !plain.includes('$'), `plain preview carries no TeX: ${plain}`)
  assert.ok(plain.includes('Δ'), 'plain preview reads the symbol out')
  assert.equal(texToReadableText('\\frac{1}{2}'), '1/2')
  assert.equal(texToReadableText('O_{2}'), 'O₂')
  assert.equal(texToReadableText('x^{2}'), 'x²')

  const padded = 'x'.repeat(290) + '$\\Delta H = -393$' + 'y'.repeat(60)
  const rich = richExcerpt(padded, 300)
  assert.equal((rich.match(/\$/g) || []).length % 2, 0, 'rich excerpt never leaves an open span')
  assert.equal(closeCutSpans('abc $\\Delta H = -393'), 'abc')
}

/* 6 — a chat answer carrying both pinned shapes through the real pipeline. */
{
  const answer =
    'Heat is measured in calories: $1\\ \\mathrm{cal} = 4.186\\ \\mathrm{J}$. The reaction ${(CH)_3}C - Br\\buildrel {{H_2}O} \\over \\longrightarrow {(CH)_3}C - OH$ proceeds in water.'
  const prepared = prepareAnswer(answer, [])
  assert.equal(prepared.maths.length, 2, 'both spans lift out')
  for (const s of prepared.maths) assert.ok(renders(s.tex), `answer span renders: ${s.tex.slice(0, 60)}`)
  assert.ok(!prepared.markdown.includes('$'), 'no raw $ left in answer prose')
}

console.log('sheet_render_test: PASS')
