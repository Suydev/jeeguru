/**
 * Extraction debris that is not content: the teacher's YouTube header
 * block (AMBARISH SIR + channel URLs), the trailing channel footer, an
 * OCR watermark line, and the diagram-path annotations the indexer
 * appends to a page. Stripped wherever page text is shown to the student
 * (source cards, citation previews, fallback passages, search). The
 * stored backend text is never rewritten.
 *
 * The header/footer rule is LINE-BASED on purpose (strip-header round):
 * a whole line is debris only when, trimmed, it is EXACTLY one of the
 * known boilerplate forms. That removes every `AMBARISH SIR`, every
 * `youtube.com/@handle` channel line and the `AMBARISHORIGINAL`
 * watermark, while leaving genuine prose that merely mentions "youtube"
 * inside a sentence (e.g. "Proof on my other / youtube / channel")
 * untouched — those are the teacher's words, not debris.
 */

/** A line is boilerplate when, trimmed, it is exactly one of these. */
function isDebrisLine(line: string): boolean {
  const t = line.trim()
  if (t === '') return false
  const upper = t.toUpperCase()
  if (upper === 'AMBARISH SIR') return true
  if (upper === 'AMBARISHORIGINAL') return true
  // A channel URL and nothing else: scheme optional, www optional,
  // trailing slash optional. `youtube.com/@ambarishphysics`,
  // `https://www.youtube.com/@thephysicsshelter`,
  // `YOUTUBE.COM/@THEPHYSICSSHELTER` all match; a sentence that merely
  // contains the word youtube, or a bare `www.youtube.com` with no
  // `/@handle`, does not.
  if (/^(?:https?:\/\/)?(?:www\.)?youtube\.com\/@[\w.-]+\/?$/i.test(t)) return true
  return false
}

/** Inline debris that is not a whole line of its own. */
const INLINE_DEBRIS: RegExp[] = [
  /For More Material Join:\s*@\S+/gi,
  /\[diagram on page [^\]]+\]/gi,
]

/**
 * Display copy of a passage: boilerplate header/footer/watermark lines
 * removed, leading blank lines dropped, inline annotations removed.
 * Content newlines are preserved so a card can wrap naturally.
 */
export function stripExtractionDebris(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const kept = lines.filter((l) => !isDebrisLine(l))
  // Drop leading blank lines so the card starts at the first real content.
  while (kept.length && kept[0].trim() === '') kept.shift()
  let out = kept.join('\n')
  for (const rx of INLINE_DEBRIS) out = out.replace(rx, ' ')
  return out
    .replace(/[ \t]+/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n +/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Compact one-line form plus an honest readability verdict (D3). */
export function readableSource(text: string): { text: string; unclear: boolean } {
  const compact = stripExtractionDebris(text).replace(/\s+/g, ' ').trim()
  const letters = (compact.match(/[A-Za-z0-9]/g) ?? []).length
  const unclear =
    compact.length < 40 || letters / Math.max(compact.length, 1) < 0.35
  return { text: compact, unclear }
}
