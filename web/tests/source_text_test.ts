import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { citationsForPassages } from '../src/lib/answerPipeline.ts'
import { stripExtractionDebris } from '../src/lib/sourceText.ts'

// Regression tests for the generation-failed fallback display.
//
// When answer generation fails (or no teacher is configured, or the
// answer is still being written), the chat shows the retrieved
// passages under the honest heading "Retrieved passages, not a
// generated answer". That list used to render big cards with the raw
// passage text — which leaked the notes author's name and YouTube /
// channel links that every other surface strips (Suyash's standing
// rule, 2026-12-07). The fallback now renders the same small citation
// capsules as a generated answer's sources: one capsule per page,
// showing only the short page label, tap opens the scanned page.
//
// 1) The shared strip still removes the debris (every other surface
//    depends on it).
const rawPassage =
  'The friction force acts opposite to motion. AMBARISH SIR ' +
  'Watch: https://www.youtube.com/watch?v=abc123 For More Material Join: ' +
  '@thephysicsshelter YOUTUBE.COM/@AMBARISHPHYSICS [diagram on page 4] ' +
  'Normal reaction N = mg cos theta.'

const shown = stripExtractionDebris(rawPassage)
assert.ok(!/ambarish/i.test(shown), shown)
assert.ok(!/youtube/i.test(shown), shown)
assert.ok(!/thephysicsshelter/i.test(shown), shown)
assert.ok(!/diagram on page/i.test(shown), shown)
assert.ok(shown.includes('friction force acts opposite to motion'), shown)
assert.ok(shown.includes('Normal reaction N = mg cos theta'), shown)

// 2) The fallback's citation list: one citation per distinct page, in
//    first-appearance order, keyed exactly like answer citations —
//    built from passages whose text carries the debris. The capsules
//    render only file + page, so the debris in the text can never
//    reach the screen through this list.
const passages = [
  { file: '32 SCREW GAUGE MICROMETER NOTES T24J1-min.pdf', page: 3, text: rawPassage },
  { file: '32 SCREW GAUGE MICROMETER NOTES T24J1-min.pdf', page: 3, text: 'same page again' },
  { file: '32 SCREW GAUGE MICROMETER NOTES T24J1-min.pdf', page: 7, text: rawPassage },
  { file: '11 FRICTION NOTES T25J1-min.pdf', page: 2, text: rawPassage },
]
const citations = citationsForPassages(passages)
assert.equal(citations.length, 3)
assert.deepEqual(
  citations.map((c) => [c.n, c.file, c.page, c.key]),
  [
    [1, passages[0].file, 3, `${passages[0].file}|3`],
    [2, passages[0].file, 7, `${passages[0].file}|7`],
    [3, passages[3].file, 2, `${passages[3].file}|2`],
  ],
)
for (const c of citations) {
  assert.ok(!/ambarish|youtube/i.test(`${c.file} ${c.key}`), c.key)
}
assert.deepEqual(citationsForPassages([]), [])

// 3) The component contract: PassagesOnly renders the capsules and
//    renders no passage text anywhere (the exact regression was the
//    big-card list dumping p.text), and the old "see all in sources"
//    second surface is gone — the capsule row is the whole list.
const exchange = readFileSync(
  new URL('../src/components/shell/Exchange.tsx', import.meta.url),
  'utf8',
)
const start = exchange.indexOf('function PassagesOnly')
assert.ok(start >= 0, 'PassagesOnly not found in Exchange.tsx')
const nextFn = exchange.indexOf('\nfunction ', start + 1)
const body = exchange.slice(start, nextFn === -1 ? undefined : nextFn)
assert.ok(
  body.includes('CitationCapsules'),
  'PassagesOnly must render CitationCapsules',
)
assert.ok(
  body.includes('citationsForPassages(passages)'),
  'PassagesOnly must build its citations from the passages',
)
assert.ok(
  !body.includes('p.text'),
  'PassagesOnly must not render passage text',
)
assert.ok(
  !exchange.includes('See all passages in sources'),
  'the fallback must not keep a second sources surface',
)

// 4) The page viewer's pinned excerpt: opening a page from a citation
//    capsule shows the cited passage under the scan ("Look for this on
//    the page"). That excerpt is the same raw passage text, and the
//    viewer used to render it unstripped — the author's name and the
//    channel links printed inside the viewer. The viewer now derives
//    its one excerpt value through the shared strip; that value feeds
//    both the excerpt box and the page bookmark.
const viewer = readFileSync(
  new URL('../src/components/shell/PageViewer.tsx', import.meta.url),
  'utf8',
)
assert.ok(
  viewer.includes("from '@/lib/sourceText'") &&
    viewer.includes('stripExtractionDebris'),
  'PageViewer must use the shared strip helper',
)
assert.ok(
  viewer.includes('stripExtractionDebris(target.excerpt ??'),
  'PageViewer must strip the excerpt where it is derived',
)
assert.ok(
  !viewer.includes('target.excerpt?.trim()'),
  'PageViewer must not keep the raw unstripped excerpt derivation',
)
const viewerExcerpt = stripExtractionDebris(rawPassage)
assert.ok(!/ambarish/i.test(viewerExcerpt), viewerExcerpt)
assert.ok(!/youtube/i.test(viewerExcerpt), viewerExcerpt)
assert.ok(
  viewerExcerpt.includes('friction force acts opposite to motion'),
  viewerExcerpt,
)

console.log('source_text_test: ok')
