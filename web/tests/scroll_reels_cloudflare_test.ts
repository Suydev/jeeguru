// Scroll Reels Cloudflare shelf: edited JSON wins, junk/tiny rejected,
// offline falls back cache -> baked seeds.
// Run: node --experimental-strip-types --experimental-loader ./web/tests/alias-hooks.mjs web/tests/scroll_reels_cloudflare_test.ts
import assert from 'node:assert'
import fs from 'node:fs'
import { loadReelCards, parseReelCards, SEED_CARDS } from '../src/lib/scrollFeed.ts'

const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
}
const raw = JSON.parse(fs.readFileSync(new URL('../../browser-data/reels/cards.json', import.meta.url), 'utf8'))
const parsed = parseReelCards(raw)
assert.ok(parsed && parsed.length === SEED_CARDS.length, 'shelf file parses to every seed card')
assert.deepEqual(parsed!.map((c) => c.id), SEED_CARDS.map((c) => c.id), 'same ids, same order')
assert.equal(parseReelCards({ cards: raw.cards.slice(0, 3) }), null, 'near-empty publish rejected')
assert.equal(parseReelCards({ cards: [{ id: 1 }] }), null, 'junk rejected')

const edited = JSON.parse(JSON.stringify(raw)); edited.cards[0].title = 'EDITED ON SHELF'
let url = ''
const fake = (async (u: string) => { url = u; return { ok: true, json: async () => edited } }) as any
assert.equal((await loadReelCards(fake))[0].title, 'EDITED ON SHELF', 'shelf edit wins without deploy')
assert.ok(url.endsWith('/reels/cards.json'), 'fetches the shelf path')
const offline = (async () => { throw new Error('off') }) as any
assert.equal((await loadReelCards(offline))[0].title, 'EDITED ON SHELF', 'offline uses last good cache')
store.clear()
assert.equal((await loadReelCards(offline))[0].id, SEED_CARDS[0].id, 'no cache: baked fallback')
console.log('scroll_reels_cloudflare_test: ok')
