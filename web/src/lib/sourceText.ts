/**
 * Extraction debris that is not content: the teacher's footer, channel
 * URLs and the diagram-path annotations the indexer appends to a page.
 * Stripped wherever page text is shown to the student (cards, search,
 * practice). The backend text itself is never rewritten.
 */
const EXTRACTION_DEBRIS: RegExp[] = [
  /AMBARISH\s+SIR/gi,
  /https?:\/\/\S*youtube\.com\/\S*/gi,
  /YOUTUBE\.COM\/@\S+/gi,
  /@ambarishphysics/gi,
  /@thephysicsshelter/gi,
  /For More Material Join:\s*@\S+/gi,
  /\[diagram on page [^\]]+\]/gi,
]

export function stripExtractionDebris(text: string): string {
  let out = text
  for (const rx of EXTRACTION_DEBRIS) out = out.replace(rx, ' ')
  return out
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/\n\s+/g, '\n')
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
