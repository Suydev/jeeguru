/**
 * "Download as PDF" for a past chat — the file name.
 *
 * The PDF itself is no longer written here. The previous implementation was
 * a hand-rolled PDF writer (base-14 Helvetica, WinAnsi encoding): every
 * maths symbol degraded to '?' and all LaTeX printed raw, nothing like the
 * chat. The export now renders through ChatPrintView — the app's own
 * components rasterised to PDF by lib/pdfDownload.ts, saved directly
 * with no print dialog — and this module keeps the one piece that was
 * already right: the name the file is saved under.
 */
export function pdfFileName(title: string): string {
  const base = title
    .replace(/[^\p{L}\p{N} _-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60)
  return `${base || 'jee-guru-chat'}.pdf`
}
