import assert from 'node:assert/strict'

import { prepareAnswer, texLooksValid } from '../src/lib/answerPipeline.ts'

// Pinned question-rendering fixtures: the exact post-HTML-strip markdown
// that QuestionText feeds prepareAnswer for the worst real bank records —
// generated from the records' served stem_html (pyq_bank.sanitize_display_html)
// so the strings below are the bank's own shapes, not hand-typed copies.
//
//   ml8t8nbm  JEE Main 2026 EM Waves match-the-column — Suyash's 2026-12-09
//             screenshot: stem arrived cut off with raw maths on screen.
//   ml8t8kw6  JEE Main 2026 Maths — brace-leak span in the stored record.
//   mnswhuku  JEE Main 2026 Units & Measurements — <style> block, table and
//             <br> inside maths spans.
//   ml8t8m0n  JEE Main 2026 Chemistry Biomolecules — <style> block + table.
//   ml7qknyw  JEE Main 2026 Chemistry — prose stem, image-only options.
//   mnsik6vv  JEE Main 2026 Chemistry — long table stem that spilled at
//             phone width before the .tex-inline containment.
//   mnsik6f1  JEE Main 2026 Rotational Motion — Suyash's 2026-12-10
//             screenshot: its maths typeset fine all along; what hung
//             was every inline formula's baseline (the .tex-inline
//             scroll box) plus a 'Formula lint flagged' banner on a
//             question whose flagged shape (\mathrm{s}^2) is valid TeX.
//
// For every fixture: all maths must lift out as structurally valid spans
// and NO raw TeX signature (backslash command, stray $, placeholder) may
// remain in the prose — raw code in prose is exactly what the student saw.
// The end-to-end pin (real QuestionText in a browser, incl. HTML stripping
// and KaTeX) is check_question_render.py + render_audit.py.
const FIXTURES: Record<string, { markdown: string; spans: number }> = {
  "ml8t8nbm": {
    "markdown": "\\(\\text { Match List - I with List - II. }\\)\n\nList - I\nRelation List - II\nLaw \n\nA. \\(\n\\oint \\vec{E} \\cdot \\overrightarrow{d l}=-\\frac{d}{d t} \\oint \\vec{B} \\cdot \\overrightarrow{d a}\n\\) I. Ampere's circuital law B. \\(\n\\oint \\vec{B} \\cdot \\overrightarrow{d l}=\\mu_0\\left(I+\\epsilon_0 \\frac{d \\phi_E}{d t}\\right)\n\\) II. Faraday's laws of electromagnetic induction C. \\(\n\\oint \\vec{E} \\cdot \\overrightarrow{d a}=\\frac{1}{\\epsilon_0} \\int_{\\mathrm{v}} \\rho \\mathrm{dv}\n\\) III. Ampere - Maxwell law D. \\(\n\\oint \\vec{B} \\cdot \\overrightarrow{d l}=\\mu_0 I\n\\) IV. Gauss's law of electrostatics \n\n\n\nChoose the correct answer from the options given below :",
    "spans": 5
  },
  "ml8t8kw6": {
    "markdown": "The area of the region \\(\\mathrm{A}=\\left\\{(x, y): 4 x^2+y^2 \\leqslant 8\\right.\\) and \\(\\left.y^2 \\leqslant 4 x\\right\\}\\) is:",
    "spans": 2
  },
  "mnswhuku": {
    "markdown": "\\(\\text { Match the LIST-I with LIST-II }\\)\n\n\nList - I\nList - II\n\n\nA. Planck's constant I. \\(\n\\mathrm{ML}^2 \\mathrm{~T}^{-2}\n\\) B. Stopping potential II. \\(\n\\mathrm{T}^{-1}\n\\) C. Work function III. \\(\n\\mathrm{ML}^2 \\mathrm{~T}^{-1}\n\\) D. Threshold frequency IV. \\(\n\\mathrm{ML}^2 \\mathrm{~T}^{-3} \\mathrm{~A}^{-1}\n\\) \n\n\n\n\n\nChoose the correct answer from the options given below:",
    "spans": 5
  },
  "ml8t8m0n": {
    "markdown": "\\(\\text { Match List - I with List - II. }\\)\n\n\nList - I\nReaction of Glucose with List - II\nProduct formed \n\nA. Hydroxylamine I. Gluconic acid B. \\(\\mathrm{Br}_2\\) water II. Glucose pentacetate C. Excess acetic anhydride III. Saccharic acid D. Concentrated \\(\\mathrm{HNO}_3\\) IV. Glucoxime \n\n\n\n\n\nChoose the correct answer from the options given below :",
    "spans": 3
  },
  "ml7qknyw": {
    "markdown": "For a closed circuit Daniell cell, which of the following plots is the accurate one at a given temperature?",
    "spans": 0
  },
  "mnsik6vv": {
    "markdown": "\\(\\text { Match List - I with List - II. }\\)\n\n\nList - I\nMass of substance List - II\nNumber of atoms \n\nA. 1.8 mg water I. \\(\n2 \\times 10^{-4} \\times \\mathrm{N}_{\\mathrm{A}}\n\\) B. 9.8 mg sulphuric acid II. \\(\n1.5 \\times 10^{-4} \\times \\mathrm{N}_{\\mathrm{A}}\n\\) C. 1.8 mg carbon III. \\(\n3 \\times 10^{-4} \\times \\mathrm{N}_{\\mathrm{A}}\n\\) D. 5.85 mg salt \\((\\mathrm{NaCl})\\) IV. \\(\n7 \\times 10^{-4} \\times \\mathrm{N}_{\\mathrm{A}}\n\\) \n\n\n\n\\(\\text { Choose the correct answer from the options given below : }\\)",
    "spans": 7
  },
  "mnsik6f1": {
    "markdown": "A solid cylinder having radius \\(R\\) and length \\(L\\) is slipping on a rough horizontal plane. At time \\(t=0\\) the cylinder has a translational velocity \\(v_{\\mathrm{o}}=49 \\mathrm{~m} / \\mathrm{s}\\), perpendicular to its axis and a rotational velocity \\(v_{\\mathrm{o}} / 4 R\\) about the centre. The time taken by the cylinder to start rolling is \\(\\_\\_\\_\\_\\) seconds. (coefficient of kinetic friction \\(\\mu_K=0.25\\) and \\(g=9.8 \\mathrm{~m} / \\mathrm{s}^2\\) )",
    "spans": 8
  }
}

const RAW_SIGNATURE = /(\\[A-Za-z]{2,}|\$|JEEMATH|jeemath\.invalid|cite\.invalid)/
const PLACEHOLDER = /\[JEEMATH\d+\]\(https:\/\/jeemath\.invalid\/\d+\)/g

for (const [qid, fixture] of Object.entries(FIXTURES)) {
  const prepared = prepareAnswer(fixture.markdown, [])
  assert.equal(
    prepared.maths.length,
    fixture.spans,
    `${qid}: expected ${fixture.spans} maths spans, got ${prepared.maths.length}`,
  )
  for (const span of prepared.maths) {
    assert.ok(texLooksValid(span.tex), `${qid}: invalid TeX span extracted: ${span.tex}`)
    assert.ok(!span.unreadable, `${qid}: span flagged unreadable: ${span.tex}`)
  }
  const prose = prepared.markdown.replace(PLACEHOLDER, '')
  assert.ok(
    !RAW_SIGNATURE.test(prose),
    `${qid}: raw TeX signature left in prose: ${prose.slice(0, 200)}`,
  )
}

console.log('question_render_test: all pinned fixtures passed')

// Render audit 2026-12-12 additions.
{
  const { convertBankHtml } = await import('../src/lib/bankTextNormalise.ts')
  const { texHasOcrTokens, recoverDelimiters } = await import('../src/lib/answerPipeline.ts')
  const { repairTex } = await import('../src/lib/texRepair.ts')
  const md = convertBankHtml(
    '<table><tr><th>List I</th><th>List II</th></tr>' +
      '<tr><td>(A) $x_{1}$</td><td>(P) Nucleophilic</td></tr>' +
      '<tr><td>(B) <img src="img/fig1.webp"></td><td>(Q) Electrophilic</td></tr></table>',
    (ref: string) => 'https://data/' + ref,
  )
  assert.ok(md.includes('| List I | List II |'), 'table header row kept')
  assert.ok(md.includes('| --- | --- |'), 'table separator kept')
  assert.ok(md.includes('(P) Nucleophilic'), 'table cell kept')
  assert.ok(md.includes('![Question figure](https://data/img/fig1.webp)'), 'figure cell kept')
  const prep = prepareAnswer(md, [])
  assert.equal(prep.maths.length, 1, 'maths inside a table cell lifts out')
  assert.ok(convertBankHtml('<ul><li>one</li><li>two</li></ul>', (r: string) => r).includes('- one'))
  assert.ok(convertBankHtml('<img src="img/opt1.webp">', (r: string) => 'https://data/' + r).includes('opt1.webp'))
  assert.equal(texHasOcrTokens('\\propto n1/2'), false)
  assert.equal(texHasOcrTokens('A+6\\ell n3=8'), false)
  assert.equal(texHasOcrTokens('x = n0 + 1'), true)
  assert.equal(recoverDelimiters('value $E=mc^{2}'), 'value $E=mc^{2}$')
  assert.equal(recoverDelimiters('cost $5 and $10'), 'cost $5 and $10')
  const broken = prepareAnswer('half is $\\frac{1}{2$ done', [])
  assert.ok(!broken.markdown.includes('`'), 'broken TeX is not a code span')
  assert.ok(repairTex('\\buildrel \\text{Zymase} \\over \\longrightarrow').includes('\\overset'))
  assert.equal(repairTex('$F$'), 'F')
  assert.equal(repairTex('\x0crac{nR}{V}'), '\\frac{nR}{V}')
  assert.equal(repairTex('\x07lpha'), '\\alpha')
  console.log('question_render_test: render-audit assertions passed')
}
