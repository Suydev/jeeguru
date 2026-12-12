/**
 * sheetText — how a concept-sheet string is decomposed for rendering:
 * highlighter marks first, then $...$ maths inside each chunk.
 *
 * The mark pass must never cut a maths span in half. It used to: marks are
 * matched on the raw string, so a mark whose text sits inside a formula
 * ("4.186" inside $1\ \mathrm{cal} = 4.186\ \mathrm{J}$) split the span
 * across two chunks, neither chunk held a complete $...$ pair, and the
 * student read the raw TeX (Suyash's 2026-12-10 Heat sheet screenshot).
 * Here a mark range that touches a maths span grows to cover the whole
 * span — the highlight lands on the full formula, which is what the mark
 * meant — so every chunk boundary falls outside maths.
 */

export interface SheetSegment {
  /** Plain text, or a maths span's TeX without its $ delimiters. */
  text: string
  marked: boolean
  math: boolean
}

interface Range { start: number; end: number; marked: boolean }

/** Maths spans, delimiters included in the range. Display $$...$$ is
 *  matched first: pairing single dollars naively across a $$ span pairs
 *  its second $ with the next span's opener and derails every span after
 *  it (the Surface Energy sheet carries one such span). */
function mathsSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = []
  const re = /\$\$[\s\S]+?\$\$|\$[^$]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) spans.push({ start: m.index, end: m.index + m[0].length })
  return spans
}

/** Mark ranges, in order, with any range that touches a maths span grown
 *  to the span's edges (and overlaps merged). */
function markRanges(text: string, marks: string[]): { start: number; end: number }[] {
  const usable = marks.filter((m) => m && text.includes(m))
  const ranges: { start: number; end: number }[] = []
  let rest = text
  let offset = 0
  while (rest) {
    let at = -1
    let hit = ''
    for (const m of usable) {
      const i = rest.indexOf(m)
      if (i >= 0 && (at < 0 || i < at)) { at = i; hit = m }
    }
    if (at < 0) break
    ranges.push({ start: offset + at, end: offset + at + hit.length })
    offset += at + hit.length
    rest = rest.slice(at + hit.length)
  }
  if (!ranges.length) return ranges
  const spans = mathsSpans(text)
  const grown = ranges.map((r) => {
    let { start, end } = r
    for (const s of spans) {
      if (start < s.end && end > s.start) {
        start = Math.min(start, s.start)
        end = Math.max(end, s.end)
      }
    }
    return { start, end }
  })
  grown.sort((a, b) => a.start - b.start)
  const merged: { start: number; end: number }[] = []
  for (const r of grown) {
    const last = merged[merged.length - 1]
    if (last && r.start < last.end) last.end = Math.max(last.end, r.end)
    else merged.push({ ...r })
  }
  return merged
}

/** The full decomposition of a sheet string: marked/unmarked chunks, each
 *  split into maths spans and plain text. Rendering walks this list; the
 *  render gate asserts no plain segment carries raw TeX. */
export function sheetSegments(text: string, marks: string[] = []): SheetSegment[] {
  const ranges: Range[] = []
  let pos = 0
  for (const r of markRanges(text, marks)) {
    if (r.start > pos) ranges.push({ start: pos, end: r.start, marked: false })
    ranges.push({ start: r.start, end: r.end, marked: true })
    pos = r.end
  }
  if (pos < text.length) ranges.push({ start: pos, end: text.length, marked: false })
  if (!ranges.length && text) ranges.push({ start: 0, end: text.length, marked: false })

  const out: SheetSegment[] = []
  for (const r of ranges) {
    const chunk = text.slice(r.start, r.end)
    for (const part of chunk.split(/(\$\$[\s\S]+?\$\$|\$[^$]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g)) {
      if (!part) continue
      if (part.startsWith('$$') && part.endsWith('$$') && part.length >= 4) {
        out.push({ text: part.slice(2, -2), marked: r.marked, math: true })
      } else if (part.startsWith('$') && part.endsWith('$') && part.length >= 3) {
        out.push({ text: part.slice(1, -1), marked: r.marked, math: true })
      } else if (
        (part.startsWith('\\(') && part.endsWith('\\)')) ||
        (part.startsWith('\\[') && part.endsWith('\\]'))
      ) {
        out.push({ text: part.slice(2, -2), marked: r.marked, math: true })
      } else {
        out.push({ text: part, marked: r.marked, math: false })
      }
    }
  }
  return out
}
