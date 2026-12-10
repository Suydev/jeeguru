import assert from 'node:assert/strict'

import { DATA_BASE, DATA_FALLBACK_BASE, dataUrl, dataUrls } from '../src/lib/dataHost.ts'

// Default (no env flip yet): GitHub Pages is primary and fallback,
// so behaviour is byte-identical to before the Cloudflare prep.
assert.equal(DATA_BASE, 'https://suydev.github.io/jeeguru/')
assert.equal(DATA_FALLBACK_BASE, 'https://suydev.github.io/jeeguru/')
assert.equal(dataUrl('idx/catalog.json'), 'https://suydev.github.io/jeeguru/idx/catalog.json')
assert.equal(dataUrl('/img/00020ece.webp'), 'https://suydev.github.io/jeeguru/img/00020ece.webp')
assert.deepEqual(dataUrls('bank/x.json'), ['https://suydev.github.io/jeeguru/bank/x.json'])

console.log('data_host_test: ok')
