// Slice 5 tests — run: node --test photo.test.ts  (Node ≥22, type stripping)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_UPLOAD_BYTES,
  addArrow,
  addRegion,
  applyPinImage,
  arrowHeadPoints,
  arrowToPixels,
  buildExplainTurn,
  createPhotoBoard,
  nextEncodeStep,
  parseDataUrl,
  planDownscale,
  registerPhoto,
  removePin,
  setPinStatus,
  sniffImageType,
  unreadableReask,
  validateArrow,
  validateAttach,
  validateRegion,
  type AttachPlan,
  type PhotoBoardState,
  type Pin,
} from '../../src/components/qis/live/photo.ts'

const JPEG_HEAD = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46])
const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const WEBP_HEAD = new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0))))
const GIF_HEAD = new Uint8Array([...'GIF89a'].map((c) => c.charCodeAt(0)))
const PDF_HEAD = new Uint8Array([...'%PDF-1.7'].map((c) => c.charCodeAt(0)))
const HEIC_HEAD = new Uint8Array([0, 0, 0, 24, ...'ftypheic'].map((c) => (typeof c === 'string' ? c.charCodeAt(0) : c)) as number[])
const SVG_HEAD = new Uint8Array([...'<svg xmlns="http://www.w3.org/2000/svg">'].map((c) => c.charCodeAt(0)))

function goodPlan(over: Partial<AttachPlan> = {}): AttachPlan {
  const r = validateAttach({ claimedType: 'image/jpeg', sizeBytes: 2_400_000, width: 3000, height: 2000, headBytes: JPEG_HEAD })
  assert.ok(r.ok)
  return { ...r.value, ...over }
}

function boardWithPin(): { state: PhotoBoardState; pin: Pin } {
  const r = registerPhoto(createPhotoBoard(), { source: 'student-photo', plan: goodPlan(), encodedBytes: 310_000 })
  assert.ok(r.ok)
  return r.value
}

const tinyDataUrl = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')

// ------------------------------------------------------------- sniffing
test('sniffImageType reads magic bytes, not names', () => {
  assert.equal(sniffImageType(JPEG_HEAD), 'image/jpeg')
  assert.equal(sniffImageType(PNG_HEAD), 'image/png')
  assert.equal(sniffImageType(WEBP_HEAD), 'image/webp')
  assert.equal(sniffImageType(GIF_HEAD), 'image/gif')
  assert.equal(sniffImageType(PDF_HEAD), 'application/pdf')
  assert.equal(sniffImageType(HEIC_HEAD), 'image/heic')
  assert.equal(sniffImageType(SVG_HEAD), 'image/svg+xml')
  assert.equal(sniffImageType(new Uint8Array([1, 2, 3])), 'unknown')
})

// -------------------------------------------------------- attach validation
test('valid phone photo: accepted with downscale plan to 1280px JPEG', () => {
  const r = validateAttach({ name: 'IMG_1.jpg', claimedType: 'image/jpeg', sizeBytes: 4_000_000, width: 4032, height: 3024, headBytes: JPEG_HEAD })
  assert.ok(r.ok)
  assert.equal(r.value.mime, 'image/jpeg')
  assert.equal(r.value.targetWidth, 1280)
  assert.equal(r.value.targetHeight, 960)
  assert.equal(r.value.needsDownscale, true)
  assert.deepEqual(r.value.encode, { mime: 'image/jpeg', quality: 0.8, maxEdgePx: 1280, maxBytes: MAX_UPLOAD_BYTES })
  assert.deepEqual(r.value.warnings, [])
})

test('small screenshot: accepted, never upscaled', () => {
  const r = validateAttach({ claimedType: 'image/png', sizeBytes: 180_000, width: 800, height: 600, headBytes: PNG_HEAD })
  assert.ok(r.ok)
  assert.equal(r.value.targetWidth, 800)
  assert.equal(r.value.needsDownscale, false)
  assert.ok(r.value.warnings.includes('will-be-converted-to-jpeg'))
})

test('empty and oversize files get honest plain-words errors', () => {
  const empty = validateAttach({ claimedType: 'image/jpeg', sizeBytes: 0, headBytes: JPEG_HEAD })
  assert.ok(!empty.ok && empty.error.code === 'empty-file')
  const big = validateAttach({ claimedType: 'image/jpeg', sizeBytes: 30 * 1024 * 1024, headBytes: JPEG_HEAD })
  assert.ok(!big.ok && big.error.code === 'source-too-big')
  assert.match(big.error.studentWords, /screenshot/)
})

test('gif / pdf / heic / svg rejected with specific guidance', () => {
  for (const [head, word] of [[GIF_HEAD, /still photo/], [PDF_HEAD, /PDF/], [HEIC_HEAD, /screenshot/], [SVG_HEAD, /drawing file/]] as const) {
    const r = validateAttach({ claimedType: 'image/jpeg', sizeBytes: 100_000, headBytes: head })
    assert.ok(!r.ok && r.error.code === 'unsupported-type', JSON.stringify(r))
    assert.match(r.error.studentWords, word)
  }
})

test('renamed file (claims jpeg, is png) rejected as mismatch', () => {
  const r = validateAttach({ claimedType: 'image/jpeg', sizeBytes: 100_000, headBytes: PNG_HEAD })
  assert.ok(!r.ok && r.error.code === 'type-mismatch')
})

test('without head bytes, claimed type used but flagged unverified; junk claimed rejected', () => {
  const okR = validateAttach({ claimedType: 'image/webp', sizeBytes: 100_000, width: 1000, height: 800 })
  assert.ok(okR.ok && okR.value.warnings.includes('type-unverified'))
  const bad = validateAttach({ claimedType: 'application/zip', sizeBytes: 100_000 })
  assert.ok(!bad.ok && bad.error.code === 'unsupported-type')
  const none = validateAttach({ sizeBytes: 100_000 })
  assert.ok(!none.ok)
})

test('bad dimensions rejected; tiny image warned, not blocked', () => {
  const bad = validateAttach({ claimedType: 'image/jpeg', sizeBytes: 1000, width: 0, height: 500, headBytes: JPEG_HEAD })
  assert.ok(!bad.ok && bad.error.code === 'bad-dimensions')
  const tiny = validateAttach({ claimedType: 'image/jpeg', sizeBytes: 9000, width: 200, height: 150, headBytes: JPEG_HEAD })
  assert.ok(tiny.ok && tiny.value.warnings.includes('small-may-be-hard-to-read'))
})

test('planDownscale keeps aspect, caps longest edge, floors at 1px', () => {
  assert.deepEqual(planDownscale(1280, 720), { width: 1280, height: 720 })
  assert.deepEqual(planDownscale(2560, 720), { width: 1280, height: 360 })
  assert.deepEqual(planDownscale(10000, 10), { width: 1280, height: 1 })
})

// ------------------------------------------------------------ encode ladder
test('encode ladder accepts ≤400KB, steps down deterministically, then honest error', () => {
  const done = nextEncodeStep(0, 390_000)
  assert.ok(done.ok && done.value.done)
  const step = nextEncodeStep(0, 900_000)
  assert.ok(step.ok && !step.value.done && step.value.step.quality === 0.65)
  const last = nextEncodeStep(4, 900_000)
  assert.ok(!last.ok && last.error.code === 'still-too-big')
  assert.match(last.error.studentWords, /crop/)
})

// ---------------------------------------------------------------- pin state
test('registerPhoto issues client ids img-1, img-2 and starts attached', () => {
  let state = createPhotoBoard()
  const a = registerPhoto(state, { source: 'question-figure', plan: goodPlan() })
  assert.ok(a.ok)
  state = a.value.state
  const b = registerPhoto(state, { source: 'student-photo', plan: goodPlan(), encodedBytes: 200_000 })
  assert.ok(b.ok)
  assert.equal(a.value.pin.imageId, 'img-1')
  assert.equal(b.value.pin.imageId, 'img-2')
  assert.equal(b.value.pin.status, 'attached')
  assert.equal(b.value.pin.width, 1280) // downscaled size recorded
})

test('registerPhoto refuses oversize encoded copy and pin overflow', () => {
  const big = registerPhoto(createPhotoBoard(), { source: 'student-photo', plan: goodPlan(), encodedBytes: MAX_UPLOAD_BYTES + 1 })
  assert.ok(!big.ok && big.error.code === 'image-too-big-to-send')
  let state = createPhotoBoard()
  for (let i = 0; i < 4; i++) {
    const r = registerPhoto(state, { source: 'student-photo', plan: goodPlan() })
    assert.ok(r.ok)
    state = r.value.state
  }
  const fifth = registerPhoto(state, { source: 'student-photo', plan: goodPlan() })
  assert.ok(!fifth.ok && fifth.error.code === 'pin-limit')
  // removing one frees a slot; the removed pin stays in state (never vanished)
  const removed = removePin(state, 'img-1')
  assert.ok(removed.ok && removed.value.state.pins.length === 4)
  const again = registerPhoto(removed.value.state, { source: 'student-photo', plan: goodPlan() })
  assert.ok(again.ok && again.value.pin.imageId === 'img-5')
})

test('pin_image: known id pins + clamps caption/say with report; invented id rejected', () => {
  const { state, pin } = boardWithPin()
  const r = applyPinImage(state, { imageId: pin.imageId, caption: 'x'.repeat(120), say: 'y'.repeat(300) })
  assert.ok(r.ok)
  assert.equal(r.value.pin.status, 'pinned')
  assert.equal(r.value.pin.caption.length, 80)
  assert.equal(r.value.say.length, 240)
  assert.deepEqual(r.value.clamped, ['caption', 'say'])

  const invented = applyPinImage(state, { imageId: 'https://evil.example/x.jpg', caption: 'hi' })
  assert.ok(!invented.ok && invented.error.code === 'unknown-image')
})

test('pin status transitions guarded; unreadable is terminal except remove', () => {
  const { state, pin } = boardWithPin()
  const bad = setPinStatus(state, pin.imageId, 'explained') // attached -> explained skips pin/explain
  assert.ok(!bad.ok && bad.error.code === 'bad-transition')
  const un = setPinStatus(state, pin.imageId, 'unreadable', unreadableReask('blurry', 'near the top'))
  assert.ok(un.ok && un.value.pin.unreadableReason?.includes('blurry near the top'))
  const revive = setPinStatus(un.value.state, pin.imageId, 'explaining')
  assert.ok(!revive.ok)
  const removed = removePin(un.value.state, pin.imageId)
  assert.ok(removed.ok)
  const pinRemoved = applyPinImage(removed.value.state, { imageId: pin.imageId })
  assert.ok(!pinRemoved.ok && pinRemoved.error.code === 'pin-removed')
})

// ------------------------------------------------------------------- arrows
test('arrow validation: inside-photo ok, outside rejected (never clamped), stub rejected', () => {
  assert.ok(validateArrow({ from: { x: 0.1, y: 0.9 }, to: { x: 0.6, y: 0.3 }, label: 'point B' }).ok)
  const out = validateArrow({ from: { x: 0.1, y: 0.9 }, to: { x: 1.4, y: 0.3 } })
  assert.ok(!out.ok && out.error.code === 'bad-arrow')
  const nan = validateArrow({ from: { x: NaN, y: 0 }, to: { x: 0.5, y: 0.5 } })
  assert.ok(!nan.ok)
  const stub = validateArrow({ from: { x: 0.5, y: 0.5 }, to: { x: 0.505, y: 0.5 } })
  assert.ok(!stub.ok)
  const long = validateArrow({ from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, label: 'z'.repeat(90) })
  assert.ok(long.ok && long.value.label.length === 40 && long.value.ink === 'blue')
})

test('addArrow stores on pin with ids, enforces cap and known pin', () => {
  const { state, pin } = boardWithPin()
  const r = addArrow(state, pin.imageId, { from: { x: 0.85, y: 0.85 }, to: { x: 0.62, y: 0.3 }, label: 'B: 2P0, V0' })
  assert.ok(r.ok && r.value.arrow.id === 'img-1-a1')
  assert.equal(r.value.state.pins[0].arrows.length, 1)
  assert.equal(state.pins[0].arrows.length, 0) // immutable: old state untouched
  const ghost = addArrow(state, 'img-99', { from: { x: 0, y: 0 }, to: { x: 0.5, y: 0.5 } })
  assert.ok(!ghost.ok && ghost.error.code === 'unknown-image')
  let s = r.value.state
  for (let i = 0; i < 5; i++) {
    const more = addArrow(s, pin.imageId, { from: { x: 0.1, y: 0.1 + i * 0.1 }, to: { x: 0.5, y: 0.5 } })
    assert.ok(more.ok)
    s = more.value.state
  }
  const seventh = addArrow(s, pin.imageId, { from: { x: 0.1, y: 0.1 }, to: { x: 0.5, y: 0.5 } })
  assert.ok(!seventh.ok && seventh.error.code === 'annotation-limit')
})

test('region validation: box must fit inside photo', () => {
  assert.ok(validateRegion({ x: 0.1, y: 0.1, w: 0.5, h: 0.2 }).ok)
  assert.ok(!validateRegion({ x: 0.8, y: 0.1, w: 0.5, h: 0.2 }).ok) // spills out
  assert.ok(!validateRegion({ x: 0.1, y: 0.1, w: 0, h: 0.2 }).ok)
  const { state, pin } = boardWithPin()
  const r = addRegion(state, pin.imageId, { x: 0.05, y: 0.05, w: 0.9, h: 0.18, label: 'question line' })
  assert.ok(r.ok && r.value.region.id === 'img-1-r1')
})

test('normalised → pixel mapping + arrowhead geometry', () => {
  const box = { x: 100, y: 50, width: 400, height: 300 }
  const px = arrowToPixels({ from: { x: 0, y: 1 }, to: { x: 0.5, y: 0 } }, box)
  assert.deepEqual(px.from, { x: 100, y: 350 })
  assert.deepEqual(px.to, { x: 300, y: 50 })
  assert.ok(Math.abs(px.lengthPx - Math.hypot(200, 300)) < 1e-9)
  // arrow pointing straight right: barbs go back-left, symmetric about shaft
  const [b1, b2] = arrowHeadPoints({ x: 100, y: 100 }, 0, 10)
  assert.ok(b1.x < 100 && b2.x < 100)
  assert.ok(Math.abs(b1.y - 100 + (b2.y - 100)) < 1e-9)
  assert.ok(Math.abs(Math.hypot(b1.x - 100, b1.y - 100) - 10) < 1e-9)
})

// ------------------------------------------------------------- explain turn
test('vision explain turn matches teacher-lane shape (§2.2) with inline image', () => {
  const { pin } = boardWithPin()
  const r = buildExplainTurn({
    pin, sessionId: 's-1', turnId: 7, lane: 'vision', dataUrl: tinyDataUrl,
    studentText: 'sir why is Q_AB not Cp?', boardDigest: 'L3: A: P0, V0  B: 2P0, V0',
  })
  assert.ok(r.ok)
  const req = r.value.request
  assert.equal(req.sessionId, 's-1')
  assert.equal(req.turnId, 7)
  assert.equal(req.tool_choice, 'required')
  assert.equal(req.max_tokens, 1400)
  assert.equal(req.temperature, 0.4)
  assert.deepEqual(req.reasoning, { effort: 'low' })
  const content = req.messages[0].content
  assert.equal(req.messages[0].role, 'user')
  assert.equal(content[0].type, 'text')
  assert.deepEqual(content[1], { type: 'image_url', image_url: { url: tinyDataUrl, detail: 'high' } })
  const text = content[0].type === 'text' ? content[0].text : ''
  assert.match(text, /pin_image with imageId "img-1"/)
  assert.match(text, /normalised coordinates/)
  assert.match(text, /do not invent/)
  assert.match(text, /sir why is Q_AB/)
})

test('vision lane refuses external URLs, missing and oversize images', () => {
  const { pin } = boardWithPin()
  const base = { pin, sessionId: 's', turnId: 1, lane: 'vision' as const }
  const url = buildExplainTurn({ ...base, dataUrl: 'https://example.com/photo.jpg' })
  assert.ok(!url.ok && url.error.code === 'bad-data-url')
  const missing = buildExplainTurn(base)
  assert.ok(!missing.ok && missing.error.code === 'bad-data-url')
  const huge = 'data:image/jpeg;base64,' + 'A'.repeat(Math.ceil((MAX_UPLOAD_BYTES + 100) * 4 / 3))
  const over = buildExplainTurn({ ...base, dataUrl: huge })
  assert.ok(!over.ok && over.error.code === 'image-too-big-to-send')
})

test('OCR tier: text-only payload, honest about invisible diagram; empty OCR refused', () => {
  const { pin } = boardWithPin()
  const r = buildExplainTurn({
    pin, sessionId: 's', turnId: 2, lane: 'ocr',
    ocrText: 'One mole monatomic gas A to B to C. T_C = 4 T_A. Find Q_total / U_A.',
    ocrConfidence: 0.42,
  })
  assert.ok(r.ok)
  const content = r.value.request.messages[0].content
  assert.ok(content.every((c) => c.type === 'text')) // no image part faked
  const all = content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
  assert.match(all, /cannot see the photo/)
  assert.match(all, /Never describe a diagram you cannot see/)
  assert.match(all, /uncertain/)
  assert.ok(r.value.warnings.includes('ocr-low-confidence'))

  const empty = buildExplainTurn({ pin, sessionId: 's', turnId: 2, lane: 'ocr', ocrText: '   ' })
  assert.ok(!empty.ok && empty.error.code === 'no-ocr-text')
  assert.match(empty.error.studentWords, /type the question/)
})

test('explain refused for removed / unreadable pins, with the re-ask words', () => {
  const { state, pin } = boardWithPin()
  const un = setPinStatus(state, pin.imageId, 'unreadable', unreadableReask('dark'))
  assert.ok(un.ok)
  const r = buildExplainTurn({ pin: un.value.pin, sessionId: 's', turnId: 3, lane: 'vision', dataUrl: tinyDataUrl })
  assert.ok(!r.ok && r.error.code === 'pin-unreadable')
  assert.match(r.error.studentWords, /too dark/)
  const removed = removePin(state, pin.imageId)
  assert.ok(removed.ok)
  const r2 = buildExplainTurn({ pin: removed.value.pin, sessionId: 's', turnId: 3, lane: 'vision', dataUrl: tinyDataUrl })
  assert.ok(!r2.ok && r2.error.code === 'pin-removed')
})

test('parseDataUrl sizes decoded bytes and rejects non-image data', () => {
  const r = parseDataUrl(tinyDataUrl)
  assert.ok(r.ok && r.value.mime === 'image/jpeg' && r.value.byteSize === 4)
  assert.ok(!parseDataUrl('data:text/html;base64,PHNjcmlwdD4=').ok)
  assert.ok(!parseDataUrl('data:image/jpeg;base64,').ok)
})

test('unreadable re-asks are specific per cause', () => {
  assert.match(unreadableReask('blurry', 'near the top'), /blurry near the top.*focus/)
  assert.match(unreadableReask('cut-off'), /all options inside the frame/)
  assert.match(unreadableReask('glare'), /tilt the phone/)
  assert.match(unreadableReask('unknown'), /type the question/)
})
