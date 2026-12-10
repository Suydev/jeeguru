import assert from 'node:assert/strict'

import { safeExternalUrl } from '../src/lib/safeUrl.ts'

// Run: node --no-warnings tests/safe_url_test.ts
// The href/src gate for addresses that came from model markdown or
// web-search results (security audit 2026-12-10, part C).

assert.equal(safeExternalUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1')
assert.equal(safeExternalUrl('http://example.com'), 'http://example.com')
assert.equal(safeExternalUrl('mailto:teacher@example.com'), 'mailto:teacher@example.com')
assert.equal(safeExternalUrl('mailto:teacher@example.com', 'image'), null)
assert.equal(safeExternalUrl('/privacy'), '/privacy')
assert.equal(safeExternalUrl('#section'), '#section')

for (const bad of [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  '  javascript:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  '\u0001javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'file:///etc/passwd',
  '//evil.example/x',
  '',
  null,
  undefined,
]) {
  assert.equal(safeExternalUrl(bad as string), null, `must refuse: ${String(bad)}`)
  assert.equal(safeExternalUrl(bad as string, 'image'), null, `image must refuse: ${String(bad)}`)
}

console.log('safe_url_test: ok')
