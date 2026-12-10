import assert from 'node:assert/strict'

import {
  boardText,
  questionWithTable,
  sanitiseQuestionHtml,
  walkSections,
  walkSayTexts,
} from '../src/components/qis/lessonAdapter.ts'

// Run: node --no-warnings tests/walk_table_voice_test.ts
//
// Regression tests for the match-table walk feature (260ca2f) and the
// board-text cleaner it added:
//
// 1) TABLE-VOICE — a match-the-lists question's closing clauses (the
//    lines AFTER the table, e.g. "Choose the correct answer…") are
//    spoken by the lesson (makeLesson) but were never in walkSections,
//    so the voice prefetch never fetched their clips and they played
//    caption-only (silent). Every line the lesson speaks must be one
//    the prefetch covers.
// 2) SANITISE — the table HTML rides into the question panel through
//    dangerouslySetInnerHTML, so the sanitiser is the only barrier
//    between bank HTML and script running in the app's origin. It
//    stripped double-quoted event handlers only: a single-quoted
//    handler, a javascript: link, or an iframe rode through.
// 2b) SANITISE, audit part C: the old pattern-stripper's known holes —
// unquoted handlers, entity/space-smuggled schemes, foreign-content
// tags (svg/math), srcset/formaction-style attributes — all closed by
// the allowlist, while honest table wording survives untouched.
{
  const dirty =
    '<table><tr><td onclick=alert(1)>onward=5</td>' +
    '<td><a href="java&#115;cript:alert(2)">x</a></td>' +
    '<td><a href=" javascript:alert(3)">y</a></td>' +
    '<td><svg><animate onbegin=alert(4)></animate></svg></td>' +
    '<td><math><mtext><script>alert(5)</script></mtext></math></td>' +
    '<td colspan="2" style="color:red" id="z">wide</td>' +
    '<td><img src=x onerror=alert(6)></td>' +
    '<td><a href="https://example.com/ok">ok</a></td></tr></table>'
  const clean = sanitiseQuestionHtml(dirty)
  for (const bad of [/onclick/i, /onbegin/i, /onerror/i, /javascript:/i, /<svg/i, /<math/i, /<script/i, /style=/i, /id=/i]) {
    assert.ok(!bad.test(clean), `${bad} survived: ${clean}`)
  }
  assert.ok(clean.includes('onward=5'), `cell wording eaten: ${clean}`)
  assert.ok(clean.includes('colspan="2"'), `honest colspan lost: ${clean}`)
  assert.ok(clean.includes('href="https://example.com/ok"'), `honest link lost: ${clean}`)
}

// 3) BOARD-MATH — boardText rewrote mu_0/epsilon_0 even inside text
//    that already carried $…$ maths, turning valid `$\mu_0$` into the
//    mangled `$\$\mu_0$$`. Formulae already written stay untouched;
//    only bare words are converted.

const TABLE_HTML =
  '<p>Match List I with List II.</p>' +
  '<table><tr><td>List I</td><td>List II</td></tr>' +
  '<tr><td>(A) Capacitance</td><td>(I) farad</td></tr></table>' +
  '<p>Choose the correct answer from the options given below:</p>'

function tableWalk(): Record<string, unknown> {
  return {
    walkId: 'w-table',
    question: 'Match List I with List II.',
    questionHtml: TABLE_HTML,
    opening: { intro: 'Let us match the lists.' },
    reading: { lines: [] },
    steps: [
      {
        id: 's1',
        title: 'Decide A',
        lines: [{
          id: 's1l1', role: 'derivation', text: 'A is capacitance',
          narration: 'A is capacitance.',
        }],
      },
    ],
    notes: { answer: 'A-I', method: 'Match each entry.', keyFormula: '', keyPoints: [] },
    ending: { confidencePrompt: 'How sure are you now?' },
  }
}

// 1) TABLE-VOICE: every spoken line is prefetched.
{
  const table = questionWithTable(TABLE_HTML)
  assert.ok(table, 'table question recognised')
  assert.ok(
    table.clauses.some((c) => /Choose the correct answer/.test(c)),
    'tail clause present in the lesson clauses',
  )
  const walk = tableWalk()
  const spoken = walkSayTexts(walk as never, 'en')
  const covered = new Set(walkSections(walk as never, 'en').flatMap((s) => s.says))
  const missing = spoken.filter((say) => !covered.has(say))
  assert.deepEqual(missing, [], `spoken lines missing from the voice prefetch: ${missing}`)
}

// 2) SANITISE: handlers (either quoting), javascript: links, iframes.
{
  const dirty =
    '<table><tr><td onclick="alert(1)">a</td>' +
    '<td onclick=\'alert(2)\'>b</td>' +
    '<td><a href="javascript:alert(3)">c</a></td>' +
    '<td><iframe src="https://evil.example/"></iframe></td>' +
    '<td><img src="img/q1.png" onerror="alert(4)"></td></tr></table>'
  const clean = sanitiseQuestionHtml(dirty)
  assert.ok(!/onclick/i.test(clean), `single/double-quoted handler survived: ${clean}`)
  assert.ok(!/onerror/i.test(clean), `onerror survived: ${clean}`)
  assert.ok(!/javascript:/i.test(clean), `javascript: link survived: ${clean}`)
  assert.ok(!/<iframe/i.test(clean), `iframe survived: ${clean}`)
  // And the table itself still renders, with its figure repointed.
  assert.ok(/<table/i.test(clean), 'table removed')
  assert.ok(
    clean.includes('src="https://suydev.github.io/jeeguru/img/q1.png"'),
    `bank figure not repointed: ${clean}`,
  )
}

// 2b) SANITISE, audit part C: the old pattern-stripper's known holes —
// unquoted handlers, entity/space-smuggled schemes, foreign-content
// tags (svg/math), srcset/formaction-style attributes — all closed by
// the allowlist, while honest table wording survives untouched.
{
  const dirty =
    '<table><tr><td onclick=alert(1)>onward=5</td>' +
    '<td><a href="java&#115;cript:alert(2)">x</a></td>' +
    '<td><a href=" javascript:alert(3)">y</a></td>' +
    '<td><svg><animate onbegin=alert(4)></animate></svg></td>' +
    '<td><math><mtext><script>alert(5)</script></mtext></math></td>' +
    '<td colspan="2" style="color:red" id="z">wide</td>' +
    '<td><img src=x onerror=alert(6)></td>' +
    '<td><a href="https://example.com/ok">ok</a></td></tr></table>'
  const clean = sanitiseQuestionHtml(dirty)
  for (const bad of [/onclick/i, /onbegin/i, /onerror/i, /javascript:/i, /<svg/i, /<math/i, /<script/i, /style=/i, /id=/i]) {
    assert.ok(!bad.test(clean), `${bad} survived: ${clean}`)
  }
  assert.ok(clean.includes('onward=5'), `cell wording eaten: ${clean}`)
  assert.ok(clean.includes('colspan="2"'), `honest colspan lost: ${clean}`)
  assert.ok(clean.includes('href="https://example.com/ok"'), `honest link lost: ${clean}`)
}

// 3) BOARD-MATH: existing $…$ maths untouched, bare words converted.
{
  assert.equal(
    boardText('The flux $\\mu_0$ through the loop is zero.'),
    'The flux $\\mu_0$ through the loop is zero.',
    'already-written maths must not be rewritten',
  )
  assert.equal(
    boardText('The flux $$\\mu_0$$ through the loop is zero.'),
    'The flux $$\\mu_0$$ through the loop is zero.',
    'display maths must not be rewritten',
  )
  assert.equal(
    boardText('mu0 times epsilon0'),
    '$\\mu_0$ times $\\epsilon_0$',
    'bare spelled symbols are still converted',
  )
  assert.equal(
    boardText('mu0 and $\\mu_0$ agree'),
    '$\\mu_0$ and $\\mu_0$ agree',
    'bare words convert while neighbouring maths stays put',
  )
}

console.log('walk_table_voice_test: ok')
