import type { ExchangeData } from '@/lib/exchange'

/**
 * Addendum 3 — "Download as PDF" for a past chat. A real PDF file written
 * here with the base-14 Helvetica fonts every reader ships, so there is no
 * print dialog and no new dependency. Text is the chat as stored: the
 * question, the shown answer variant and the cited sources. Characters
 * outside WinAnsi (Devanagari, most math symbols) are written as '?'
 * rather than silently dropped.
 */

const PAGE_W = 595.28 // A4
const PAGE_H = 841.89
const MARGIN = 48
const BODY = 10.5
const META = 8.5
const TITLE = 15
const HEAD = 12
const LEAD = 1.4

/** Approximate Helvetica advance per glyph (em). Good enough to wrap. */
const NARROW = /[ijl.,:;'!|f\[\]()tI1 ]/
const WIDE = /[mwMW@%—]/
function width(text: string, size: number, bold = false): number {
  let w = 0
  for (const ch of text) {
    w += NARROW.test(ch) ? 0.3 : WIDE.test(ch) ? 0.84 : bold ? 0.58 : 0.54
  }
  return w * size
}

const WINANSI: Record<string, number> = {
  '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135,
  'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145,
  '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152,
  '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159,
}

function encode(text: string): string {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 63
    let byte: number
    if (cp < 128) byte = cp
    else if (cp >= 160 && cp <= 255) byte = cp
    else if (ch in WINANSI) byte = WINANSI[ch]
    else byte = 63 // '?'
    if (byte === 40 || byte === 41 || byte === 92) out += `\\${ch}`
    else if (byte < 32 || byte > 126) out += `\\${byte.toString(8).padStart(3, '0')}`
    else out += String.fromCharCode(byte)
  }
  return out
}

/** Light markdown strip: the PDF is prose, not a renderer. */
function plain(md: string): string[] {
  return md
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*\n?/g, ''))
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|\W)\*(?!\s)(.+?)\*(?=\W|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\r/g, '')
    .split('\n')
}

function wrap(line: string, size: number, maxW: number, bold = false): string[] {
  if (line.trim() === '') return ['']
  const words = line.split(/\s+/)
  const out: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (width(next, size, bold) <= maxW || !cur) cur = next
    else {
      out.push(cur)
      cur = w
    }
  }
  if (cur) out.push(cur)
  return out
}

interface Run {
  text: string
  size: number
  bold: boolean
  gapBefore?: number
}

class Doc {
  pages: string[][] = []
  y = PAGE_H - MARGIN
  cur: string[] = []
  private readonly maxW = PAGE_W - MARGIN * 2

  constructor() {
    this.newPage()
  }

  newPage() {
    this.cur = []
    this.pages.push(this.cur)
    this.y = PAGE_H - MARGIN
  }

  text(run: Run) {
    const lh = run.size * LEAD
    if (run.gapBefore) this.y -= run.gapBefore
    for (const raw of plain(run.text)) {
      for (const line of wrap(raw, run.size, this.maxW, run.bold)) {
        if (this.y - lh < MARGIN) this.newPage()
        this.y -= lh
        this.cur.push(
          `BT /${run.bold ? 'F2' : 'F1'} ${run.size} Tf ${MARGIN} ${this.y.toFixed(2)} Td (${encode(line)}) Tj ET`,
        )
      }
    }
  }

  rule() {
    if (this.y - 10 < MARGIN) this.newPage()
    this.y -= 6
    this.cur.push(
      `0.75 G ${MARGIN} ${this.y.toFixed(2)} m ${(PAGE_W - MARGIN).toFixed(2)} ${this.y.toFixed(2)} l S`,
    )
    this.y -= 4
  }

  footer(title: string) {
    this.pages.forEach((page, i) => {
      const label = `${title}  ·  jeerag  ·  page ${i + 1} of ${this.pages.length}`
      page.push(
        `BT /F1 ${META} Tf 0.45 g ${MARGIN} ${(MARGIN / 2).toFixed(2)} Td (${encode(label)}) Tj ET`,
      )
    })
  }

  serialise(): Uint8Array {
    const objects: string[] = []
    const add = (body: string) => {
      objects.push(body)
      return objects.length
    }
    const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
    const pagesId = objects.length + 1 + this.pages.length * 2
    const pageIds: number[] = []
    for (const page of this.pages) {
      const stream = page.join('\n')
      const contentId = add(`<< /Length ${byteLength(stream)} >>\nstream\n${stream}\nendstream`)
      pageIds.push(
        add(
          `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
            `/Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`,
        ),
      )
    }
    const pages = add(
      `<< /Type /Pages /Kids [${pageIds.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
    )
    if (pages !== pagesId) throw new Error('pdf: object numbering drifted')
    const catalog = add(`<< /Type /Catalog /Pages ${pages} 0 R >>`)

    let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'
    const offsets: number[] = []
    objects.forEach((body, i) => {
      offsets.push(byteLength(out))
      out += `${i + 1} 0 obj\n${body}\nendobj\n`
    })
    const xref = byteLength(out)
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    for (const off of offsets) out += `${off.toString().padStart(10, '0')} 00000 n \n`
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    return latin1(out)
  }
}

function byteLength(s: string): number {
  return s.length // every char here is a single latin-1 byte
}

function latin1(s: string): Uint8Array {
  const bytes = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i += 1) bytes[i] = s.charCodeAt(i) & 0xff
  return bytes
}

export function chatToPdf(
  title: string,
  exchanges: ExchangeData[],
  savedAt: number,
): Uint8Array {
  const doc = new Doc()
  doc.text({ text: title, size: TITLE, bold: true })
  doc.text({
    text: `${exchanges.length} ${exchanges.length === 1 ? 'question' : 'questions'} · saved ${new Date(savedAt).toLocaleString('en-IN')}`,
    size: META,
    bold: false,
    gapBefore: 2,
  })
  exchanges.forEach((e, i) => {
    doc.rule()
    doc.text({ text: `Q${i + 1}. ${e.question}`, size: HEAD, bold: true, gapBefore: 6 })
    doc.text({
      text: `${e.modeLabel} · ${e.scopeLabel}`,
      size: META,
      bold: false,
      gapBefore: 2,
    })
    const answer = e.variants[e.variantIdx] ?? e.variants[0] ?? ''
    if (answer.trim()) {
      doc.text({ text: answer, size: BODY, bold: false, gapBefore: 8 })
    } else {
      doc.text({
        text:
          e.phase === 'stopped'
            ? '(Answer was stopped before any text arrived.)'
            : e.errorMessage
              ? `(No answer: ${e.errorMessage})`
              : '(No answer saved.)',
        size: BODY,
        bold: false,
        gapBefore: 8,
      })
    }
    const passages = e.ctx?.passages ?? []
    if (passages.length > 0) {
      doc.text({ text: 'Sources', size: META, bold: true, gapBefore: 8 })
      const seen = new Set<string>()
      for (const p of passages) {
        const key = `${p.file}|${p.page}`
        if (seen.has(key)) continue
        seen.add(key)
        doc.text({ text: `${p.file} · p.${p.page}`, size: META, bold: false })
      }
    }
  })
  doc.footer(title)
  return doc.serialise()
}

export function pdfFileName(title: string): string {
  const base = title
    .replace(/[^\p{L}\p{N} _-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60)
  return `${base || 'jeerag-chat'}.pdf`
}

export function downloadPdf(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
