/**
 * One config for where study data comes from (Cloudflare migration prep,
 * 2026-12-10). Every index piece, sheet, question body and figure fetch
 * points through here — no hard-coded data host anywhere else.
 *
 * Today: GitHub Pages is primary. When the Cloudflare Pages copy is
 * proven, set VITE_DATA_BASE_URL to the Cloudflare address in
 * web/.env.production (one line) and GitHub becomes the automatic
 * fallback: fetches try primary first, then fallback, so a host outage
 * never breaks a surface.
 *
 * Optional split hosts exist because Cloudflare's free plan caps one
 * Pages site at 20,000 files and our figure sets alone pass that:
 * img/ and dia/ can each live on their own Pages project via
 * VITE_IMG_BASE_URL / VITE_DIA_BASE_URL. Unset = same host as data.
 * Fallback for a split area is the fallback data host (GitHub carries
 * the whole tree), so splitting never loses the safety net.
 */

const GITHUB_DATA_BASE = 'https://suydev.github.io/jeeguru/'

function cleanBase(value: string | undefined): string | null {
  const v = (value ?? '').trim()
  if (!v) return null
  try {
    const url = new URL(v.replace('{shard}', 'shard'))
    if (url.protocol !== 'https:') return null
    const href = url.href.replace('shard', '{shard}')
    return href.endsWith('/') ? href : href + '/'
  } catch {
    return null
  }
}

function envBase(name: string): string | null {
  try {
    return cleanBase(
      (import.meta as unknown as { env?: Record<string, string> }).env?.[name],
    )
  } catch {
    return null
  }
}

/** Primary data host (Cloudflare once flipped, GitHub until then). */
export const DATA_BASE = envBase('VITE_DATA_BASE_URL') ?? GITHUB_DATA_BASE

/** Fallback data host; GitHub Pages unless explicitly overridden. */
export const DATA_FALLBACK_BASE =
  envBase('VITE_DATA_FALLBACK_URL') ?? GITHUB_DATA_BASE

const IMG_BASE = envBase('VITE_IMG_BASE_URL')
const DIA_BASE = envBase('VITE_DIA_BASE_URL')

function areaBase(path: string): string {
  if (path.startsWith('img/') && IMG_BASE) {
    // img/ alone passes the 20,000-file free cap, so it can shard
    // across two Pages projects: VITE_IMG_BASE_URL may contain
    // {shard}, replaced by 1 or 2 from the figure name's first hex
    // digit (figure names are content hashes, so shards stay even).
    if (IMG_BASE.includes('{shard}')) {
      const first = path.slice(4, 5).toLowerCase()
      const shard = first >= '0' && first <= '7' ? '1' : '2'
      return IMG_BASE.replace('{shard}', shard)
    }
    return IMG_BASE
  }
  if (path.startsWith('dia/') && DIA_BASE) return DIA_BASE
  return DATA_BASE
}

/** Primary URL for a data path like 'idx/catalog.json' or 'img/q1.webp'. */
export function dataUrl(path: string): string {
  const clean = path.replace(/^\//, '')
  return areaBase(clean) + clean
}

/**
 * Every URL to try for a data path, primary first, fallback second,
 * duplicates removed. Fetchers walk this list until one answers.
 */
export function dataUrls(path: string): string[] {
  const clean = path.replace(/^\//, '')
  const urls = [areaBase(clean) + clean, DATA_FALLBACK_BASE + clean]
  return [...new Set(urls)]
}

/** Alternate-house URL for an already-built data URL, or null. */
export function fallbackDataUrl(url: string): string | null {
  const bases = [DATA_BASE, DATA_FALLBACK_BASE, IMG_BASE, DIA_BASE].filter(
    (b): b is string => Boolean(b),
  )
  for (const base of bases) {
    const cleanBase = base.replace('{shard}', '1')
    if (url.startsWith(cleanBase)) {
      const path = url.slice(cleanBase.length)
      const alt = dataUrls(path).find((u) => u !== url)
      if (alt) return alt
    }
  }
  // Shard-2 img host, and any pages.dev/github.io data path.
  const m = url.match(/^https:\/\/[^/]+\/((?:img|dia)\/.+)$/)
  if (m) {
    const alt = dataUrls(m[1]).find((u) => u !== url)
    if (alt) return alt
    return DATA_FALLBACK_BASE + m[1] === url ? null : DATA_FALLBACK_BASE + m[1]
  }
  return null
}
