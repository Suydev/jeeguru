// web/src/lib/toolsCore.ts
//
// Study Tools core (Suyash, 2026-12-11, after seeing Jellykit):
// the Jellykit lesson is "everything runs in your browser, files
// never leave this device" — adopted as an idea, every line here
// is our own code, no Jellykit code or assets. Pure functions, no
// DOM, so node tests can prove them: universal-drop file
// detection, photo EXIF reading + lossless metadata stripping,
// a safe scientific calculator (own parser, never eval), unit
// conversion, and a QR encoder (byte mode, error level M).

/* ---------------- universal drop: what is this file? ------------ */

export type FileKind =
  | 'jpeg' | 'png' | 'webp' | 'gif' | 'svg' | 'pdf' | 'zip'
  | 'mp3' | 'mp4' | 'wav' | 'json' | 'csv' | 'text' | 'unknown'

export interface DetectedFile {
  kind: FileKind
  label: string
  isImage: boolean
  /** Tool ids that make sense for this file, best first. */
  tools: string[]
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) =>
  sig.every((v, i) => b[at + i] === v)
const ascii = (b: Uint8Array, at: number, len: number) =>
  String.fromCharCode(...b.slice(at, at + len))

export function detectFile(bytes: Uint8Array, name = ''): DetectedFile {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  let kind: FileKind = 'unknown'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) kind = 'jpeg'
  else if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) kind = 'png'
  else if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') kind = 'webp'
  else if (ascii(bytes, 0, 3) === 'GIF') kind = 'gif'
  else if (ascii(bytes, 0, 4) === '%PDF') kind = 'pdf'
  else if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) kind = 'zip'
  else if (ascii(bytes, 0, 3) === 'ID3' || startsWith(bytes, [0xff, 0xfb])) kind = 'mp3'
  else if (ascii(bytes, 4, 4) === 'ftyp') kind = 'mp4'
  else if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE') kind = 'wav'
  else {
    const head = ascii(bytes, 0, Math.min(bytes.length, 512)).trimStart()
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) kind = 'svg'
    else if (head.startsWith('{') || head.startsWith('[')) kind = 'json'
    else if (ext === 'csv' || ext === 'tsv') kind = 'csv'
    else if (ext === 'txt' || ext === 'md' || /^[\x09\x0a\x0d\x20-\x7e]*$/.test(head)) kind = 'text'
  }
  const isImage = ['jpeg', 'png', 'webp', 'gif', 'svg'].includes(kind)
  const labels: Record<FileKind, string> = {
    jpeg: 'JPEG photo', png: 'PNG image', webp: 'WebP image', gif: 'GIF image',
    svg: 'SVG drawing', pdf: 'PDF document', zip: 'ZIP archive', mp3: 'MP3 audio',
    mp4: 'MP4 video', wav: 'WAV audio', json: 'JSON data', csv: 'CSV table',
    text: 'Text file', unknown: 'Unknown file',
  }
  const tools = isImage
    ? ['photo', 'qr']
    : kind === 'text' || kind === 'csv' || kind === 'json'
      ? ['drop', 'qr', 'calculator']
      : ['drop']
  return { kind, label: labels[kind], isImage, tools }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

export function textStats(text: string): { words: number; chars: number; lines: number } {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  return { words, chars: text.length, lines: text ? text.split('\n').length : 0 }
}

/* ---------------- photo EXIF: read + strip ---------------------- */

export interface ExifEntry { label: string; value: string }
export interface ExifResult {
  entries: ExifEntry[]
  /** Decimal latitude/longitude when GPS tags are present. */
  gps: { lat: number; lon: number } | null
  hasExif: boolean
}

const TAG_NAMES: Record<number, string> = {
  0x010f: 'Camera make', 0x0110: 'Camera model', 0x0112: 'Orientation',
  0x011a: 'X resolution', 0x011b: 'Y resolution', 0x0128: 'Resolution unit',
  0x0131: 'Software', 0x0132: 'Date and time', 0x013b: 'Artist',
  0x829a: 'Exposure time', 0x829d: 'F-number', 0x8822: 'Exposure program',
  0x8827: 'ISO', 0x9003: 'Date taken', 0x9004: 'Date digitised',
  0x9201: 'Shutter speed', 0x9202: 'Aperture', 0x9209: 'Flash',
  0x920a: 'Focal length', 0xa002: 'Image width', 0xa003: 'Image height',
  0xa405: 'Focal length (35mm)', 0xa434: 'Lens model', 0xa430: 'Camera owner',
}
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }

function parseTiff(tiff: Uint8Array): ExifResult {
  const entries: ExifEntry[] = []
  let gps: ExifResult['gps'] = null
  if (tiff.length < 8) return { entries, gps, hasExif: false }
  const le = tiff[0] === 0x49 && tiff[1] === 0x49
  const be = tiff[0] === 0x4d && tiff[1] === 0x4d
  if (!le && !be) return { entries, gps, hasExif: false }
  const u16 = (o: number) => (le ? tiff[o] | (tiff[o + 1] << 8) : (tiff[o] << 8) | tiff[o + 1])
  const u32 = (o: number) =>
    le
      ? (tiff[o] | (tiff[o + 1] << 8) | (tiff[o + 2] << 16) | (tiff[o + 3] << 24)) >>> 0
      : ((tiff[o] << 24) | (tiff[o + 1] << 16) | (tiff[o + 2] << 8) | tiff[o + 3]) >>> 0
  const i32 = (o: number) => u32(o) | 0
  if (u16(2) !== 42) return { entries, gps, hasExif: false }

  const readValue = (type: number, count: number, valueOff: number): string => {
    const size = (TYPE_SIZES[type] ?? 1) * count
    const at = size <= 4 ? valueOff : u32(valueOff)
    if (at + size > tiff.length) return ''
    if (type === 2) return ascii(tiff, at, count).replace(/\0+$/, '').trim()
    const nums: number[] = []
    for (let i = 0; i < Math.min(count, 8); i++) {
      if (type === 3) nums.push(u16(at + i * 2))
      else if (type === 4) nums.push(u32(at + i * 4))
      else if (type === 9) nums.push(i32(at + i * 4))
      else if (type === 5 || type === 10) {
        const num = type === 5 ? u32(at + i * 8) : i32(at + i * 8)
        const den = type === 5 ? u32(at + i * 8 + 4) : i32(at + i * 8 + 4)
        nums.push(den ? num / den : 0)
      } else nums.push(tiff[at + i])
    }
    return nums.map((n) => (Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''))).join(', ')
  }

  const gpsParts: Record<number, string> = {}
  const walkIfd = (offset: number, depth: number, isGps = false) => {
    if (depth > 3 || offset + 2 > tiff.length) return
    const count = u16(offset)
    for (let i = 0; i < count; i++) {
      const at = offset + 2 + i * 12
      if (at + 12 > tiff.length) break
      const tag = u16(at)
      const type = u16(at + 2)
      const n = u32(at + 4)
      if (tag === 0x8769 || tag === 0x8825) {
        walkIfd(u32(at + 8), depth + 1, tag === 0x8825)
        continue
      }
      const value = readValue(type, n, at + 8)
      if (!value) continue
      if (isGps) { gpsParts[tag] = value; continue }
      const label = TAG_NAMES[tag]
      if (label) entries.push({ label, value: tag === 0x829d ? `f/${value}` : tag === 0x920a ? `${value} mm` : value })
    }
  }
  walkIfd(u32(4), 0)
  const dms = (s?: string) => {
    if (!s) return null
    const p = s.split(',').map((x) => parseFloat(x))
    return p.length === 3 ? p[0] + p[1] / 60 + p[2] / 3600 : null
  }
  const lat = dms(gpsParts[2])
  const lon = dms(gpsParts[4])
  if (lat !== null && lon !== null) {
    gps = {
      lat: gpsParts[1] === 'S' ? -lat : lat,
      lon: gpsParts[3] === 'W' ? -lon : lon,
    }
    entries.push({ label: 'GPS location', value: `${gps.lat.toFixed(6)}, ${gps.lon.toFixed(6)}` })
  }
  return { entries, gps, hasExif: entries.length > 0 }
}

/** Find and read EXIF in a JPEG, PNG or WebP byte array. */
export function readExif(bytes: Uint8Array): ExifResult {
  const kind = detectFile(bytes).kind
  if (kind === 'jpeg') {
    let at = 2
    while (at + 4 <= bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1]
      if (marker === 0xda) break
      const len = (bytes[at + 2] << 8) | bytes[at + 3]
      if (marker === 0xe1 && ascii(bytes, at + 4, 6) === 'Exif\0\0') {
        return parseTiff(bytes.slice(at + 10, at + 2 + len))
      }
      at += 2 + len
    }
  } else if (kind === 'png') {
    let at = 8
    while (at + 8 <= bytes.length) {
      const len = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
      const type = ascii(bytes, at + 4, 4)
      if (type === 'eXIf') return parseTiff(bytes.slice(at + 8, at + 8 + len))
      at += 12 + len
    }
  } else if (kind === 'webp') {
    let at = 12
    while (at + 8 <= bytes.length) {
      const type = ascii(bytes, at, 4)
      const len = (bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)) >>> 0
      if (type === 'EXIF') return parseTiff(bytes.slice(at + 8, at + 8 + len))
      at += 8 + len + (len % 2)
    }
  }
  return { entries: [], gps: null, hasExif: false }
}

export interface StripResult { bytes: Uint8Array; removed: string[] }

/**
 * Lossless metadata strip: removes metadata segments/chunks only,
 * the picture data itself is copied byte for byte (no re-encode,
 * no quality loss). JPEG: APP1 (EXIF/XMP), APP13, comments.
 * PNG: eXIf + text chunks. WebP: EXIF/XMP chunks + header flags.
 */
export function stripMetadata(bytes: Uint8Array): StripResult {
  const kind = detectFile(bytes).kind
  const removed: string[] = []
  if (kind === 'jpeg') {
    const out: number[] = [0xff, 0xd8]
    let at = 2
    while (at + 4 <= bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1]
      if (marker === 0xda) { // start of scan: copy the rest verbatim
        for (let i = at; i < bytes.length; i++) out.push(bytes[i])
        return { bytes: new Uint8Array(out), removed }
      }
      const len = (bytes[at + 2] << 8) | bytes[at + 3]
      const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe
      if (drop) removed.push(marker === 0xfe ? 'comment' : marker === 0xed ? 'Photoshop data' : 'EXIF/XMP')
      else for (let i = at; i < at + 2 + len; i++) out.push(bytes[i])
      at += 2 + len
    }
    return { bytes: new Uint8Array(out), removed }
  }
  if (kind === 'png') {
    const out: number[] = [...bytes.slice(0, 8)]
    let at = 8
    while (at + 8 <= bytes.length) {
      const len = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
      const type = ascii(bytes, at + 4, 4)
      if (['eXIf', 'tEXt', 'iTXt', 'zTXt'].includes(type)) removed.push(type === 'eXIf' ? 'EXIF' : 'text')
      else for (let i = at; i < at + 12 + len; i++) out.push(bytes[i])
      at += 12 + len
      if (type === 'IEND') break
    }
    return { bytes: new Uint8Array(out), removed }
  }
  if (kind === 'webp') {
    const chunks: Uint8Array[] = []
    let at = 12
    while (at + 8 <= bytes.length) {
      const type = ascii(bytes, at, 4)
      const len = (bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)) >>> 0
      const total = 8 + len + (len % 2)
      if (type === 'EXIF' || type === 'XMP ') removed.push(type.trim())
      else {
        const chunk = bytes.slice(at, at + total)
        if (type === 'VP8X' && chunk.length > 8) chunk[8] &= ~0x0c // clear EXIF+XMP flags
        chunks.push(chunk)
      }
      at += total
    }
    const bodyLen = 4 + chunks.reduce((a, c) => a + c.length, 0)
    const out = new Uint8Array(8 + bodyLen)
    out.set([0x52, 0x49, 0x46, 0x46, bodyLen & 0xff, (bodyLen >> 8) & 0xff, (bodyLen >> 16) & 0xff, (bodyLen >> 24) & 0xff], 0)
    out.set([0x57, 0x45, 0x42, 0x50], 8)
    let pos = 12
    for (const c of chunks) { out.set(c, pos); pos += c.length }
    return { bytes: out, removed }
  }
  return { bytes, removed }
}

/* ---------------- scientific calculator (own parser) ------------ */

export type AngleMode = 'deg' | 'rad'

const FACTORIAL_MAX = 170
function factorial(n: number): number {
  if (n < 0 || !Number.isInteger(n) || n > FACTORIAL_MAX) throw new Error('Factorial needs a whole number 0–170')
  let r = 1
  for (let i = 2; i <= n; i++) r *= i
  return r
}
function nCr(n: number, r: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(r) || r < 0 || r > n) throw new Error('nCr needs whole numbers, r ≤ n')
  r = Math.min(r, n - r)
  let out = 1
  for (let i = 0; i < r; i++) out = (out * (n - i)) / (i + 1)
  return out
}

/**
 * Evaluate a calculator expression safely (recursive descent, no
 * eval): + − × ÷, powers ^ (right-assoc), brackets, implicit
 * multiplication (2π, 3(1+2)), postfix ! and %, constants π e,
 * ans, functions sin cos tan asin acos atan ln log log2 sqrt cbrt
 * abs exp, and ncr(n,r) / npr(n,r). Trig honours deg/rad mode.
 */
export function evaluateExpression(input: string, mode: AngleMode = 'deg', ans = 0): number {
  const s = input.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/π/g, 'pi').replace(/√/g, 'sqrt')
  let i = 0
  const peek = () => s[i]
  const skip = () => { while (s[i] === ' ') i++ }
  const toRad = (x: number) => (mode === 'deg' ? (x * Math.PI) / 180 : x)
  const fromRad = (x: number) => (mode === 'deg' ? (x * 180) / Math.PI : x)
  const FUNCS: Record<string, (x: number) => number> = {
    sin: (x) => Math.sin(toRad(x)), cos: (x) => Math.cos(toRad(x)), tan: (x) => Math.tan(toRad(x)),
    asin: (x) => fromRad(Math.asin(x)), acos: (x) => fromRad(Math.acos(x)), atan: (x) => fromRad(Math.atan(x)),
    ln: Math.log, log: Math.log10, log2: Math.log2, sqrt: Math.sqrt, cbrt: Math.cbrt,
    abs: Math.abs, exp: Math.exp,
  }

  function parseExpr(): number {
    let v = parseTerm()
    for (;;) {
      skip()
      if (peek() === '+') { i++; v += parseTerm() }
      else if (peek() === '-') { i++; v -= parseTerm() }
      else return v
    }
  }
  function parseTerm(): number {
    let v = parsePower()
    for (;;) {
      skip()
      const c = peek()
      if (c === '*') { i++; v *= parsePower() }
      else if (c === '/') { i++; v /= parsePower() }
      else if (c === '(' || (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z')) v *= parsePower() // implicit ×
      else return v
    }
  }
  function parsePower(): number {
    const base = parsePostfix()
    skip()
    if (peek() === '^') { i++; return Math.pow(base, parsePower()) }
    return base
  }
  function parsePostfix(): number {
    let v = parseAtom()
    for (;;) {
      skip()
      if (peek() === '!') { i++; v = factorial(v) }
      else if (peek() === '%') { i++; v = v / 100 }
      else return v
    }
  }
  function parseAtom(): number {
    skip()
    const c = peek()
    if (c === '-') { i++; return -parseAtom() }
    if (c === '+') { i++; return parseAtom() }
    if (c === '(') {
      i++
      const v = parseExpr()
      skip()
      if (peek() !== ')') throw new Error('Missing closing bracket')
      i++
      return v
    }
    if (c >= '0' && c <= '9' || c === '.') {
      const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(s.slice(i))
      if (!m) throw new Error('Bad number')
      i += m[0].length
      return parseFloat(m[0])
    }
    if (c >= 'a' && c <= 'z') {
      const m = /^[a-z][a-z0-9]*/.exec(s.slice(i))
      const name = m![0]
      i += name.length
      if (name === 'pi') return Math.PI
      if (name === 'e') return Math.E
      if (name === 'ans') return ans
      skip()
      if (peek() !== '(') throw new Error(`Unknown name: ${name}`)
      i++
      const arg = parseExpr()
      if (name === 'ncr' || name === 'npr') {
        skip()
        if (peek() !== ',') throw new Error(`${name} needs two numbers: ${name}(n, r)`)
        i++
        const r = parseExpr()
        skip()
        if (peek() !== ')') throw new Error('Missing closing bracket')
        i++
        return name === 'ncr' ? nCr(arg, r) : nCr(arg, r) * factorial(r)
      }
      skip()
      if (peek() !== ')') throw new Error('Missing closing bracket')
      i++
      const fn = FUNCS[name]
      if (!fn) throw new Error(`Unknown function: ${name}`)
      return fn(arg)
    }
    throw new Error(c ? `Unexpected: ${c}` : 'Expression ended early')
  }

  const value = parseExpr()
  skip()
  if (i < s.length) throw new Error(`Unexpected: ${s.slice(i)}`)
  if (!Number.isFinite(value)) throw new Error('Result is not a finite number')
  return value
}

/* ---------------- unit converter -------------------------------- */

export interface UnitDef { id: string; label: string; toBase: number }
export interface UnitCategory { id: string; label: string; units: UnitDef[] }

const u = (id: string, label: string, toBase: number): UnitDef => ({ id, label, toBase })

export const UNIT_CATEGORIES: UnitCategory[] = [
  { id: 'length', label: 'Length', units: [u('mm', 'Millimetre', 0.001), u('cm', 'Centimetre', 0.01), u('m', 'Metre', 1), u('km', 'Kilometre', 1000), u('in', 'Inch', 0.0254), u('ft', 'Foot', 0.3048), u('mi', 'Mile', 1609.344), u('angstrom', 'Ångström', 1e-10), u('nm', 'Nanometre', 1e-9)] },
  { id: 'mass', label: 'Mass', units: [u('mg', 'Milligram', 1e-6), u('g', 'Gram', 0.001), u('kg', 'Kilogram', 1), u('t', 'Tonne', 1000), u('lb', 'Pound', 0.45359237), u('amu', 'Atomic mass unit', 1.6605390666e-27)] },
  { id: 'temperature', label: 'Temperature', units: [u('c', 'Celsius °C', 1), u('f', 'Fahrenheit °F', 1), u('k', 'Kelvin K', 1)] },
  { id: 'area', label: 'Area', units: [u('cm2', 'cm²', 1e-4), u('m2', 'm²', 1), u('ha', 'Hectare', 1e4), u('km2', 'km²', 1e6), u('acre', 'Acre', 4046.8564224)] },
  { id: 'volume', label: 'Volume', units: [u('ml', 'Millilitre', 1e-6), u('l', 'Litre', 1e-3), u('m3', 'm³', 1), u('cm3', 'cm³', 1e-6)] },
  { id: 'speed', label: 'Speed', units: [u('ms', 'm/s', 1), u('kmh', 'km/h', 1000 / 3600), u('mph', 'mph', 0.44704), u('c', 'Speed of light', 299792458)] },
  { id: 'energy', label: 'Energy', units: [u('j', 'Joule', 1), u('kj', 'Kilojoule', 1000), u('cal', 'Calorie', 4.184), u('kcal', 'Kilocalorie', 4184), u('ev', 'Electronvolt', 1.602176634e-19), u('kwh', 'kWh', 3.6e6)] },
  { id: 'pressure', label: 'Pressure', units: [u('pa', 'Pascal', 1), u('kpa', 'Kilopascal', 1000), u('bar', 'Bar', 1e5), u('atm', 'Atmosphere', 101325), u('mmhg', 'mmHg / torr', 133.322)] },
  { id: 'angle', label: 'Angle', units: [u('deg', 'Degree', Math.PI / 180), u('rad', 'Radian', 1), u('grad', 'Gradian', Math.PI / 200), u('rev', 'Revolution', 2 * Math.PI)] },
  { id: 'data', label: 'Data', units: [u('b', 'Byte', 1), u('kb', 'Kilobyte', 1e3), u('mb', 'Megabyte', 1e6), u('gb', 'Gigabyte', 1e9), u('kib', 'Kibibyte', 1024), u('mib', 'Mebibyte', 1024 ** 2), u('gib', 'Gibibyte', 1024 ** 3)] },
  { id: 'time', label: 'Time', units: [u('ms', 'Millisecond', 0.001), u('s', 'Second', 1), u('min', 'Minute', 60), u('h', 'Hour', 3600), u('d', 'Day', 86400)] },
]

export function convertUnit(categoryId: string, value: number, fromId: string, toId: string): number {
  if (categoryId === 'temperature') {
    const celsius = fromId === 'c' ? value : fromId === 'f' ? ((value - 32) * 5) / 9 : value - 273.15
    return toId === 'c' ? celsius : toId === 'f' ? (celsius * 9) / 5 + 32 : celsius + 273.15
  }
  const cat = UNIT_CATEGORIES.find((c) => c.id === categoryId)
  const from = cat?.units.find((x) => x.id === fromId)
  const to = cat?.units.find((x) => x.id === toId)
  if (!cat || !from || !to) throw new Error('Unknown unit')
  return (value * from.toBase) / to.toBase
}

/* ---------------- QR encoder (byte mode, level M) --------------- */

// Galois field tables for Reed–Solomon over GF(256), poly 0x11d.
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}
const gfMul = (a: number, b: number) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0)

function rsDivisor(degree: number): number[] {
  const result = new Array(degree).fill(0)
  result[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root)
      if (j + 1 < result.length) result[j] ^= result[j + 1]
    }
    root = gfMul(root, 0x02)
  }
  return result
}
function rsRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array(divisor.length).fill(0)
  for (const b of data) {
    const factor = b ^ result.shift()!
    result.push(0)
    divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor) })
  }
  return result
}

interface QrSpec {
  total: number; ecPerBlock: number
  groups: [number, number][] // [block count, data codewords per block]
  align: number[]; remainder: number
}
// Error level M, versions 1–10 (ISO/IEC 18004 table values).
const QR_M: QrSpec[] = [
  { total: 26, ecPerBlock: 10, groups: [[1, 16]], align: [], remainder: 0 },
  { total: 44, ecPerBlock: 16, groups: [[1, 28]], align: [6, 18], remainder: 7 },
  { total: 70, ecPerBlock: 26, groups: [[1, 44]], align: [6, 22], remainder: 7 },
  { total: 100, ecPerBlock: 18, groups: [[2, 32]], align: [6, 26], remainder: 7 },
  { total: 134, ecPerBlock: 24, groups: [[2, 43]], align: [6, 30], remainder: 7 },
  { total: 172, ecPerBlock: 16, groups: [[4, 27]], align: [6, 34], remainder: 7 },
  { total: 196, ecPerBlock: 18, groups: [[4, 31]], align: [6, 22, 38], remainder: 0 },
  { total: 242, ecPerBlock: 22, groups: [[2, 38], [2, 39]], align: [6, 24, 42], remainder: 0 },
  { total: 292, ecPerBlock: 22, groups: [[3, 36], [2, 37]], align: [6, 26, 46], remainder: 0 },
  { total: 346, ecPerBlock: 26, groups: [[4, 43], [1, 44]], align: [6, 28, 50], remainder: 0 },
]

export interface QrCode { version: number; size: number; modules: boolean[][] }

/** Encode text (UTF-8) as a QR code, byte mode, error level M. */
export function encodeQr(text: string): QrCode {
  const data = [...new TextEncoder().encode(text)]
  if (!data.length) throw new Error('Nothing to encode')
  let version = 0
  let spec: QrSpec | null = null
  for (let v = 1; v <= 10; v++) {
    const s = QR_M[v - 1]
    const dataCw = s.groups.reduce((a, [n, d]) => a + n * d, 0)
    const headerBits = 4 + (v >= 10 ? 16 : 8)
    if (headerBits + data.length * 8 <= dataCw * 8) { version = v; spec = s; break }
  }
  if (!spec) throw new Error('Text too long for one QR code (max about 213 bytes)')

  // Bitstream: mode 0100, length, bytes, terminator, pad bytes.
  const bits: number[] = []
  const push = (value: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }
  push(0b0100, 4)
  push(data.length, version >= 10 ? 16 : 8)
  data.forEach((b) => push(b, 8))
  const dataCwTotal = spec.groups.reduce((a, [n, d]) => a + n * d, 0)
  const capacity = dataCwTotal * 8
  push(0, Math.min(4, capacity - bits.length))
  while (bits.length % 8) bits.push(0)
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8)
  const dataCw: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    dataCw.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0))
  }

  // Split into blocks, compute ECC, interleave.
  const divisor = rsDivisor(spec.ecPerBlock)
  const blocks: { data: number[]; ecc: number[] }[] = []
  let at = 0
  for (const [count, per] of spec.groups) {
    for (let i = 0; i < count; i++) {
      const block = dataCw.slice(at, at + per)
      at += per
      blocks.push({ data: block, ecc: rsRemainder(block, divisor) })
    }
  }
  const finalCw: number[] = []
  const maxData = Math.max(...blocks.map((b) => b.data.length))
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) finalCw.push(b.data[i])
  for (let i = 0; i < spec.ecPerBlock; i++) for (const b of blocks) finalCw.push(b.ecc[i])

  // Module matrix with function patterns.
  const size = version * 4 + 17
  const modules: (boolean | null)[][] = Array.from({ length: size }, () => new Array(size).fill(null))
  const set = (x: number, y: number, v: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) modules[y][x] = v
  }
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy))
      set(cx + dx, cy + dy, d !== 2 && d !== 4)
    }
  }
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4)
  for (let i = 0; i < size; i++) {
    if (modules[6][i] === null) modules[6][i] = i % 2 === 0
    if (modules[i][6] === null) modules[i][6] = i % 2 === 0
  }
  for (const cy of spec.align) for (const cx of spec.align) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    }
  }
  set(8, size - 8, true) // dark module
  // Reserve format information cells.
  for (let i = 0; i < 9; i++) {
    if (modules[8][i] === null) modules[8][i] = false
    if (modules[i][8] === null) modules[i][8] = false
  }
  for (let i = 0; i < 8; i++) {
    if (modules[8][size - 1 - i] === null) modules[8][size - 1 - i] = false
    if (modules[size - 1 - i][8] === null) modules[size - 1 - i][8] = false
  }
  if (version >= 7) {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
      modules[i][size - 11 + j] = false
      modules[size - 11 + j][i] = false
    }
  }

  // Place data bits in the zigzag, trying all 8 masks and keeping
  // the one with the lowest penalty (standard scoring, simplified
  // to runs + 2x2 blocks + dark ratio — any mask is decodable,
  // penalty only picks the cleanest).
  const dataBits: number[] = []
  finalCw.forEach((b) => { for (let i = 7; i >= 0; i--) dataBits.push((b >>> i) & 1) })
  for (let i = 0; i < spec.remainder; i++) dataBits.push(0)
  const MASKS: ((x: number, y: number) => boolean)[] = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ]
  const formatBits = (mask: number) => {
    const data5 = mask // error level M indicator bits are 00
    let rem = data5
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
    return ((data5 << 10) | rem) ^ 0x5412
  }
  const drawFormat = (m: boolean[][], mask: number) => {
    const bits15 = formatBits(mask)
    const bit = (i: number) => ((bits15 >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) m[i][8] = bit(i)
    m[7][8] = bit(6); m[8][8] = bit(7); m[8][7] = bit(8)
    for (let i = 9; i < 15; i++) m[8][14 - i] = bit(i)
    for (let i = 0; i < 8; i++) m[8][size - 1 - i] = bit(i)
    for (let i = 8; i < 15; i++) m[size - 15 + i][8] = bit(i)
    m[size - 8][8] = true
  }
  const drawVersion = (m: boolean[][]) => {
    if (version < 7) return
    let rem = version
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const bits18 = (version << 12) | rem
    for (let i = 0; i < 18; i++) {
      const v = ((bits18 >>> i) & 1) === 1
      m[Math.floor(i / 3)][size - 11 + (i % 3)] = v
      m[size - 11 + (i % 3)][Math.floor(i / 3)] = v
    }
  }
  const penalty = (m: boolean[][]) => {
    let score = 0
    const lines = [...m, ...m[0].map((_, x) => m.map((row) => row[x]))]
    for (const line of lines) {
      let run = 1
      for (let i = 1; i <= line.length; i++) {
        if (i < line.length && line[i] === line[i - 1]) run++
        else { if (run >= 5) score += 3 + (run - 5); run = 1 }
      }
    }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3
    }
    const dark = m.flat().filter(Boolean).length
    score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10
    return score
  }

  let best: boolean[][] | null = null
  let bestScore = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const m = modules.map((row) => row.map((v) => v ?? false))
    let bitAt = 0
    let upward = true
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5
      for (let vert = 0; vert < size; vert++) {
        const y = upward ? size - 1 - vert : vert
        for (const x of [right, right - 1]) {
          if (modules[y][x] === null) {
            let v = bitAt < dataBits.length ? dataBits[bitAt++] === 1 : false
            if (MASKS[mask](x, y)) v = !v
            m[y][x] = v
          }
        }
      }
      upward = !upward
    }
    drawFormat(m, mask)
    drawVersion(m)
    const score = penalty(m)
    if (score < bestScore) { bestScore = score; best = m }
  }
  return { version, size, modules: best! }
}

/* ---------------- social tools (Jellykit social lesson, own code) ---- */

export interface SocialPreset { id: string; label: string; width: number; height: number; note: string }
export const SOCIAL_PRESETS: SocialPreset[] = [
  { id: 'ig-post', label: 'Instagram post', width: 1080, height: 1080, note: 'Square feed post' },
  { id: 'ig-story', label: 'Instagram story / reel cover', width: 1080, height: 1920, note: 'Keep text away from top and bottom edges' },
  { id: 'x-post', label: 'X post image', width: 1600, height: 900, note: 'In-feed, no crop surprise' },
  { id: 'x-header', label: 'X header', width: 1500, height: 500, note: 'Profile picture covers bottom-left' },
  { id: 'yt-thumb', label: 'YouTube thumbnail', width: 1280, height: 720, note: 'Big readable words, few of them' },
  { id: 'yt-banner', label: 'YouTube banner', width: 2560, height: 1440, note: 'Safe centre is about 1235x338' },
  { id: 'og', label: 'Link preview (OG)', width: 1200, height: 630, note: 'WhatsApp / X / LinkedIn link card' },
  { id: 'linkedin-post', label: 'LinkedIn post', width: 1200, height: 627, note: 'Feed image' },
  { id: 'linkedin-banner', label: 'LinkedIn banner', width: 1584, height: 396, note: 'Profile background' },
  { id: 'profile', label: 'Profile picture', width: 800, height: 800, note: 'Square, shown round most places' },
]

export const SOCIAL_LIMITS: { id: string; label: string; limit: number }[] = [
  { id: 'x', label: 'X post', limit: 280 },
  { id: 'threads', label: 'Threads post', limit: 500 },
  { id: 'ig-caption', label: 'Instagram caption', limit: 2200 },
  { id: 'ig-bio', label: 'Instagram bio', limit: 150 },
  { id: 'linkedin', label: 'LinkedIn post', limit: 3000 },
  { id: 'tiktok', label: 'TikTok caption', limit: 2200 },
  { id: 'yt-title', label: 'YouTube title', limit: 100 },
  { id: 'yt-desc', label: 'YouTube description', limit: 5000 },
]

/** Words -> clean unique #CamelCase hashtags. */
export function formatHashtags(input: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of input.split(/[\s,]+/)) {
    const clean = raw.replace(/^#+/, '').replace(/[^A-Za-z0-9_]/g, '')
    if (!clean || /^\d/.test(clean)) continue // hashtags cannot start with a number
    const tag = '#' + clean.charAt(0).toUpperCase() + clean.slice(1)
    const key = tag.toLowerCase()
    if (!seen.has(key)) { seen.add(key); out.push(tag) }
  }
  return out
}

export function extractHashtags(text: string): string[] {
  return [...new Set(text.match(/#[A-Za-z0-9_]+/g) ?? [])]
}
export function extractMentions(text: string): string[] {
  return [...new Set(text.match(/@[A-Za-z0-9_.]+/g) ?? [])]
}

/** Caption with safe line breaks: blank lines kept, trailing spaces gone. */
export function formatCaption(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Split long text into numbered posts that each fit the limit. */
export function splitThread(text: string, limit = 280): string[] {
  const words = formatCaption(text).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const chunks: string[] = []
  let cur = ''
  for (const w of words) {
    // reserve room for " (12/12)" suffix
    const trial = cur ? `${cur} ${w}` : w
    if (trial.length + 8 <= limit || !cur) cur = trial
    else { chunks.push(cur); cur = w }
  }
  if (cur) chunks.push(cur)
  if (chunks.length === 1) return chunks
  return chunks.map((c, i) => `${c} (${i + 1}/${chunks.length})`)
}

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|dclid$|msclkid$|mc_cid$|mc_eid$|igshid$|si$|feature$|ref$|ref_src$|_hsenc$|_hsmi$|vero_|oly_|__s$|yclid$|twclid$|ttclid$)/
/** Strip tracking parameters from a link; keep the real ones. */
export function cleanUrl(input: string): string {
  const url = new URL(input.trim())
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key)
  }
  return url.toString()
}

export function buildUtm(base: string, source: string, medium: string, campaign: string): string {
  const url = new URL(base.trim())
  if (source.trim()) url.searchParams.set('utm_source', source.trim())
  if (medium.trim()) url.searchParams.set('utm_medium', medium.trim())
  if (campaign.trim()) url.searchParams.set('utm_campaign', campaign.trim())
  return url.toString()
}

/* Unicode fancy text: maps A-Z a-z 0-9 into styled alphabets. */
const FANCY: Record<string, { upper: number; lower: number; digit?: number }> = {
  bold: { upper: 0x1d400, lower: 0x1d41a, digit: 0x1d7ce },
  italic: { upper: 0x1d434, lower: 0x1d44e },
  boldItalic: { upper: 0x1d468, lower: 0x1d482 },
  script: { upper: 0x1d49c, lower: 0x1d4b6 },
  monospace: { upper: 0x1d670, lower: 0x1d68a, digit: 0x1d7f6 },
  doubleStruck: { upper: 0x1d538, lower: 0x1d552, digit: 0x1d7d8 },
}
const FANCY_EXCEPTIONS: Record<string, string> = {
  // script capitals that live in Letterlike Symbols instead
  B: '\u212c', E: '\u2130', F: '\u2131', H: '\u210b', I: '\u2110',
  L: '\u2112', M: '\u2133', R: '\u211b', e: '\u212f', g: '\u210a', o: '\u2134',
  h: '\u210e', // italic h is Planck constant
}
export const FANCY_STYLES = [
  { id: 'bold', label: 'Bold' }, { id: 'italic', label: 'Italic' },
  { id: 'boldItalic', label: 'Bold italic' }, { id: 'script', label: 'Script' },
  { id: 'monospace', label: 'Monospace' }, { id: 'doubleStruck', label: 'Double-struck' },
  { id: 'smallCaps', label: 'Small caps' }, { id: 'bubble', label: 'Bubble' },
  { id: 'strikethrough', label: 'Strikethrough' }, { id: 'upsideDown', label: 'Upside down' },
] as const

const DOUBLE_EXCEPTIONS: Record<string, string> = {
  C: '\u2102', H: '\u210d', N: '\u2115', P: '\u2119', Q: '\u211a', R: '\u211d', Z: '\u2124',
}
const SMALL_CAPS = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'
const UPSIDE = 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz'
export function fancyText(text: string, style: string): string {
  if (style === 'smallCaps') {
    return [...text].map((c) => {
      const i = c.toLowerCase().charCodeAt(0) - 97
      return i >= 0 && i < 26 && /[a-z]/i.test(c) ? SMALL_CAPS[i] : c
    }).join('')
  }
  if (style === 'bubble') {
    return [...text].map((c) => {
      if (/[a-z]/i.test(c)) return String.fromCodePoint(0x24d0 + c.toLowerCase().charCodeAt(0) - 97)
      if (c >= '1' && c <= '9') return String.fromCodePoint(0x2460 + c.charCodeAt(0) - 49)
      if (c === '0') return '⓪'
      return c
    }).join('')
  }
  if (style === 'strikethrough') return [...text].map((c) => (c === '\n' ? c : c + '\u0336')).join('')
  if (style === 'upsideDown') {
    return [...text].reverse().map((c) => {
      const i = c.toLowerCase().charCodeAt(0) - 97
      if (i >= 0 && i < 26 && /[a-z]/i.test(c)) return UPSIDE[i]
      if (c >= '0' && c <= '9') return '0ƖᄅƐㄣϛ9ㄥ86'[c.charCodeAt(0) - 48]
      return c
    }).join('')
  }
  const map = FANCY[style]
  if (!map) return text
  return [...text].map((c) => {
    if (style === 'script' && FANCY_EXCEPTIONS[c]) return FANCY_EXCEPTIONS[c]
    if (style === 'doubleStruck' && DOUBLE_EXCEPTIONS[c]) return DOUBLE_EXCEPTIONS[c]
    if (style === 'italic' && c === 'h') return FANCY_EXCEPTIONS.h
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(map.upper + c.charCodeAt(0) - 65)
    if (c >= 'a' && c <= 'z') return String.fromCodePoint(map.lower + c.charCodeAt(0) - 97)
    if (map.digit && c >= '0' && c <= '9') return String.fromCodePoint(map.digit + c.charCodeAt(0) - 48)
    return c
  }).join('')
}
