import assert from 'node:assert/strict'

import { normaliseBankTex, normaliseBankText } from '../src/lib/bankTextNormalise.ts'

// Inverted fractions with empty-group scripts unwrap to the true fraction.
assert.equal(
  normaliseBankTex('\\frac{{}^{2\\mathit{p}}}{{}_{\\frac{\\mathit{a}}{\\sqrt{\\,}}}}'),
  '\\frac{2\\mathit{p}}{\\sqrt{\\mathit{a}}}',
)
assert.equal(
  normaliseBankTex('\\frac{{}^{\\mathit{d}2\\mathit{x}}}{{}_{\\mathit{d}\\mathit{t}2}}+\\mathit{a}\\mathit{x}=0.'),
  '\\frac{\\mathit{d}2\\mathit{x}}{\\mathit{d}\\mathit{t}2}+\\mathit{a}\\mathit{x}=0.',
)
// A square root stored as a fraction over an empty root is restored.
assert.equal(normaliseBankTex('2\\mathit{p}\\frac{\\mathit{a}}{\\sqrt{\\,}}'), '2\\mathit{p}\\sqrt{\\mathit{a}}')
assert.equal(normaliseBankTex('\\frac{\\mathit{g}}{\\sqrt{\\,}}'), '\\sqrt{\\mathit{g}}')
// The mirror storage (empty root as numerator) is the same root.
assert.equal(normaliseBankTex('\\frac{\\sqrt{\\,}}{3}'), '\\sqrt{3}')
assert.equal(normaliseBankTex('\\frac{\\sqrt{\\,}}{2}=1.4'), '\\sqrt{2}=1.4')
assert.equal(normaliseBankTex('\\frac{\\sqrt{3}}{2}'), '\\frac{\\sqrt{3}}{2}')
// Entities the ingest escaped inside maths decode to TeX operators.
assert.equal(
  normaliseBankTex('(\\mathit{a}\\mathit{o}^{2}&gt;\\mathit{g})'),
  '(\\mathit{a}\\mathit{o}^{2}\\gt \\mathit{g})',
)
assert.equal(normaliseBankTex('a &lt; b &amp;&amp; c'), 'a \\lt  b && c')
// A thin space left before a script (stripped base) is tightened away.
assert.equal(normaliseBankTex('\\mathit{y}\\,^{\\prime}'), '\\mathit{y}^{\\prime}')

// Correctly stored maths is never altered.
for (const good of [
  '\\frac{1}{2}mv^{2}',
  '\\sqrt{2gh}',
  'E=mc^{2}',
  '\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}',
  '\\sin\\theta+\\cos\\theta',
  '\\dfrac{a}{\\sqrt{b}}',
  '\\int x\\,dx',
  'x_{1}+x_{2}',
]) {
  assert.equal(normaliseBankTex(good), good, `altered good TeX: ${good}`)
}

// Full-text pass: spans repaired in place, prose untouched, idempotent.
const stem = 'If $\\frac{{}^{2p}}{{}_{a}}$ and $x>0$ then $E=mc^{2}$ holds.'
const once = normaliseBankText(stem)
assert.equal(once, 'If $\\frac{2p}{a}$ and $x>0$ then $E=mc^{2}$ holds.')
assert.equal(normaliseBankText(once), once)
assert.equal(normaliseBankText('$- $2 and $x$'), '−2 and $x$')
assert.equal(normaliseBankText('plain prose, no maths'), 'plain prose, no maths')

console.log('bank_normalise_test: all assertions passed')

// The two questions Suyash screenshotted on the live drill (2026-12-08),
// in their served (post-sanitiser) shapes: structural repair only — the
// Greek letters themselves are restored in the bank data for these two
// records, where the bank's own twin copy proves them.
assert.equal(
  normaliseBankText('If $\\frac{{}^{\\mathit{d}2\\mathit{x}}}{{}_{\\mathit{d}\\mathit{t}2}}+\\mathit{a}\\mathit{x}=0.$ its time period is'),
  'If $\\frac{\\mathit{d}2\\mathit{x}}{\\mathit{d}\\mathit{t}2}+\\mathit{a}\\mathit{x}=0.$ its time period is',
)
assert.equal(
  normaliseBankText('detachment $(\\mathit{a}\\mathit{o}^{2}&gt;\\mathit{g})$'),
  'detachment $(\\mathit{a}\\mathit{o}^{2}\\gt \\mathit{g})$',
)
// Display spans are repaired too, and the pass is idempotent on them.
const disp = '$$\\frac{{}^{x}}{{}_{y}}$$'
assert.equal(normaliseBankText(disp), '$$\\frac{x}{y}$$')
assert.equal(normaliseBankText(normaliseBankText(disp)), '$$\\frac{x}{y}$$')

console.log('bank_normalise_test: named-question assertions passed')

// Scripts the converter left outside their span ($\omega$_{1}) are absorbed
// back in — the JEE Advanced 2015 Paper 1 SHM question Suyash screenshotted
// on 2026-12-08, in its stored shapes (stem clause and option A verbatim).
assert.equal(
  normaliseBankText('angular frequencies $\\\\omega$_{1} and $\\\\omega$_{2} and have total energies $E_{1}$ and $E_{2}$, respectively.'),
  'angular frequencies $\\omega_{1}$ and $\\omega_{2}$ and have total energies $E_{1}$ and $E_{2}$, respectively.',
)
assert.equal(
  normaliseBankText('$E_{1}$$\\\\omega$_{1} = $E_{2}$$\\\\omega$_{2}'),
  '$E_{1} \\omega_{1}$ = $E_{2} \\omega_{2}$',
)
// Superscripts absorb the same way, and absorption is idempotent.
assert.equal(normaliseBankText('either $\\\\omega$ or $\\\\omega$^{2}.'), 'either $\\omega$ or $\\omega^{2}$.')
assert.equal(normaliseBankText('$\\omega_{1}$ and $\\omega^{2}$'), '$\\omega_{1}$ and $\\omega^{2}$')
// A span already ending in a script of the same kind is left alone (absorbing
// would double-script it), and prose braces are never touched.
assert.equal(normaliseBankText('$x_{1}$_{2} and $x^{2}$^{3}'), '$x_{1}$_{2} and $x^{2}$^{3}')
assert.equal(normaliseBankText('the set {1, 2} and $x$ done'), 'the set {1, 2} and $x$ done')

console.log('bank_normalise_test: trailing-script assertions passed')
