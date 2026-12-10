/**
 * GuruRank real-model smoke (manual, not CI): scores fixed pairs with
 * the actual Tiny model through onnxruntime-web's WASM engine exactly
 * as the browser worker does (wasmBinary bytes + same-origin glue,
 * one thread), and times a pool of 20.
 *
 * Run from web/ after npm ci:
 *   node --experimental-strip-types tests/gururank_smoke.mjs <model-dir>
 * <model-dir> holds model_quantized.onnx + tokenizer.json (the
 * publish pieces). Exits non-zero if the relevant passage does not
 * outscore the irrelevant one.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const modelDir = process.argv[2]
if (!modelDir) {
  console.error('usage: gururank_smoke.mjs <model-dir>')
  process.exit(2)
}
const here = dirname(fileURLToPath(import.meta.url))
const core = await import(join(here, '../src/lib/gururankCore.ts'))
const ortDist = join(here, '../node_modules/onnxruntime-web/dist')
const ort = await import(join(ortDist, 'ort.wasm.min.mjs'))

const tokenizer = core.makeWordPieceTokenizer(
  JSON.parse(readFileSync(join(modelDir, 'tokenizer.json'), 'utf8')),
)
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmBinary = readFileSync(
  join(ortDist, 'ort-wasm-simd-threaded.wasm'),
)
ort.env.wasm.wasmPaths = { mjs: join(ortDist, 'ort-wasm-simd-threaded.mjs') }

const t0 = Date.now()
const session = await ort.InferenceSession.create(
  readFileSync(join(modelDir, 'model_quantized.onnx')),
  { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
)
console.log(
  `session ${Date.now() - t0}ms inputs=${session.inputNames} outputs=${session.outputNames}`,
)

async function scoreBatch(question, passages) {
  const encoded = passages.map((p) => tokenizer.encodePair(question, p))
  const seq = Math.max(...encoded.map((e) => e.inputIds.length))
  const batch = passages.length
  const ids = new BigInt64Array(batch * seq)
  const mask = new BigInt64Array(batch * seq)
  const types = new BigInt64Array(batch * seq)
  encoded.forEach((e, row) =>
    e.inputIds.forEach((id, col) => {
      ids[row * seq + col] = BigInt(id)
      mask[row * seq + col] = 1n
      types[row * seq + col] = BigInt(e.tokenTypeIds[col])
    }),
  )
  const feeds = {
    input_ids: new ort.Tensor('int64', ids, [batch, seq]),
    attention_mask: new ort.Tensor('int64', mask, [batch, seq]),
  }
  if (session.inputNames.includes('token_type_ids')) {
    feeds.token_type_ids = new ort.Tensor('int64', types, [batch, seq])
  }
  const out = await session.run(feeds)
  const data = out[session.outputNames[0]].data
  const cols = data.length / batch
  return passages.map((_, i) => data[i * cols + (cols - 1)])
}

const question = 'what is friction force'
const good =
  'Friction. Friction opposes relative motion between surfaces in ' +
  'contact. Static friction adjusts up to mu_s times the normal ' +
  'reaction; kinetic friction is mu_k N.'
const bad =
  'Optics. Refraction of light through a prism causes deviation ' +
  'depending on refractive index and angle of incidence.'
const [goodScore, badScore] = await scoreBatch(question, [good, bad])
console.log(`relevant=${goodScore.toFixed(3)} irrelevant=${badScore.toFixed(3)}`)
if (!(goodScore > badScore)) {
  console.error('SMOKE FAILED: relevant passage did not outscore irrelevant')
  process.exit(1)
}

const pool = Array.from({ length: 20 }, (_, i) =>
  i % 2 ? `${bad} ${i}` : `${good} ${i}`,
)
await scoreBatch(question, pool.slice(0, 5)) // warm
const t1 = Date.now()
const scores = []
for (let i = 0; i < 20; i += 5) {
  scores.push(...(await scoreBatch(question, pool.slice(i, i + 5))))
}
console.log(`pool20 single-thread ${Date.now() - t1}ms (budget 800ms)`)
console.log('gururank smoke: passed')
