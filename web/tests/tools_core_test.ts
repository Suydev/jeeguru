// web/tests/tools_core_test.ts — run: node web/tests/tools_core_test.ts
import {
  SOCIAL_LIMITS, SOCIAL_PRESETS, buildUtm, cleanUrl, convertUnit, detectFile,
  encodeQr, evaluateExpression, extractHashtags, extractMentions, fancyText,
  formatCaption, formatHashtags, readExif, splitThread, stripMetadata,
} from '../src/lib/toolsCore.ts'

let passed = 0
let failed = 0
function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log('ok', name) }
  else { failed++; console.log('FAIL', name, extra) }
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps

/* detection */
check('detect jpeg', detectFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])).kind === 'jpeg')
check('detect pdf', detectFile(new TextEncoder().encode('%PDF-1.7')).kind === 'pdf')
check('detect json', detectFile(new TextEncoder().encode(' {"a":1}')).kind === 'json')
check('image routes to photo', detectFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47])).tools[0] === 'photo')

/* EXIF: build a tiny JPEG with a hand-made EXIF segment */
function buildJpegWithExif(): Uint8Array {
  // TIFF little-endian: IFD0 {Make="Canon", Model="EOS", GPS ptr}
  // GPS IFD {latRef N, lat 18/1 39/1 444/10, lonRef E, lon 73/1 48/1 432/10}
  const tiff: number[] = []
  const push16 = (v: number) => tiff.push(v & 0xff, (v >> 8) & 0xff)
  const push32 = (v: number) => tiff.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff)
  tiff.push(0x49, 0x49); push16(42); push32(8)
  // IFD0 at 8: 3 entries, next=0. Entries end at 8+2+36+4=50.
  // Strings: "Canon\0" at 50, "EOS R5\0" at 56. GPS IFD at 64.
  push16(3)
  push16(0x010f); push16(2); push32(6); push32(50)
  push16(0x0110); push16(2); push32(7); push32(56)
  push16(0x8825); push16(4); push32(1); push32(64)
  push32(0)
  tiff.push(...new TextEncoder().encode('Canon\0'), ...new TextEncoder().encode('EOS R5\0'))
  while (tiff.length < 64) tiff.push(0)
  // GPS IFD at 64: 4 entries, rationals after: lat at 64+2+48+4=118, lon at 142
  push16(4)
  push16(1); push16(2); push32(2); tiff.push(0x4e, 0, 0, 0) // 'N'
  push16(2); push16(5); push32(3); push32(118)
  push16(3); push16(2); push32(2); tiff.push(0x45, 0, 0, 0) // 'E'
  push16(4); push16(5); push32(3); push32(142)
  push32(0)
  const rational = (n: number, d: number) => { push32(n); push32(d) }
  rational(18, 1); rational(39, 1); rational(444, 10)
  rational(73, 1); rational(48, 1); rational(432, 10)
  const app1 = [0xff, 0xe1, 0, 0, ...new TextEncoder().encode('Exif\0\0'), ...tiff]
  const len = app1.length - 2
  app1[2] = (len >> 8) & 0xff; app1[3] = len & 0xff
  // SOI + APP1 + SOS + fake scan bytes + EOI
  return new Uint8Array([0xff, 0xd8, ...app1, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x11, 0x22, 0xff, 0xd9])
}
const jpeg = buildJpegWithExif()
const exif = readExif(jpeg)
check('exif make', exif.entries.some((e) => e.label === 'Camera make' && e.value === 'Canon'), JSON.stringify(exif.entries))
check('exif model', exif.entries.some((e) => e.value === 'EOS R5'))
check('exif gps', !!exif.gps && near(exif.gps.lat, 18 + 39 / 60 + 44.4 / 3600, 1e-6) && near(exif.gps.lon, 73 + 48 / 60 + 43.2 / 3600, 1e-6), JSON.stringify(exif.gps))
const stripped = stripMetadata(jpeg)
check('strip removes exif', stripped.removed.includes('EXIF/XMP') && !readExif(stripped.bytes).hasExif)
check('strip keeps scan bytes', stripped.bytes.includes(0x11) && stripped.bytes[stripped.bytes.length - 1] === 0xd9)
check('strip shrinks', stripped.bytes.length < jpeg.length)

/* PNG strip */
const pngChunk = (type: string, data: number[]) => {
  const len = data.length
  return [(len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff,
    ...new TextEncoder().encode(type), ...data, 0, 0, 0, 0]
}
const png = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ...pngChunk('IHDR', new Array(13).fill(0)),
  ...pngChunk('tEXt', [...new TextEncoder().encode('Author\0Someone')]),
  ...pngChunk('IDAT', [1, 2, 3]),
  ...pngChunk('IEND', []),
])
const pngStripped = stripMetadata(png)
check('png text stripped', pngStripped.removed.includes('text') && pngStripped.bytes.length < png.length)
check('png idat kept', new TextDecoder().decode(pngStripped.bytes).includes('IDAT'))

/* calculator */
check('calc precedence', evaluateExpression('2+3*4') === 14)
check('calc power right assoc', evaluateExpression('2^3^2') === 512)
check('calc implicit', near(evaluateExpression('2pi'), 2 * Math.PI))
check('calc sin deg', near(evaluateExpression('sin(30)'), 0.5, 1e-12))
check('calc sin rad', near(evaluateExpression('sin(pi/2)', 'rad'), 1, 1e-12))
check('calc factorial', evaluateExpression('5!') === 120)
check('calc ncr', evaluateExpression('ncr(10,3)') === 120)
check('calc log', evaluateExpression('log(1000)') === 3)
check('calc ans', evaluateExpression('ans*2', 'deg', 21) === 42)
check('calc percent', near(evaluateExpression('50%*200'), 100))
let threw = false
try { evaluateExpression('2+*3') } catch { threw = true }
check('calc rejects junk', threw)
threw = false
try { evaluateExpression('process.exit()') } catch { threw = true }
check('calc no eval escape', threw)

/* converter */
check('convert km-h to m/s', near(convertUnit('speed', 36, 'kmh', 'ms'), 10))
check('convert c to f', near(convertUnit('temperature', 100, 'c', 'f'), 212))
check('convert k to c', near(convertUnit('temperature', 273.15, 'k', 'c'), 0))
check('convert ev to j', near(convertUnit('energy', 1, 'ev', 'j'), 1.602176634e-19, 1e-28))
check('convert deg to rad', near(convertUnit('angle', 180, 'deg', 'rad'), Math.PI))

/* QR structure: finder patterns, format BCH, size by version */
const qr = encodeQr('https://jeeguru.dpdns.org')
check('qr size', qr.size === qr.version * 4 + 17)
check('qr finder dark corner', qr.modules[0][0] && qr.modules[0][6] && qr.modules[6][0])
check('qr finder centre', qr.modules[3][3])
check('qr separator light', !qr.modules[7][0] && !qr.modules[0][7])
check('qr dark module', qr.modules[qr.size - 8][8])
const qrLong = encodeQr('x'.repeat(200))
check('qr long text version grows', qrLong.version >= 9, `v${qrLong.version}`)
threw = false
try { encodeQr('x'.repeat(300)) } catch { threw = true }
check('qr too long throws', threw)

/* social tools */
check('social presets exact yt', SOCIAL_PRESETS.find((x) => x.id === 'yt-thumb')?.width === 1280)
check('social presets cover x ig og', ['x-post','ig-story','og','profile'].every((id) => SOCIAL_PRESETS.some((x) => x.id === id)))
check('x limit 280', SOCIAL_LIMITS.find((x) => x.id === 'x')?.limit === 280)
check('hashtags skip pure number', formatHashtags('jee 2027').join(' ') === '#Jee')
check('hashtags camel dedupe', formatHashtags('jee JEE main2027 #physics').join(' ') === '#Jee #Main2027 #Physics', formatHashtags('jee JEE main2027 #physics').join(' '))
check('extract tags', extractHashtags('hi #JEE #jee2027 @a.b @x').join(' ') === '#JEE #jee2027')
check('extract mentions', extractMentions('hi @jeeguru @a.b').join(' ') === '@jeeguru @a.b')
check('caption tidy', formatCaption('a  \r\n\r\n\r\n\r\nb ') === 'a\n\nb')
const thread = splitThread('word '.repeat(120).trim(), 280)
check('thread splits numbered', thread.length > 1 && thread[0].endsWith(`(1/${thread.length})`) && thread.every((t) => t.length <= 280), thread.map((t)=>t.length).join(','))
check('thread short single', splitThread('hello jee').length === 1)
check('clean url strips tracking keeps real', cleanUrl('https://jeeguru.dpdns.org/?utm_source=x&fbclid=1&chapter=vectors') === 'https://jeeguru.dpdns.org/?chapter=vectors')
check('utm build', buildUtm('https://jeeguru.dpdns.org/', 'youtube', 'shorts', 'mock') === 'https://jeeguru.dpdns.org/?utm_source=youtube&utm_medium=shorts&utm_campaign=mock')
check('fancy bold', fancyText('JEE 2027', 'bold') === '\u{1d409}\u{1d404}\u{1d404} \u{1d7d0}\u{1d7ce}\u{1d7d0}\u{1d7d5}', fancyText('JEE 2027','bold'))
check('fancy script exception B', fancyText('B', 'script') === '\u212c')
check('fancy double exception R', fancyText('R', 'doubleStruck') === '\u211d')
check('fancy italic h', fancyText('h', 'italic') === '\u210e')
check('fancy bubble', fancyText('a1', 'bubble') === 'ⓐ①')
check('fancy small caps', fancyText('jee', 'smallCaps') === 'ᴊᴇᴇ')
check('fancy upside', fancyText('jee', 'upsideDown') === 'ǝǝɾ')
check('fancy strike keeps newline', fancyText('a\nb', 'strikethrough') === 'a\u0336\nb\u0336')

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
