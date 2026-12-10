import type { InteractiveSolutionWalkData } from '@/components/solution/types'
import { walkSections, type QisClips } from '@/components/qis/lessonAdapter'
import { fetchClipForSay } from '@/lib/tts'

/**
 * The walk's voice, chunked per board section and fetched in parallel.
 *
 * The walk's spoken script is split into the same sections the board
 * writes (opening, reading, one per step, detours, ending — see
 * walkSections in the lesson adapter). When the walk loads, every
 * section's clips are requested together — inside a section in
 * parallel, sections through a small pool so the earliest sections
 * land first without waiting for each other — through the existing
 * /api/tts spoken-script path (the server scriptifies each line,
 * maths included, and the clips are cached on the device by that
 * path). Each clip becomes an object URL in the bundle's clip map,
 * keyed by the exact say text, so the player's own clock times each
 * section's handwriting to that section's real audio: the pen writes
 * while the voice speaks and the section completes when the voice
 * completes.
 *
 * Both languages are fetched concurrently: a language toggle mid-walk
 * must find its clips already in the bundle (a clips object applied
 * after the player mounts would rebuild it and restart the walk).
 * Says shared between languages (a walk with no separate Hindi
 * narration reuses the same strings) are fetched once — sessionClips
 * dedupes by exact text.
 *
 * A clip that fails is simply absent — the player plays that line
 * caption-only, exactly as it does for any unvoiced line today. A
 * failed clip is NOT remembered: its session entry is dropped when it
 * resolves empty, so a later walk (or a replay) can fetch it again
 * instead of inheriting one transient failure for the whole page
 * session.
 */

const sessionClips = new Map<string, Promise<string | null>>()

function clipUrlFor(say: string): Promise<string | null> {
  let pending = sessionClips.get(say)
  if (!pending) {
    pending = fetchClipForSay(say).then((blob) => {
      const url = blob ? URL.createObjectURL(blob) : null
      if (!url) sessionClips.delete(say)
      return url
    })
    sessionClips.set(say, pending)
  }
  return pending
}

/** How many sections fetch at once per language. Sections are pulled
 *  in play order, so the opening sections still land first; the pool
 *  only removes the dead time of waiting for a whole section before
 *  starting the next. */
const SECTION_POOL = 3

async function prefetchLanguage(
  walk: InteractiveSolutionWalkData,
  lang: 'en' | 'hi',
): Promise<Record<string, string>> {
  const map: Record<string, string> = {}
  const sections = walkSections(walk, lang)
  let next = 0
  const worker = async () => {
    while (next < sections.length) {
      const section = sections[next]
      next += 1
      const urls = await Promise.all(section.says.map((say) => clipUrlFor(say)))
      section.says.forEach((say, i) => {
        const url = urls[i]
        if (url) map[say] = url
      })
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(SECTION_POOL, sections.length) }, () => worker()),
  )
  return map
}

/** Prefetch every say's clip for the given languages. Resolves with
 *  the clip map for the player bundle; says whose clips failed are
 *  absent from it. */
export async function prefetchWalkClips(
  walk: InteractiveSolutionWalkData,
  langs: Array<'en' | 'hi'>,
): Promise<QisClips> {
  const out: QisClips = {}
  await Promise.all(langs.map(async (lang) => {
    out[lang] = await prefetchLanguage(walk, lang)
  }))
  return out
}
