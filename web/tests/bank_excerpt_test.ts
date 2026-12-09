import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { stripBankCodeBlocks } from '../src/lib/bankTextNormalise.ts'

// The excerpt-side pin for the raw-CSS bug (Suyash's Notebook screenshot,
// 2026-12-10): a match-list stem whose old stem_text carried a TableGenerator
// <style> block as prose. fixtures/style_stem.json holds that stem_text
// exactly as the pre-fix ingest produced it for qid jaoe38c1lsf1p9jn
// (JEE Main 2024, 29 Jan Morning, Electromagnetic Induction).
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/style_stem.json', import.meta.url), 'utf8'),
) as { qid: string; poisonedStemText: string }
const poisoned = fixture.poisonedStemText
assert.ok(poisoned.includes('border-collapse'), 'fixture must carry the CSS')

// Clean-then-slice (the creation path in notebookMeta / ReviseConcept /
// deckStore): the whole closed block goes, the question text stays.
const cleaned = stripBankCodeBlocks(poisoned)
assert.ok(!cleaned.includes('border-collapse'), 'CSS body survived cleaning')
assert.ok(!cleaned.includes('<style'), 'style tag survived cleaning')
assert.ok(cleaned.startsWith('Match List I with List II'))
assert.ok(cleaned.includes("Gauss' law"), 'table text must survive as text')
assert.ok(cleaned.includes('Choose the correct answer'))

// Slice-then-clean (the stored-preview heal in notebookStore): Suyash's card
// was the 280-char slice, which cuts the CSS mid-block with no closing tag —
// the unclosed opener must still be removed, leaving the question line.
const healed = stripBankCodeBlocks(poisoned.slice(0, 280))
assert.equal(healed.trim(), 'Match List I with List II')

// Escaped closed form (what the old display sanitizer emitted into stem_html).
assert.equal(
  stripBankCodeBlocks('Intro &lt;style type="text/css"&gt;.tg{color:red}&lt;/style&gt; outro'),
  'Intro  outro',
)
// Script blocks are code too, in both forms.
assert.equal(stripBankCodeBlocks('A<script>alert(1)</script>B'), 'AB')
assert.equal(stripBankCodeBlocks('A&lt;script&gt;alert(1)&lt;/script&gt;B'), 'AB')
// An unclosed script opener is cut through the end, like the style case.
assert.equal(stripBankCodeBlocks('Keep this<script src="x'), 'Keep this')

// Ordinary question text is never touched: maths inequalities, the word
// "style" in prose, and TeX all pass through byte-identical.
for (const good of [
  'If $x<1$ and $a<b$ then style of reasoning matters.',
  'Match List I with List II',
  'A scripting style is used in the laboratory.',
]) {
  assert.equal(stripBankCodeBlocks(good), good, `altered clean text: ${good}`)
}
assert.equal(stripBankCodeBlocks(''), '')

console.log('bank_excerpt_test: PASS')
