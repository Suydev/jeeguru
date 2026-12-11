// web/src/lib/pdfDownload.ts
/**
 * Direct PDF download — no print dialog.
 *
 * The export sheet (ChatPrintView / StudioPrintView) is rendered
 * off-screen at A4 width with the paper token ladder (index.css,
 * body.pdf-exporting), rasterised with html-to-image, sliced into
 * A4 pages and saved as a real .pdf file through jsPDF. Both
 * libraries are lazy-imported, so they cost nothing until a student
 * actually downloads. Rasterising the app's own components keeps
 * KaTeX, figures and the theme exactly as rendered — the thing the
 * old hand-rolled PDF writer could not do — while the file lands
 * in Downloads in one tap instead of opening the print screen.
 */

const PAGE_W_MM = 210
const PAGE_H_MM = 297
const MARGIN_X_MM = 13
const MARGIN_TOP_MM = 15
const MARGIN_BOTTOM_MM = 17
const CONTENT_W_MM = PAGE_W_MM - MARGIN_X_MM * 2
const CONTENT_H_MM = PAGE_H_MM - MARGIN_TOP_MM - MARGIN_BOTTOM_MM
/** The sheet is laid out at this CSS width (A4 at 96dpi) in index.css. */
const SHEET_W_PX = 794

async function waitForAssets(root: HTMLElement): Promise<void> {
  try {
    await document.fonts?.ready
    const imgs = Array.from(root.querySelectorAll('img'))
    await Promise.race([
      Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.addEventListener('load', () => resolve(), { once: true })
                img.addEventListener('error', () => resolve(), { once: true })
              }),
        ),
      ),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ])
  } catch {
    // Fonts/images are best-effort; export with what is ready.
  }
}

/**
 * Page-break offsets (CSS px from the sheet top) that keep cards,
 * questions, figures and headings whole where possible: the bottom
 * edge of every keep-together block is a candidate break.
 */
function breakCandidates(root: HTMLElement): number[] {
  const rootTop = root.getBoundingClientRect().top
  const els = root.querySelectorAll(
    '.chat-print-keep, li, figure, table, pre, blockquote, h1, h2, h3, h4',
  )
  const offsets = new Set<number>()
  els.forEach((el) => {
    const bottom = el.getBoundingClientRect().bottom - rootTop
    if (bottom > 0) offsets.add(Math.round(bottom))
  })
  return [...offsets].sort((a, b) => a - b)
}

export async function downloadElementAsPdf(
  root: HTMLElement,
  fileName: string,
): Promise<void> {
  const [{ toCanvas }, { jsPDF }] = await Promise.all([
    import('html-to-image'),
    import('jspdf'),
  ])

  document.body.classList.add('pdf-exporting')
  try {
    // Let the off-screen sheet lay out before measuring it.
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await waitForAssets(root)

    const sheetH = root.scrollHeight
    const pagePx = (CONTENT_H_MM / CONTENT_W_MM) * SHEET_W_PX
    const candidates = breakCandidates(root)

    // Slice points: fill each page, but pull the break up to the last
    // keep-together edge when one sits in the page's last fifth, so a
    // card or question is not cut in half.
    const breaks: number[] = [0]
    let y = 0
    while (y + pagePx < sheetH) {
      const limit = y + pagePx
      const pulled = candidates.filter(
        (c) => c > y + pagePx * 0.8 && c <= limit,
      )
      y = pulled.length > 0 ? pulled[pulled.length - 1] : limit
      breaks.push(y)
    }
    breaks.push(sheetH)

    // Cap the raster height (browser canvas limits) by lowering the
    // pixel ratio on very long sheets instead of failing.
    const pixelRatio = Math.max(1, Math.min(2, 14000 / sheetH))
    const canvas = await toCanvas(root, {
      pixelRatio,
      backgroundColor: '#ffffff',
      cacheBust: false,
      // The sheet lives off-screen (left:-10000px); the clone must be
      // pulled back to the origin or it rasterises outside the canvas.
      style: { position: 'static', left: '0', top: '0', margin: '0' },
    })
    const scale = canvas.width / SHEET_W_PX

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
    const pages = breaks.length - 1
    for (let i = 0; i < pages; i++) {
      if (i > 0) pdf.addPage()
      const top = breaks[i]
      const heightPx = breaks[i + 1] - top
      const slice = document.createElement('canvas')
      slice.width = canvas.width
      slice.height = Math.max(1, Math.round(heightPx * scale))
      const ctx = slice.getContext('2d')
      if (!ctx) throw new Error('canvas unavailable')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, slice.width, slice.height)
      ctx.drawImage(
        canvas,
        0,
        Math.round(top * scale),
        canvas.width,
        slice.height,
        0,
        0,
        canvas.width,
        slice.height,
      )
      const heightMm = (heightPx / SHEET_W_PX) * CONTENT_W_MM
      pdf.addImage(
        slice.toDataURL('image/jpeg', 0.92),
        'JPEG',
        MARGIN_X_MM,
        MARGIN_TOP_MM,
        CONTENT_W_MM,
        heightMm,
      )
      // Running header/footer, like the old @page rules (page 1
      // already carries the full letterhead in the sheet itself).
      pdf.setFont('helvetica', 'normal')
      pdf.setTextColor(110, 103, 90)
      if (i > 0) {
        pdf.setFontSize(8.5)
        pdf.text('JEE Guru', MARGIN_X_MM, 10)
        pdf.text(
          'Study from the notes, with the evidence on every answer.',
          PAGE_W_MM - MARGIN_X_MM,
          10,
          { align: 'right' },
        )
      }
      pdf.setFontSize(8.5)
      pdf.text(
        `JEE Guru · page ${i + 1} of ${pages}`,
        PAGE_W_MM / 2,
        PAGE_H_MM - 8,
        { align: 'center' },
      )
    }
    pdf.save(fileName)
  } finally {
    document.body.classList.remove('pdf-exporting')
  }
}
