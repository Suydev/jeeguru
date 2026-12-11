// QIS Slice 5 — photo attach → pin on board → explain on board.
//
// Spec: ~/workspace/jeeguru-qis-live-teacher/SPEC.md (slice 5) +
// design-opus-engine.md §1.8 (pin_image), §2.2 (teacher-lane turn shape),
// §4.4 (student image explain: vision lane, OCR tier, unreadable handling).
//
// Pure module: no DOM, no network, no storage. The caller (player/engine)
// owns file picking, canvas downscale/encode, OCR and the actual POST.
// This module owns the rules so they can be tested without a browser:
//   1. attach validation (real type from magic bytes, size, dimensions)
//   2. downscale / re-encode plan (≤1280px, JPEG q0.8, ≤400 KB off-device)
//   3. pin_image board state (client-issued ids only — model invents none)
//   4. arrow / region annotations in normalised 0..1 image coordinates
//   5. explain-turn payload in the existing teacher-lane shape (§2.2)
//   6. honest, plain-words errors — never invent what a photo shows
//
// Every expected failure is a Result, not a throw. `studentWords` is safe to
// show/speak as-is; `detail` is for logs and model tool results only.

// ---------------------------------------------------------------- constants

/** Longest edge allowed to leave the device (engine §1.8). */
export const MAX_EDGE_PX = 1280
/** JPEG quality for the off-device copy (engine §1.8). */
export const JPEG_QUALITY = 0.8
/** Hard cap on the encoded copy that leaves the device: 400 KB (§1.8). */
export const MAX_UPLOAD_BYTES = 400 * 1024
/** Cap on the original file the student picks, before downscale. */
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024
/** Below this shortest edge, handwriting is usually unreadable — warn. */
export const MIN_READABLE_EDGE_PX = 240
/** Photos pinned in one lesson (doubt cap is 6; photos are heavier). */
export const MAX_PINS_PER_LESSON = 4
export const MAX_ARROWS_PER_PIN = 6
export const CAPTION_MAX = 80 // pin_image caption cap (§1.8)
export const SAY_MAX = 240 // every beat's spoken sentence cap (§1)
export const ARROW_LABEL_MAX = 40
/** Shortest useful arrow, as a fraction of image width/height. */
export const MIN_ARROW_LENGTH = 0.02

export const ACCEPTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type AcceptedMime = (typeof ACCEPTED_MIME_TYPES)[number]

// ------------------------------------------------------------------- errors

export type PhotoErrorCode =
  | 'empty-file'
  | 'unsupported-type'
  | 'type-mismatch'
  | 'source-too-big'
  | 'bad-dimensions'
  | 'still-too-big'
  | 'unknown-image'
  | 'pin-limit'
  | 'pin-removed'
  | 'pin-unreadable'
  | 'bad-transition'
  | 'bad-arrow'
  | 'bad-region'
  | 'annotation-limit'
  | 'bad-data-url'
  | 'image-too-big-to-send'
  | 'no-ocr-text'

export interface PhotoError {
  code: PhotoErrorCode
  /** Plain words, safe to show the student. No technical terms. */
  studentWords: string
  /** Precise reason for logs / model tool result. Never shown raw. */
  detail: string
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: PhotoError }

function ok<T>(value: T): Result<T> {
  return { ok: true, value }
}
function err<T>(code: PhotoErrorCode, studentWords: string, detail: string): Result<T> {
  return { ok: false, error: { code, studentWords, detail } }
}

// ------------------------------------------------------- attach validation

export type SniffedKind = AcceptedMime | 'image/gif' | 'image/heic' | 'application/pdf' | 'image/svg+xml' | 'unknown'

/**
 * Identify an image from its first bytes. The file picker's claimed type is
 * never trusted on its own — a renamed file must not reach the teacher lane.
 */
export function sniffImageType(head: Uint8Array): SniffedKind {
  const b = head
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) return 'image/png'
  if (
    b.length >= 12 &&
    ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP'
  ) return 'image/webp'
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'image/gif'
  if (b.length >= 5 && ascii(b, 0, 5) === '%PDF-') return 'application/pdf'
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4)
    if (['heic', 'heix', 'hevc', 'mif1', 'mif2', 'heim', 'heis'].includes(brand)) return 'image/heic'
  }
  // SVG is text; look for the tag near the start (after BOM / <?xml …?>).
  const text = ascii(b, 0, Math.min(b.length, 512)).toLowerCase()
  if (text.includes('<svg')) return 'image/svg+xml'
  return 'unknown'
}

function ascii(b: Uint8Array, start: number, len: number): string {
  let s = ''
  for (let i = start; i < start + len && i < b.length; i++) s += String.fromCharCode(b[i])
  return s
}

export interface AttachInput {
  /** File name, for messages only. Never trusted for type. */
  name?: string
  /** Type claimed by the picker / OS. Checked against the real bytes. */
  claimedType?: string
  sizeBytes: number
  /** Decoded pixel size, when the caller has decoded the image. */
  width?: number
  height?: number
  /** First ≥512 bytes of the file, for magic-byte sniffing. */
  headBytes?: Uint8Array
}

export interface AttachPlan {
  mime: AcceptedMime
  sizeBytes: number
  width: number | null
  height: number | null
  /** Size after downscale (aspect kept, never upscaled). Null if unknown. */
  targetWidth: number | null
  targetHeight: number | null
  needsDownscale: boolean
  /** How the off-device copy must be encoded (engine §1.8). */
  encode: { mime: 'image/jpeg'; quality: number; maxEdgePx: number; maxBytes: number }
  warnings: AttachWarning[]
}

export type AttachWarning =
  | 'type-unverified' // no head bytes supplied; claimed type taken on trust
  | 'small-may-be-hard-to-read'
  | 'will-be-converted-to-jpeg'

const UNSUPPORTED_WORDS: Record<string, string> = {
  'image/gif': 'That is a moving picture (GIF). Please attach a still photo of the question instead.',
  'image/heic':
    'That photo is in a format I cannot open here. Please take a screenshot of it and attach the screenshot, or change your camera setting to "Most Compatible" and retake it.',
  'application/pdf': 'That is a PDF file, not a photo. Please attach a photo or screenshot of the page you want explained.',
  'image/svg+xml': 'That is a drawing file, not a photo. Please attach a photo or screenshot of the question.',
  unknown: 'I could not recognise that file as a photo. Please attach a JPG or PNG photo of the question.',
}

/** Validate a picked image and return the downscale/encode plan for it. */
export function validateAttach(input: AttachInput): Result<AttachPlan> {
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    return err('empty-file', 'That file looks empty. Please pick the photo again.', `sizeBytes=${input.sizeBytes}`)
  }
  if (input.sizeBytes > MAX_SOURCE_BYTES) {
    return err(
      'source-too-big',
      'That photo is too heavy for me to open. Please attach a screenshot of it instead — screenshots are much lighter.',
      `sizeBytes=${input.sizeBytes} > ${MAX_SOURCE_BYTES}`,
    )
  }

  const warnings: AttachWarning[] = []
  let mime: AcceptedMime
  if (input.headBytes && input.headBytes.length > 0) {
    const sniffed = sniffImageType(input.headBytes)
    if (!(ACCEPTED_MIME_TYPES as readonly string[]).includes(sniffed)) {
      return err('unsupported-type', UNSUPPORTED_WORDS[sniffed], `sniffed=${sniffed} claimed=${input.claimedType ?? ''}`)
    }
    mime = sniffed as AcceptedMime
    const claimed = normaliseClaimedType(input.claimedType)
    if (claimed && claimed !== mime) {
      return err(
        'type-mismatch',
        'That file is not really the kind of photo it claims to be, so I cannot open it safely. Please attach the original photo.',
        `sniffed=${mime} claimed=${input.claimedType}`,
      )
    }
  } else {
    const claimed = normaliseClaimedType(input.claimedType)
    if (!claimed || !(ACCEPTED_MIME_TYPES as readonly string[]).includes(claimed)) {
      const words = claimed && UNSUPPORTED_WORDS[claimed]
        ? UNSUPPORTED_WORDS[claimed]
        : UNSUPPORTED_WORDS.unknown
      return err('unsupported-type', words, `no head bytes; claimed=${input.claimedType ?? ''}`)
    }
    mime = claimed as AcceptedMime
    warnings.push('type-unverified')
  }
  if (mime !== 'image/jpeg') warnings.push('will-be-converted-to-jpeg')

  let width: number | null = null
  let height: number | null = null
  let targetWidth: number | null = null
  let targetHeight: number | null = null
  let needsDownscale = false
  if (input.width !== undefined || input.height !== undefined) {
    const w = input.width ?? 0
    const h = input.height ?? 0
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      return err(
        'bad-dimensions',
        'I could not open that photo — it may be damaged. Please attach it again, or take a fresh photo.',
        `width=${input.width} height=${input.height}`,
      )
    }
    width = Math.round(w)
    height = Math.round(h)
    const scaled = planDownscale(width, height)
    targetWidth = scaled.width
    targetHeight = scaled.height
    needsDownscale = scaled.width !== width || scaled.height !== height
    if (Math.min(width, height) < MIN_READABLE_EDGE_PX) warnings.push('small-may-be-hard-to-read')
  }

  return ok({
    mime,
    sizeBytes: input.sizeBytes,
    width,
    height,
    targetWidth,
    targetHeight,
    needsDownscale,
    encode: { mime: 'image/jpeg', quality: JPEG_QUALITY, maxEdgePx: MAX_EDGE_PX, maxBytes: MAX_UPLOAD_BYTES },
    warnings,
  })
}

function normaliseClaimedType(claimed?: string): string | null {
  if (!claimed) return null
  const t = claimed.trim().toLowerCase().split(';')[0]
  if (t === 'image/jpg' || t === 'image/pjpeg') return 'image/jpeg'
  return t || null
}

/** Fit (w,h) inside maxEdge, aspect kept, never upscale, never below 1px. */
export function planDownscale(
  width: number,
  height: number,
  maxEdgePx: number = MAX_EDGE_PX,
): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= maxEdgePx) return { width, height }
  const scale = maxEdgePx / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// ------------------------------------------------------------ encode ladder

export interface EncodeStep {
  maxEdgePx: number
  quality: number
}

/** Deterministic retry ladder if the first encode is still over 400 KB. */
export const ENCODE_LADDER: readonly EncodeStep[] = [
  { maxEdgePx: 1280, quality: 0.8 },
  { maxEdgePx: 1280, quality: 0.65 },
  { maxEdgePx: 1024, quality: 0.65 },
  { maxEdgePx: 1024, quality: 0.5 },
  { maxEdgePx: 768, quality: 0.5 },
]

/**
 * After an encode attempt: accept it, or say exactly how to re-encode.
 * The last rung failing is an honest error, not a silent oversize send.
 */
export function nextEncodeStep(
  stepIndex: number,
  encodedBytes: number,
): Result<{ done: true; step: EncodeStep } | { done: false; stepIndex: number; step: EncodeStep }> {
  if (encodedBytes > 0 && encodedBytes <= MAX_UPLOAD_BYTES) {
    return ok({ done: true, step: ENCODE_LADDER[Math.min(stepIndex, ENCODE_LADDER.length - 1)] })
  }
  const next = stepIndex + 1
  if (next >= ENCODE_LADDER.length) {
    return err(
      'still-too-big',
      'That photo stays too heavy even after shrinking it. Please crop it to just the question and attach it again.',
      `encodedBytes=${encodedBytes} after ${ENCODE_LADDER.length} steps`,
    )
  }
  return ok({ done: false, stepIndex: next, step: ENCODE_LADDER[next] })
}

// ------------------------------------------------------------- pin state

export type PinSource = 'student-photo' | 'question-figure'
export type PinStatus = 'attached' | 'pinned' | 'explaining' | 'explained' | 'unreadable' | 'removed'

export interface Pin {
  /** Client-issued only (`img-1`, `img-2`, …). The model never invents one. */
  imageId: string
  source: PinSource
  status: PinStatus
  mime: AcceptedMime
  width: number | null
  height: number | null
  /** Encoded size of the off-device copy, when known. */
  byteSize: number | null
  caption: string
  arrows: ArrowAnnotation[]
  regions: RegionAnnotation[]
  /** Why it was marked unreadable, in plain words, when it was. */
  unreadableReason: string | null
}

export interface PhotoBoardState {
  nextId: number
  pins: Pin[]
}

export function createPhotoBoard(): PhotoBoardState {
  return { nextId: 1, pins: [] }
}

function findPin(state: PhotoBoardState, imageId: string): Pin | undefined {
  return state.pins.find((p) => p.imageId === imageId)
}

function replacePin(state: PhotoBoardState, pin: Pin): PhotoBoardState {
  return { ...state, pins: state.pins.map((p) => (p.imageId === pin.imageId ? pin : p)) }
}

/**
 * Register a validated photo and issue its id. This is the only way an
 * imageId comes to exist, so a model-supplied id can always be checked.
 */
export function registerPhoto(
  state: PhotoBoardState,
  input: { source: PinSource; plan: AttachPlan; encodedBytes?: number },
): Result<{ state: PhotoBoardState; pin: Pin }> {
  const live = state.pins.filter((p) => p.status !== 'removed').length
  if (live >= MAX_PINS_PER_LESSON) {
    return err(
      'pin-limit',
      `We already have ${MAX_PINS_PER_LESSON} photos on the board for this lesson. Remove one, or ask me about the ones already here.`,
      `live pins=${live}`,
    )
  }
  if (input.encodedBytes !== undefined && input.encodedBytes > MAX_UPLOAD_BYTES) {
    return err(
      'image-too-big-to-send',
      'That photo is still too heavy to send. Please crop it to just the question and attach it again.',
      `encodedBytes=${input.encodedBytes} > ${MAX_UPLOAD_BYTES}`,
    )
  }
  const pin: Pin = {
    imageId: `img-${state.nextId}`,
    source: input.source,
    status: 'attached',
    mime: 'image/jpeg', // off-device copy is always the JPEG encode
    width: input.plan.targetWidth ?? input.plan.width,
    height: input.plan.targetHeight ?? input.plan.height,
    byteSize: input.encodedBytes ?? null,
    caption: '',
    arrows: [],
    regions: [],
    unreadableReason: null,
  }
  return ok({ state: { nextId: state.nextId + 1, pins: [...state.pins, pin] }, pin })
}

export interface PinImageArgs {
  imageId: string
  caption?: string
  say?: string
}

/**
 * Apply the model's `pin_image` beat (§1.8). Unknown ids are rejected —
 * the model cannot pin a URL or an image the client never issued.
 * Over-long caption/say are clamped and reported, never silently kept.
 */
export function applyPinImage(
  state: PhotoBoardState,
  args: PinImageArgs,
): Result<{ state: PhotoBoardState; pin: Pin; say: string; clamped: string[] }> {
  const pin = findPin(state, args.imageId)
  if (!pin) {
    return err(
      'unknown-image',
      'I could not find that photo on the board. Please attach it again.',
      `pin_image for unknown imageId=${args.imageId}`,
    )
  }
  if (pin.status === 'removed') {
    return err('pin-removed', 'That photo was removed from the board. Please attach it again if you still need it.', `imageId=${args.imageId}`)
  }
  const clamped: string[] = []
  let caption = (args.caption ?? '').trim()
  if (caption.length > CAPTION_MAX) {
    caption = caption.slice(0, CAPTION_MAX).trimEnd()
    clamped.push('caption')
  }
  let say = (args.say ?? '').trim()
  if (say.length > SAY_MAX) {
    say = say.slice(0, SAY_MAX).trimEnd()
    clamped.push('say')
  }
  const next: Pin = { ...pin, status: pin.status === 'attached' ? 'pinned' : pin.status, caption: caption || pin.caption }
  return ok({ state: replacePin(state, next), pin: next, say, clamped })
}

const ALLOWED_TRANSITIONS: Record<PinStatus, PinStatus[]> = {
  attached: ['pinned', 'explaining', 'unreadable', 'removed'],
  pinned: ['explaining', 'explained', 'unreadable', 'removed'],
  explaining: ['explained', 'unreadable', 'removed'],
  explained: ['explaining', 'removed'], // student can ask again about it
  unreadable: ['removed'], // a clearer photo is a new pin, not a revive
  removed: [],
}

export function setPinStatus(
  state: PhotoBoardState,
  imageId: string,
  status: PinStatus,
  unreadableReason?: string,
): Result<{ state: PhotoBoardState; pin: Pin }> {
  const pin = findPin(state, imageId)
  if (!pin) return err('unknown-image', 'I could not find that photo on the board. Please attach it again.', `imageId=${imageId}`)
  if (!ALLOWED_TRANSITIONS[pin.status].includes(status)) {
    return err(
      'bad-transition',
      'That photo cannot change state like that right now.',
      `${pin.status} -> ${status} for ${imageId}`,
    )
  }
  const next: Pin = {
    ...pin,
    status,
    unreadableReason: status === 'unreadable' ? (unreadableReason ?? unreadableReask('unknown')) : pin.unreadableReason,
  }
  return ok({ state: replacePin(state, next), pin: next })
}

/** Student removes their photo. Kept in state as `removed`, never vanished. */
export function removePin(state: PhotoBoardState, imageId: string): Result<{ state: PhotoBoardState; pin: Pin }> {
  return setPinStatus(state, imageId, 'removed')
}

// ------------------------------------------------------- arrow annotations
// Coordinates are normalised to the image itself: (0,0) top-left,
// (1,1) bottom-right. They survive any board size or downscale, and the
// model can only point inside the photo it was actually shown.

export interface NormPoint {
  x: number
  y: number
}

export interface ArrowAnnotation {
  id: string
  imageId: string
  from: NormPoint
  to: NormPoint
  label: string
  /** Blue = pointing, gold = detour/your-turn (three-ink rule, SPEC §6). */
  ink: 'blue' | 'gold'
}

export interface RegionAnnotation {
  id: string
  imageId: string
  x: number
  y: number
  w: number
  h: number
  label: string
  ink: 'blue' | 'gold'
}

function isNormPoint(p: unknown): p is NormPoint {
  if (!p || typeof p !== 'object') return false
  const q = p as NormPoint
  return Number.isFinite(q.x) && Number.isFinite(q.y) && q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1
}

/**
 * Validate a model-supplied arrow. Out-of-photo coordinates are rejected,
 * not clamped: silently moving an arrow would point at the wrong thing
 * and teach a lie. The rejection goes back to the model to retry.
 */
export function validateArrow(input: {
  from: NormPoint
  to: NormPoint
  label?: string
  ink?: 'blue' | 'gold'
}): Result<{ from: NormPoint; to: NormPoint; label: string; ink: 'blue' | 'gold' }> {
  if (!isNormPoint(input.from) || !isNormPoint(input.to)) {
    return err(
      'bad-arrow',
      'I could not place that arrow on the photo.',
      `from=${JSON.stringify(input.from)} to=${JSON.stringify(input.to)} — coordinates must be within 0..1`,
    )
  }
  const dx = input.to.x - input.from.x
  const dy = input.to.y - input.from.y
  if (Math.hypot(dx, dy) < MIN_ARROW_LENGTH) {
    return err('bad-arrow', 'I could not place that arrow on the photo.', 'arrow shorter than minimum length')
  }
  return ok({
    from: { x: input.from.x, y: input.from.y },
    to: { x: input.to.x, y: input.to.y },
    label: (input.label ?? '').trim().slice(0, ARROW_LABEL_MAX),
    ink: input.ink === 'gold' ? 'gold' : 'blue',
  })
}

export function addArrow(
  state: PhotoBoardState,
  imageId: string,
  input: { from: NormPoint; to: NormPoint; label?: string; ink?: 'blue' | 'gold' },
): Result<{ state: PhotoBoardState; arrow: ArrowAnnotation }> {
  const pin = findPin(state, imageId)
  if (!pin) return err('unknown-image', 'I could not find that photo on the board. Please attach it again.', `imageId=${imageId}`)
  if (pin.status === 'removed') return err('pin-removed', 'That photo was removed from the board.', `imageId=${imageId}`)
  if (pin.arrows.length >= MAX_ARROWS_PER_PIN) {
    return err('annotation-limit', 'That photo already has enough arrows on it.', `arrows=${pin.arrows.length}`)
  }
  const valid = validateArrow(input)
  if (!valid.ok) return valid
  const arrow: ArrowAnnotation = {
    id: `${imageId}-a${pin.arrows.length + 1}`,
    imageId,
    ...valid.value,
  }
  const next: Pin = { ...pin, arrows: [...pin.arrows, arrow] }
  return ok({ state: replacePin(state, next), arrow })
}

/** Normalised highlight box on the photo (only when a lane returned one). */
export function validateRegion(input: {
  x: number
  y: number
  w: number
  h: number
  label?: string
  ink?: 'blue' | 'gold'
}): Result<Omit<RegionAnnotation, 'id' | 'imageId'>> {
  const { x, y, w, h } = input
  const nums = [x, y, w, h]
  if (!nums.every((n) => Number.isFinite(n)) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) {
    return err('bad-region', 'I could not mark that part of the photo.', `region=${JSON.stringify(input)}`)
  }
  return ok({
    x, y, w, h,
    label: (input.label ?? '').trim().slice(0, ARROW_LABEL_MAX),
    ink: input.ink === 'gold' ? 'gold' : 'blue',
  })
}

export function addRegion(
  state: PhotoBoardState,
  imageId: string,
  input: { x: number; y: number; w: number; h: number; label?: string; ink?: 'blue' | 'gold' },
): Result<{ state: PhotoBoardState; region: RegionAnnotation }> {
  const pin = findPin(state, imageId)
  if (!pin) return err('unknown-image', 'I could not find that photo on the board. Please attach it again.', `imageId=${imageId}`)
  if (pin.status === 'removed') return err('pin-removed', 'That photo was removed from the board.', `imageId=${imageId}`)
  const valid = validateRegion(input)
  if (!valid.ok) return valid
  const region: RegionAnnotation = { id: `${imageId}-r${pin.regions.length + 1}`, imageId, ...valid.value }
  const next: Pin = { ...pin, regions: [...pin.regions, region] }
  return ok({ state: replacePin(state, next), region })
}

// ---------------------------------------------------- coordinate rendering

export interface PixelBox {
  x: number
  y: number
  width: number
  height: number
}

export function normToPixels(p: NormPoint, box: PixelBox): { x: number; y: number } {
  return { x: box.x + p.x * box.width, y: box.y + p.y * box.height }
}

export function arrowToPixels(
  arrow: { from: NormPoint; to: NormPoint },
  box: PixelBox,
): { from: { x: number; y: number }; to: { x: number; y: number }; lengthPx: number; angleRad: number } {
  const from = normToPixels(arrow.from, box)
  const to = normToPixels(arrow.to, box)
  return {
    from,
    to,
    lengthPx: Math.hypot(to.x - from.x, to.y - from.y),
    angleRad: Math.atan2(to.y - from.y, to.x - from.x),
  }
}

/** The two barb endpoints of an arrowhead at `to`, pointing along angleRad. */
export function arrowHeadPoints(
  to: { x: number; y: number },
  angleRad: number,
  headLengthPx: number = 14,
  spreadRad: number = 0.42,
): [{ x: number; y: number }, { x: number; y: number }] {
  const a1 = angleRad + Math.PI - spreadRad
  const a2 = angleRad + Math.PI + spreadRad
  return [
    { x: to.x + headLengthPx * Math.cos(a1), y: to.y + headLengthPx * Math.sin(a1) },
    { x: to.x + headLengthPx * Math.cos(a2), y: to.y + headLengthPx * Math.sin(a2) },
  ]
}

export function regionToPixels(
  region: { x: number; y: number; w: number; h: number },
  box: PixelBox,
): PixelBox {
  return {
    x: box.x + region.x * box.width,
    y: box.y + region.y * box.height,
    width: region.w * box.width,
    height: region.h * box.height,
  }
}

// -------------------------------------------------------- unreadable re-ask

export type UnreadableReason = 'blurry' | 'dark' | 'cut-off' | 'too-small' | 'glare' | 'unknown'

/**
 * Specific, plain-words re-ask for an unreadable photo (SPEC slice 5
 * acceptance: blurry photo gets a specific re-ask, no invented content).
 */
export function unreadableReask(reason: UnreadableReason, where?: string): string {
  const spot = where ? ` ${where}` : ''
  switch (reason) {
    case 'blurry':
      return `Your photo is blurry${spot}, so I cannot read it honestly. Please take one more, a little closer, and tap the question on screen to focus before clicking.`
    case 'dark':
      return `Your photo is too dark${spot} for me to read. Please take one more near a window or under a light.`
    case 'cut-off':
      return `Part of the question is cut off${spot} in your photo. Please take one more with the full question and all options inside the frame.`
    case 'too-small':
      return 'The writing in your photo is too small for me to read. Please move closer so the question fills the frame, then attach it again.'
    case 'glare':
      return `There is a bright glare${spot} on your photo hiding the writing. Please tilt the phone a little and take one more.`
    default:
      return 'I cannot read that photo clearly enough to teach from it honestly. Please take one more, closer and in good light — or type the question here.'
  }
}

// ------------------------------------------------------ explain-turn payload
// Existing teacher-lane shape (engine §2.2): one POST per turn, OpenAI-style
// messages, tool_choice required, generous max_tokens (tight cap = empty
// answer on the shared lane), low reasoning effort for doubt turns.
// The engine (slice 2) prepends the system prompt + 10 tool schemas and
// routes shared/BYO; this builder owns only the photo turn itself.

export type ExplainLane = 'vision' | 'ocr'

export interface ExplainTurnRequest {
  sessionId: string
  turnId: number
  messages: Array<{
    role: 'user'
    content: Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string; detail: 'high' } }
    >
  }>
  tool_choice: 'required'
  max_tokens: number
  temperature: number
  reasoning: { effort: 'low' }
}

export interface ExplainInput {
  pin: Pin
  sessionId: string
  turnId: number
  lane: ExplainLane
  /** Vision lane: data URL of the encoded copy. External URLs rejected. */
  dataUrl?: string
  /** OCR tier: text read on-device (local Tesseract). */
  ocrText?: string
  /** OCR confidence 0..1 when known; low confidence is told to the model. */
  ocrConfidence?: number
  /** Student's own words with the photo ("sir why is this step wrong?"). */
  studentText?: string
  /** Short board digest so the teacher resumes at the exact line. */
  boardDigest?: string
}

/** Parse + size-check a data URL. Only inline images ever leave the device. */
export function parseDataUrl(dataUrl: string): Result<{ mime: AcceptedMime; byteSize: number }> {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim())
  if (!match) {
    return err(
      'bad-data-url',
      'I could not prepare that photo to send. Please attach it again.',
      'data URL must be inline base64 jpeg/png/webp; external URLs are never sent',
    )
  }
  const b64 = match[2]
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  const byteSize = Math.floor((b64.length * 3) / 4) - padding
  if (byteSize <= 0) {
    return err('bad-data-url', 'I could not prepare that photo to send. Please attach it again.', 'empty base64 payload')
  }
  if (byteSize > MAX_UPLOAD_BYTES) {
    return err(
      'image-too-big-to-send',
      'That photo is still too heavy to send. Please crop it to just the question and attach it again.',
      `decodedBytes=${byteSize} > ${MAX_UPLOAD_BYTES}`,
    )
  }
  return ok({ mime: match[1] as AcceptedMime, byteSize })
}

function explainInstruction(input: ExplainInput): string {
  const lines: string[] = []
  lines.push(
    `The student attached a photo (imageId "${input.pin.imageId}") and wants it explained on the board.`,
  )
  if (input.studentText?.trim()) {
    lines.push(`Student's words: "${input.studentText.trim().slice(0, 500)}"`)
  }
  if (input.boardDigest?.trim()) {
    lines.push(`Board so far (resume from here, do not repeat lines): ${input.boardDigest.trim().slice(0, 1200)}`)
  }
  lines.push(
    `First beat: pin_image with imageId "${input.pin.imageId}", caption at most ${CAPTION_MAX} characters, say at most ${SAY_MAX} characters.`,
    'Then teach beside the photo in small board steps, one idea per line, calculations one transformation per line.',
    'To point at part of the photo, use normalised coordinates: (0,0) is the photo top-left, (1,1) bottom-right. Point only at things you can actually see; if you are not sure where something is, refer to it in words ("the top line of your photo") instead of guessing a position.',
    'If the photo is unreadable (blurry, dark, cut off, too small, glare), do not invent its contents. Say specifically what you cannot read and where, and ask for one clearer photo. Teaching from a guessed question is forbidden.',
  )
  if (input.lane === 'ocr') {
    lines.push(
      'You cannot see the photo itself. Below is text read from it on the student\'s device; it may contain reading mistakes, and any diagram in the photo is invisible to you.',
      'Teach from this text only. If a diagram matters, say plainly that you can read the writing but not the diagram, and ask the student what the diagram shows. Never describe a diagram you cannot see.',
    )
    if (input.ocrConfidence !== undefined && input.ocrConfidence < 0.6) {
      lines.push('The text reading looks uncertain — first read back what you understood and let the student correct it before solving.')
    }
  }
  return lines.join('\n')
}

/**
 * Build the explain turn for the teacher lane. Vision lane carries the
 * image inline; OCR tier carries device-read text and says so honestly.
 */
export function buildExplainTurn(
  input: ExplainInput,
): Result<{ request: ExplainTurnRequest; warnings: string[] }> {
  const { pin } = input
  if (pin.status === 'removed') {
    return err('pin-removed', 'That photo was removed from the board. Please attach it again if you still need it.', `imageId=${pin.imageId}`)
  }
  if (pin.status === 'unreadable') {
    return err(
      'pin-unreadable',
      pin.unreadableReason ?? unreadableReask('unknown'),
      `imageId=${pin.imageId} already marked unreadable`,
    )
  }

  const warnings: string[] = []
  const content: ExplainTurnRequest['messages'][0]['content'] = [
    { type: 'text', text: explainInstruction(input) },
  ]

  if (input.lane === 'vision') {
    if (!input.dataUrl) {
      return err('bad-data-url', 'I could not prepare that photo to send. Please attach it again.', 'vision lane without dataUrl')
    }
    const parsed = parseDataUrl(input.dataUrl)
    if (!parsed.ok) return parsed
    content.push({ type: 'image_url', image_url: { url: input.dataUrl.trim(), detail: 'high' } })
  } else {
    const ocr = (input.ocrText ?? '').trim()
    if (!ocr) {
      return err(
        'no-ocr-text',
        'I could not read any writing from that photo. Please take one more, closer and in good light — or type the question here.',
        'OCR tier with empty text; refusing to send an empty explain turn',
      )
    }
    content.push({ type: 'text', text: `Text read from the photo on the student's device:\n"""\n${ocr.slice(0, 4000)}\n"""` })
    if (input.ocrConfidence !== undefined && input.ocrConfidence < 0.6) warnings.push('ocr-low-confidence')
  }

  return ok({
    warnings,
    request: {
      sessionId: input.sessionId,
      turnId: input.turnId,
      messages: [{ role: 'user', content }],
      tool_choice: 'required',
      max_tokens: 1400, // §2.2 doubt/teaching turn; generous on purpose
      temperature: 0.4,
      reasoning: { effort: 'low' },
    },
  })
}
