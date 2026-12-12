/**
 * GuruRank worker: runs the Tiny model on the student's device.
 *
 * A SEPARATE worker from searchWorker.ts on purpose: model scoring
 * is heavy CPU work; if it ever stalls, search itself must stay
 * fast. The main thread talks to it with the same tiny RPC shape
 * browserSearch.ts already uses ({id, method, args} -> {id, ok, ...}).
 *
 * Model contract (Tiny V1, as measured 2026-12-11):
 *   inputs  input_ids + attention_mask (+ token_type_ids if present)
 *           int64 [batch, seq], seq capped at 192 tokens
 *   output  logits [batch, 1]; score = last column, higher = better
 *   tokenizer.json, BERT WordPiece uncased (gururankCore.ts)
 *
 * onnxruntime-web is pinned EXACT in package.json and imported only
 * here, dynamically, with the extern-wasm build (vite.config.ts
 * resolve condition), so Vite emits it as a lazy chunk first view
 * never downloads and no .wasm lands in the Vercel bundle. The big
 * engine .wasm is a data-site piece, downloaded resumably with
 * checksum by gururank.ts and handed here as bytes (wasmBinary) —
 * ORT fetches nothing itself. The small .mjs glue stays a
 * same-origin bundle asset because the CSP (script-src 'self')
 * would block a blob: module; only its URL string rides this chunk,
 * the glue file itself loads when the model first initialises.
 * One thread only: multi-thread WASM needs COOP/COEP headers the
 * site does not send (they can break sign-in popups/embeds).
 */
import glueUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import {
  makeWordPieceTokenizer,
  GURURANK_CHUNK,
  GURURANK_MAX_TOKENS,
  GURURANK_POOL,
  type WordPieceTokenizer,
} from './gururankCore'

type Ort = typeof import('onnxruntime-web/wasm')
type Session = Awaited<ReturnType<Ort['InferenceSession']['create']>>

let ort: Ort | null = null
let session: Session | null = null
let tokenizer: WordPieceTokenizer | null = null

async function init(args: {
  model: ArrayBuffer
  tokenizerText: string
  wasmBinary: ArrayBuffer
}): Promise<{ warmMs: number }> {
  tokenizer = makeWordPieceTokenizer(JSON.parse(args.tokenizerText))
  ort = await import('onnxruntime-web/wasm')
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = args.wasmBinary
  ort.env.wasm.wasmPaths = { mjs: glueUrl }
  session = await ort.InferenceSession.create(new Uint8Array(args.model), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  // Warm-up, in idle time: a throwaway run pays the engine compile
  // cost, then one timed chunk of 5 full-length passages judges the
  // device (the client disables GuruRank for the session if that
  // chunk is already slow — see gururank.ts).
  await scoreBatch('warm up', ['warm up passage'])
  const dummy =
    'friction force opposes relative motion between two surfaces in ' +
    'contact and depends on the normal reaction and the nature of ' +
    'the surfaces. '.repeat(8)
  const t0 = performance.now()
  await scoreBatch('what is friction', Array<string>(GURURANK_CHUNK).fill(dummy))
  return { warmMs: performance.now() - t0 }
}

async function scoreBatch(
  question: string,
  passages: string[],
): Promise<number[]> {
  if (!ort || !session || !tokenizer) {
    throw new Error('gururank not initialised')
  }
  // Hard safety caps, whatever the caller sends (Suyash,
  // 2026-12-13): a model's full context window (e.g. Ettin's
  // 8,192) must never reach the device. Text is cut BEFORE
  // tokenising so a huge paste cannot stall even this worker,
  // and the pair cap is asserted, not trusted. Measured shape is
  // untouched: real passages arrive at topic + text[:1000].
  const safeQuestion = question.slice(0, 1_000)
  const encoded = passages
    .slice(0, GURURANK_POOL)
    .map((p) => tokenizer!.encodePair(safeQuestion, p.slice(0, 2_000)))
  const seq = Math.min(
    GURURANK_MAX_TOKENS,
    Math.max(...encoded.map((e) => e.inputIds.length)),
  )
  const batch = encoded.length
  const ids = new BigInt64Array(batch * seq)
  const mask = new BigInt64Array(batch * seq)
  const types = new BigInt64Array(batch * seq)
  encoded.forEach((e, row) => {
    e.inputIds.slice(0, seq).forEach((id, col) => {
      ids[row * seq + col] = BigInt(id)
      mask[row * seq + col] = 1n
      types[row * seq + col] = BigInt(e.tokenTypeIds[col])
    })
  })
  const dims = [batch, seq]
  const feeds: Record<string, InstanceType<Ort['Tensor']>> = {
    input_ids: new ort.Tensor('int64', ids, dims),
    attention_mask: new ort.Tensor('int64', mask, dims),
  }
  if (session.inputNames.includes('token_type_ids')) {
    feeds.token_type_ids = new ort.Tensor('int64', types, dims)
  }
  const out = await session.run(feeds)
  const first = out[session.outputNames[0]]
  const data = first.data as Float32Array
  const cols = data.length / batch
  if (!Number.isInteger(cols) || cols < 1) {
    throw new Error(`gururank: unexpected output size ${data.length}`)
  }
  // Score = last column, exactly as the measurement read it
  // (logits reshaped [batch, -1], column -1).
  return encoded.map((_, i) => data[i * cols + (cols - 1)])
}

/** Score the whole pool in chunks; give up past the deadline so a
 *  slow device falls back to hybrid order instead of answering late. */
async function score(args: {
  question: string
  passages: string[]
  deadlineMs: number
}): Promise<{ scores: number[]; ms: number }> {
  const t0 = performance.now()
  const scores: number[] = []
  for (let i = 0; i < args.passages.length; i += GURURANK_CHUNK) {
    if (performance.now() - t0 > args.deadlineMs) {
      throw new Error('gururank deadline')
    }
    scores.push(
      ...(await scoreBatch(
        args.question,
        args.passages.slice(i, i + GURURANK_CHUNK),
      )),
    )
  }
  return { scores, ms: performance.now() - t0 }
}

interface RpcMessage {
  id: number
  method: string
  args: unknown[]
}

self.onmessage = async (ev: MessageEvent<RpcMessage>) => {
  const { id, method, args } = ev.data
  try {
    let result: unknown
    if (method === 'init') result = await init(args[0] as never)
    else if (method === 'score') result = await score(args[0] as never)
    else throw new Error(`unknown gururank method ${method}`)
    ;(self as unknown as Worker).postMessage({ id, ok: true, result })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
