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

// The 2026-12-09 screenshot question (JEE Main 2026, 23 Jan morning shift,
// Physics — qid ml8t8nbm): a Match List-I/List-II table whose served stem
// carries a shredded <style> block as escaped text and <br> tags inside its
// four maths spans. The normaliser must drop the stylesheet whole, leave
// every span's TeX intact, and stay idempotent — if any of this regresses,
// the card shows CSS prose or raw code again.
const screenshotStem = "<p>$\\text { Match List - I with List - II. }$&lt;style type=\"text/css\"&gt;</p>\n<p>.tg  {border-collapse:collapse;border-spacing:0;}</p>\n<p>.tg td{border-color:black;border-style:solid;border-width:1px;font-family:Arial, sans-serif;font-size:14px;</p>\n<p>overflow:hidden;padding:10px 5px;word-break:normal;}</p>\n<p>.tg th{border-color:black;border-style:solid;border-width:1px;font-family:Arial, sans-serif;font-size:14px;</p>\n<p>font-weight:normal;overflow:hidden;padding:10px 5px;word-break:normal;}</p>\n<p>.tg .tg-baqh{text-align:center;vertical-align:top}</p>\n<p>&lt;/style&gt;</p>\n<table class=\"tg\"><thead>   <tr>     <th class=\"tg-baqh\" colspan=\"2\">List - I<br>Relation</th>     <th class=\"tg-baqh\" colspan=\"2\">List - II<br>Law</th>   </tr></thead>\n\n<tbody>   <tr>     <td class=\"tg-baqh\">A.</td>     <td class=\"tg-baqh\">$<br>\\oint \\vec{E} \\cdot \\overrightarrow{d l}=-\\frac{d}{d t} \\oint \\vec{B} \\cdot \\overrightarrow{d a}<br>$</td>     <td class=\"tg-baqh\">I.</td>     <td class=\"tg-baqh\">Ampere's circuital law</td>   </tr>   <tr>     <td class=\"tg-baqh\">B.</td>     <td class=\"tg-baqh\">$<br>\\oint \\vec{B} \\cdot \\overrightarrow{d l}=\\mu_0\\left(I+\\epsilon_0 \\frac{d \\phi_E}{d t}\\right)<br>$</td>     <td class=\"tg-baqh\">II.</td>     <td class=\"tg-baqh\">Faraday's laws of electromagnetic induction</td>   </tr>   <tr>     <td class=\"tg-baqh\">C.</td>     <td class=\"tg-baqh\">$<br>\\oint \\vec{E} \\cdot \\overrightarrow{d a}=\\frac{1}{\\epsilon_0} \\int_{\\mathrm{v}} \\rho \\mathrm{dv}<br>$</td>     <td class=\"tg-baqh\">III.</td>     <td class=\"tg-baqh\">Ampere - Maxwell law</td>   </tr>   <tr>     <td class=\"tg-baqh\">D.</td>     <td class=\"tg-baqh\">$<br>\\oint \\vec{B} \\cdot \\overrightarrow{d l}=\\mu_0 I<br>$</td>     <td class=\"tg-baqh\">IV.</td>     <td class=\"tg-baqh\">Gauss's law of electrostatics</td>   </tr>\n\n</tbody></table>\n<p>Choose the correct answer from the options given below :</p>"
const screenshotOnce = normaliseBankText(screenshotStem)
assert.ok(!screenshotOnce.includes('border-collapse'), 'stylesheet CSS leaked into the stem')
assert.ok(!screenshotOnce.includes('<style'), 'style tag leaked into the stem')
assert.ok(!screenshotOnce.includes('&lt;style'), 'escaped style tag leaked into the stem')
assert.equal((screenshotOnce.match(/\$/g) || []).length, 10, 'the five spans must keep their ten delimiters')
for (const tex of [
  '\\oint \\vec{E} \\cdot \\overrightarrow{d l}',
  '\\oint \\vec{B} \\cdot \\overrightarrow{d l}=\\mu_0\\left(I+\\epsilon_0 \\frac{d \\phi_E}{d t}\\right)',
  '\\int_{\\mathrm{v}} \\rho \\mathrm{dv}',
  '\\oint \\vec{B} \\cdot \\overrightarrow{d l}=\\mu_0 I',
]) {
  assert.ok(screenshotOnce.includes(tex), `span TeX altered: ${tex}`)
}
assert.equal(normaliseBankText(screenshotOnce), screenshotOnce, 'normaliseBankText not idempotent on the screenshot stem')

console.log('bank_normalise_test: screenshot-question assertions passed')

// Rendered MathJax pasted into a record (ml89h5wn, 2026-12-10): the blob is
// replaced by the formula its hidden asciimath source carries, and a blob
// with no source is dropped whole — SVG path data can never print as text.
const mjxBlob =
  'from <span class="math-inline "><mathml style="display: none;">$2 dm 3^{}$</mathml>' +
  '<asciimath style="display: none;">2dm^(3)</asciimath>' +
  '<mjx-container class="MathJax" jax="SVG"><svg><path data-c="32" d="M109 429Q82 429"></path></svg></mjx-container></span> to'
assert.equal(normaliseBankText(mjxBlob), 'from $2\\,\\mathrm{dm}^{3}$ to')
assert.equal(
  normaliseBankText('x <mjx-container class="MathJax"><svg><path d="M1 2"></path></svg></mjx-container> y'),
  'x  y',
)
console.log('bank_normalise_test: rendered-MathJax assertions passed')

// Coordination complex half-in-maths (ml7qriem screenshot 2026-12-12):
// bracketed formula + outside scripts wrap into one span.
assert.equal(
  normaliseBankText('CFSE of [Cr($H_{2}$O)_{6}]^{2+} is greater'),
  'CFSE of $[Cr(H_{2}O)_{6}]^{2+}$ is greater',
)
assert.equal(normaliseBankText('[Ag($NH_3$)_{2}]^{+} ions'), '$[Ag(NH_3)_{2}]^{+}$ ions')
assert.equal(normaliseBankText('($CH_3$)_{2}CO'), '$(CH_3)_{2}$CO')
assert.equal(normaliseBankText('[Ni(CN)_{4}]^{-2} is'), '$[Ni(CN)_{4}]^{-2}$ is')
assert.equal(normaliseBankText('[NOCl]_{eq} = 2'), '$[NOCl]_{eq}$ = 2')
assert.equal(normaliseBankText('[see the note]^{2}'), '[see the note]^{2}')
assert.equal(
  normaliseBankText(normaliseBankText('[Cr($H_{2}$O)_{6}]^{2+}')),
  '$[Cr(H_{2}O)_{6}]^{2+}$',
)
console.log('bank_normalise_test: bracket-formula assertions passed')

// Render audit 2026-12-12: prose scripts outside any span (534 questions).
// Audit examples: 1ky7c6up1 (Br_{2}), 1ktfupc62 ((0.246)^{2}),
// skdEHWF8rwAbuzg3 (K_{p}), 1l1p0qwbs ([Co(EDTA)]^{1-}).
assert.equal(normaliseBankText('order Br_{2} < I_{2}'), 'order $Br_{2}$ < $I_{2}$')
assert.equal(normaliseBankText('value (0.246)^{2} mol'), 'value $(0.246)^{2}$ mol')
assert.equal(normaliseBankText('constant K_{p} here'), 'constant $K_{p}$ here')
assert.equal(normaliseBankText('angle 120^{o} done'), 'angle $120^{\\circ}$ done')
assert.equal(normaliseBankText('isotope ^{1}H nucleus'), 'isotope $^{1}H$ nucleus')
assert.equal(normaliseBankText('[Co(EDTA)]^{1-} ion'), '$[Co(EDTA)]^{1-}$ ion')
assert.equal(normaliseBankText('H^{+} and (gof)^{-1}'), '$H^{+}$ and $(gof)^{-1}$')
assert.equal(normaliseBankText('empty ?_{} script'), 'empty ? script')
assert.equal(normaliseBankText('the set {1, 2} and file_name'), 'the set {1, 2} and file_name')
assert.equal(normaliseBankText('[see the note]^{2}'), '[see the note]^{2}')
assert.equal(normaliseBankText('a \\frac{1}{2} b'), 'a $\\frac{1}{2}$ b')
assert.equal(normaliseBankTex('&k;_p=1'), '&k_p=1')
assert.equal(
  normaliseBankText('<picture>&lt;source media="(max-width: 320px)" srcset="https://x/y.webp"&gt;<img src="img/abc.webp"></picture> stem \\(\\)'),
  '<img src="img/abc.webp"> stem ',
)
assert.equal(normaliseBankText('Cl<sup>$-$</sup> ion'), 'Cl<sup>-</sup> ion')
assert.equal(normaliseBankText('value $E=mc^{2}'), 'value $E=mc^{2}$')
assert.equal(normaliseBankText('cost $5 and $10 total'), 'cost $5 and $10 total')
console.log('bank_normalise_test: render-audit assertions passed')
