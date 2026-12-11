/**
 * GuruRank client: upfront download (with the first-load study
 * map, progress visible — see preloadBrowserData) + on-device
 * rerank of the
 * Candidate A notes pool (see gururankCore.ts for the measured shape).
 *
 * The one rule that shapes everything here: search NEVER waits for
 * GuruRank and never breaks because of it. Search answers as today;
 * only if the model is already downloaded, warmed and fast on this
 * device does the caller fetch the Candidate A top-30 pool and use
 * its re-ordering — every other path is today's hybrid search,
 * silently. No toast, no spinner. (v2 must never run on the old
 * pool: it measured worse there.)
 *
 * Pieces (data-site manifest, same resumable + sha256-checked
 * downloader as the search index, Cache Storage pinned):
 *   gururank-model      Tiny int8 ONNX model   (~4.5 MB)
 *   gururank-tokenizer  tokenizer.json         (~0.7 MB)
 *   gururank-ort-wasm   onnxruntime-web engine (~14.8 MB raw)
 * Content-addressed under idx/gururank/<fingerprint>/, outside the
 * data generation folder, so a data publish never makes students
 * re-download an unchanged model. A piece absent from the manifest
 * means the feature is off — that is also the publish-side kill
 * switch (publish a manifest without the pieces; no app deploy).
 *
 * Kill switches, any one wins:
 *   localStorage 'jeeguru:gururank' = 'off'     (this feature)
 *   localStorage 'jeeguru:browser-data' = 'off' (whole browser layer)
 *   manifest without the pieces                 (publish-side)
 *   weak device / data-saver / 2G               (never downloads)
 *   slow warm-up, or two slow reranks           (off for the session)
 */
import { browserDataEnabled, fetchPieceBytesResumable } from './browserData'
import {
  deviceLooksAble,
  fuseRerank,
  passageText,
  GURURANK_BUDGET_MS,
  type Rerankable,
} from './gururankCore'

export function guruRankEnabled(): boolean {
  try {
    if (localStorage.getItem('jeeguru:gururank') === 'off') return false
  } catch {
    // storage blocked: fall through to the browser-data switch
  }
  return browserDataEnabled()
}

type State = 'idle' | 'loading' | 'ready' | 'off'
let state: State = 'idle'
let worker: Worker | null = null
let rpcId = 0
let busy = false
let slowStrikes = 0
const pending = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void }
>()

/** True only when a rerank can actually run right now. Callers use
 *  this to decide whether fetching the Candidate A pool of 30 is
 *  worth it; when false they fetch exactly what they fetch today. */
export function guruRankReady(): boolean {
  return state === 'ready' && !busy && guruRankEnabled()
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./gururankWorker.ts', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = (ev: MessageEvent) => {
      const { id, ok, result, error } = ev.data as {
        id: number
        ok: boolean
        result: unknown
        error?: string
      }
      const slot = pending.get(id)
      if (!slot) return
      pending.delete(id)
      if (ok) slot.resolve(result)
      else slot.reject(new Error(error ?? 'gururank failed'))
    }
    worker.onerror = () => failSession()
  }
  return worker
}

function rpc<T>(
  method: string,
  args: unknown[],
  transfer: Transferable[] = [],
): Promise<T> {
  const id = ++rpcId
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    getWorker().postMessage({ id, method, args }, transfer)
  })
}

/** Any hard failure: off for this session, hybrid order everywhere.
 *  Not persisted — a new session (or a new model piece) retries. */
function failSession() {
  state = 'off'
  for (const slot of pending.values()) slot.reject(new Error('gururank off'))
  pending.clear()
  worker?.terminate()
  worker = null
}

function deviceAllowsDownload(): boolean {
  const nav = navigator as Navigator & {
    deviceMemory?: number
    connection?: { saveData?: boolean; effectiveType?: string }
  }
  return deviceLooksAble({
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemoryGb: nav.deviceMemory ?? null,
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType ?? null,
  })
}

async function loadAndWarm(): Promise<void> {
  // Sequential on purpose: one resumable download at a time is kinder
  // to a weak connection than three racing, and a tab close mid-way
  // resumes the piece it was on (IndexedDB partials, existing code).
  const model = await fetchPieceBytesResumable('gururank-model')
  const tokenizer = await fetchPieceBytesResumable('gururank-tokenizer')
  const wasm = await fetchPieceBytesResumable('gururank-ort-wasm')
  const toBuf = (b: Uint8Array) =>
    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  const modelBuf = toBuf(model)
  const wasmBuf = toBuf(wasm)
  const { warmMs } = await rpc<{ warmMs: number }>(
    'init',
    [
      {
        model: modelBuf,
        tokenizerText: new TextDecoder().decode(tokenizer),
        wasmBinary: wasmBuf,
      },
    ],
    [modelBuf, wasmBuf],
  )
  // warmMs is one chunk of 5 full-length passages, timed after a
  // throwaway compile run. Six chunks make a pool of 30, so a chunk
  // already near a sixth of the 800 ms budget means this device
  // would blow it on real searches — judge once, here, in idle time,
  // instead of taxing every search. 140 ms leaves headroom for the
  // tokenizer + fusion around the model runs.
  if (warmMs > 140) throw new Error(`gururank warm-up slow: ${warmMs}ms`)
  state = 'ready'
  // Ask the browser not to throw the pieces away under storage
  // pressure. Best effort; refusal changes nothing.
  try {
    void navigator.storage?.persist?.()
  } catch {
    // ignore
  }
}

/**
 * Start loading + warming NOW, no idle delay. Called by the
 * first-load gate right after the upfront download (pieces already
 * on device, so this is cache reads + worker warm-up), and on
 * later loads where everything is cached — the model is ready
 * before the student's first search, never downloading during it.
 * Weak/data-saver devices skip; safe to call repeatedly.
 */
export function startGuruRankNow(): void {
  if (state !== 'idle' || !guruRankEnabled()) return
  if (!deviceAllowsDownload()) return
  state = 'loading'
  loadAndWarm().catch(() => failSession())
}

/**
 * Fallback retry in idle time, called after a successful browser
 * notes search: covers the upfront download having failed, or a
 * student who was on data-saver/2G at first load and moved to
 * Wi-Fi. Acts once per session; never blocks search.
 */
export function scheduleGuruRank(): void {
  if (state !== 'idle' || !guruRankEnabled()) return
  if (!deviceAllowsDownload()) return
  state = 'loading'
  const start = () => {
    if (!guruRankEnabled()) {
      state = 'idle'
      return
    }
    loadAndWarm().catch(() => failSession())
  }
  const ric = (
    window as unknown as {
      requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => void
    }
  ).requestIdleCallback
  if (ric) ric(start, { timeout: 10_000 })
  else setTimeout(start, 3_000)
}

/**
 * Re-order a Candidate A pool (top 30) if — and only if — the model is
 * ready and answers inside the 800 ms budget. Every other path
 * returns the pool untouched: not ready, busy, kill switch, worker
 * error, deadline. Two slow strikes (or one hard error) disable it
 * for the session. Callers slice to k afterwards.
 */
export async function maybeRerank<
  T extends Rerankable & { topic: string; text: string },
>(
  question: string,
  pool: T[],
): Promise<{ hits: T[]; reranked: boolean }> {
  if (!guruRankReady() || pool.length < 2) {
    return { hits: pool, reranked: false }
  }
  busy = true
  const t0 = performance.now()
  try {
    const { scores } = await Promise.race([
      rpc<{ scores: number[]; ms: number }>('score', [
        {
          question,
          passages: pool.map((h) => passageText(h.topic, h.text)),
          deadlineMs: GURURANK_BUDGET_MS,
        },
      ]),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('gururank timeout')),
          GURURANK_BUDGET_MS,
        ),
      ),
    ])
    if (scores.length !== pool.length) throw new Error('gururank bad scores')
    return { hits: fuseRerank(pool, scores), reranked: true }
  } catch {
    // Slow on this device: two strikes and it stops trying for the
    // session. A fast hard error (worker died, bad output) also ends
    // it — retrying a broken worker every search helps nobody. The
    // student still got hybrid order this time, silently.
    if (performance.now() - t0 >= GURURANK_BUDGET_MS * 0.9) {
      slowStrikes++
      if (slowStrikes >= 2) failSession()
    } else {
      failSession()
    }
    return { hits: pool, reranked: false }
  } finally {
    busy = false
  }
}
