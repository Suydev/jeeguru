/**
 * safeUrl — the one gate for links and images whose address came from
 * outside the app (model markdown, web-search results, bank HTML).
 * Only plain web addresses pass: https/http for links and images,
 * mailto for links. Anything else (javascript:, data:, vbscript:,
 * file:, a scheme smuggled past with spaces or control characters)
 * returns null and the caller renders plain text / nothing instead.
 * react-markdown already strips dangerous schemes; this keeps the
 * rule ours, explicit, and shared by every surface that sets href
 * or src from untrusted data.
 */
export function safeExternalUrl(
  raw: string | null | undefined,
  kind: 'link' | 'image' = 'link',
): string | null {
  if (!raw) return null
  // Browsers ignore leading C0 controls/space and embedded tab/newline
  // in a scheme ("java\tscript:" still runs) — strip them before the
  // check, and hand back the stripped form so what was checked is
  // exactly what the browser will use.
  const url = raw.replace(/[\u0000-\u0020\u007f]/g, '')
  if (!url) return null
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase()
  if (!scheme) {
    // A relative address ("/privacy", "#section", "img/q1.webp")
    // cannot run script; it stays on this origin.
    return url.startsWith('//') ? null : url
  }
  if (scheme === 'https' || scheme === 'http') return url
  if (kind === 'link' && scheme === 'mailto') return url
  return null
}
