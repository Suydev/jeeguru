/**
 * Turning a picked / dropped / pasted image into the data URL an ask
 * sends. The work happens on the device, before anything is sent: a
 * phone photo is several MB of pixels the teacher never needs, so each
 * image is downscaled to a sane maximum dimension and re-encoded to a
 * target size — the student's data and the ask payload stay small, and
 * the server's own caps (jeeguru/webapp.py: MAX_IMAGE_BYTES) are met
 * with room to spare.
 */

/** Attachments per question — mirrors the server's MAX_ASK_IMAGES. */
export const MAX_ATTACHMENTS = 4

const MAX_DIM = 1400
/** Data-URL character budget per image (≈800 KB decoded). */
const MAX_DATA_URL_CHARS = 1_100_000

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('image could not be read'))
    }
    img.src = url
  })
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('image could not be read'))
    reader.readAsDataURL(file)
  })
}

function drawScaled(img: HTMLImageElement, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('image could not be processed')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas
}

/**
 * One image file -> a data URL small enough to send with an ask.
 * Screenshots keep PNG when it fits (crisper text for the teacher to
 * read); photos go JPEG. Anything still too large after encoding is
 * drawn smaller and tried again.
 */
export async function fileToAskImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('not an image')
  }
  const img = await loadImage(file)
  const longest = Math.max(img.naturalWidth, img.naturalHeight)
  let scale = Math.min(1, MAX_DIM / Math.max(1, longest))

  // Small-enough originals keep their exact bytes — a crisp PNG
  // screenshot under the cap is better than any re-encode. Only the
  // formats the server accepts ride through unchanged: anything else
  // (GIF, BMP, ...) is re-encoded below, because the server rejects
  // it and the student would only get "couldn't be read".
  const sendable =
    file.type === 'image/jpeg' ||
    file.type === 'image/png' ||
    file.type === 'image/webp'
  if (sendable && scale === 1 && file.size <= 800_000) {
    const original = await readAsDataUrl(file)
    if (original.length <= MAX_DATA_URL_CHARS) return original
  }

  const preferPng = file.type === 'image/png'
  for (let attempt = 0; attempt < 3; attempt++) {
    const canvas = drawScaled(img, scale)
    if (preferPng || file.type === 'image/webp') {
      const png = canvas.toDataURL('image/png')
      if (png.length <= MAX_DATA_URL_CHARS) return png
    }
    for (const quality of [0.87, 0.72, 0.58]) {
      const jpg = canvas.toDataURL('image/jpeg', quality)
      if (jpg.length <= MAX_DATA_URL_CHARS) return jpg
    }
    scale *= 0.7
  }
  // Last resort: the smallest encode from the final draw.
  return drawScaled(img, scale).toDataURL('image/jpeg', 0.58)
}

/** Image files carried by a drop or paste event (either list shape). */
export function imageFilesFromTransfer(
  dt: DataTransfer | null,
): File[] {
  if (!dt) return []
  const out: File[] = []
  for (const f of Array.from(dt.files ?? [])) {
    if (f.type.startsWith('image/')) out.push(f)
  }
  if (out.length === 0 && dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile()
        if (f) out.push(f)
      }
    }
  }
  return out
}
