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
 * parallel, sections one after another so the earliest sections land
 * first — through the existing /api/tts spoken-script path (the
 * server scriptifies each line, maths included, and the clips are
 * cached on the device by that path). Each clip becomes an object URL
 * in the bundle's clip map, keyed by the exact say text, so the
 * player's own clock times each section's handwriting to that
 * section's real audio: the pen writes while the voice speaks and the
 * section completes when the voice completes.
 *
 * A clip that fails is simply absent — the player plays that line
 * caption-only, exactly as it does for any unvoiced line today.
 */

const sessionClips = new Map<string, Promise<string | null>>()

function clipUrlFor(say: string): Promise<string | null> {
  let pending = sessionClips.get(say)
  if (!pending) {
    pending = fetchClipForSay(say).then((blob) =>
      blob ? URL.createObjectURL(blob) : null,
    )
    sessionClips.set(say, pending)
  }
  return pending
}

/** Prefetch every say's clip for the given languages, section by
 *  section. Resolves with the clip map for the player bundle; says
 *  whose clips failed are absent from it. */
export async function prefetchWalkClips(
  walk: InteractiveSolutionWalkData,
  langs: Array<'en' | 'hi'>,
): Promise<QisClips> {
  const out: QisClips = {}
  for (const lang of langs) {
    const map: Record<string, string> = {}
    out[lang] = map
    for (const section of walkSections(walk, lang)) {
      const urls = await Promise.all(section.says.map((say) => clipUrlFor(say)))
      section.says.forEach((say, i) => {
        const url = urls[i]
        if (url) map[say] = url
      })
    }
  }
  return out
}
