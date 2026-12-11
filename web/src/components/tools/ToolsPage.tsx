// web/src/components/tools/ToolsPage.tsx
//
// Study Tools (Suyash, 2026-12-11, after seeing Jellykit): the
// adopted idea is "everything runs in your browser, files never
// leave this device" — universal drop that figures out what a
// file is, photo EXIF view + lossless metadata removal, image
// compress/convert, scientific calculator, unit converter and QR
// maker. All logic is our own code in lib/toolsCore; nothing is
// uploaded anywhere, downloads are made on the device.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Calculator, Download, Image as ImageIcon, QrCode, Repeat,
  Share2, ShieldCheck, Upload, Wrench, X,
} from 'lucide-react'
import {
  FANCY_STYLES, SOCIAL_LIMITS, SOCIAL_PRESETS, UNIT_CATEGORIES, buildUtm,
  cleanUrl, convertUnit, detectFile, encodeQr, evaluateExpression,
  extractHashtags, extractMentions, fancyText, formatBytes, formatCaption,
  formatHashtags, readExif, splitThread, stripMetadata, textStats,
  type AngleMode, type DetectedFile, type ExifResult,
} from '@/lib/toolsCore'

type ToolId = 'drop' | 'photo' | 'calculator' | 'converter' | 'qr' | 'social'

const TOOLS: { id: ToolId; label: string; icon: typeof Upload }[] = [
  { id: 'drop', label: 'Drop anything', icon: Upload },
  { id: 'photo', label: 'Photo', icon: ImageIcon },
  { id: 'calculator', label: 'Calculator', icon: Calculator },
  { id: 'converter', label: 'Converter', icon: Repeat },
  { id: 'qr', label: 'QR maker', icon: QrCode },
  { id: 'social', label: 'Social', icon: Share2 },
]

interface LoadedFile {
  name: string
  bytes: Uint8Array
  detected: DetectedFile
  url: string | null
}

function download(bytes: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

const card = 'rounded-2xl border border-border bg-panel p-4 sm:p-5'
const chip = (active: boolean) =>
  `inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-ui font-medium whitespace-nowrap transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight focus-visible:outline-none ${
    active ? 'bg-highlight text-on-highlight' : 'border border-border-interactive text-foreground hover:bg-raised'
  }`
const primaryBtn =
  'inline-flex min-h-11 items-center gap-2 rounded-full bg-highlight px-4 text-ui font-semibold text-on-highlight transition-transform duration-state active:scale-[0.98] motion-reduce:transition-none disabled:opacity-50'
const ghostBtn =
  'inline-flex min-h-11 items-center gap-2 rounded-full border border-border-interactive px-4 text-ui font-medium text-foreground transition-colors duration-state hover:bg-raised disabled:opacity-50'
const inputCls =
  'h-11 w-full rounded-lg border border-input bg-raised px-3 text-ui text-foreground outline-none transition-colors duration-state placeholder:text-ink-3 focus:border-highlight focus:ring-2 focus:ring-highlight/20'

export function ToolsPage({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [tool, setTool] = useState<ToolId>('drop')
  const [file, setFile] = useState<LoadedFile | null>(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const loadFile = useCallback(async (f: File) => {
    const bytes = new Uint8Array(await f.arrayBuffer())
    const detected = detectFile(bytes, f.name)
    setFile((old) => {
      if (old?.url) URL.revokeObjectURL(old.url)
      return {
        name: f.name,
        bytes,
        detected,
        url: detected.isImage ? URL.createObjectURL(f) : null,
      }
    })
    if (detected.isImage) setTool('photo')
  }, [])

  // Paste a screenshot anywhere on the page and it lands in Drop.
  useEffect(() => {
    if (!open) return
    const onPaste = (e: ClipboardEvent) => {
      const f = e.clipboardData?.files?.[0]
      if (f) void loadFile(f)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [open, loadFile])

  if (!open) return null

  return (
    <div className="mx-auto w-full max-w-[880px] px-4 pt-6 pb-16 animate-in fade-in slide-in-from-bottom-2 duration-150 motion-reduce:animate-none sm:px-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">Study tools</p>
          <h2 className="mt-1 flex flex-wrap items-center gap-2 font-serif text-display font-semibold tracking-[-0.02em]">
            <Wrench className="size-5 text-highlight" aria-hidden />
            Tools
            <span className="rounded-full bg-highlight px-2 py-0.5 font-sans text-[10px] font-bold tracking-[0.08em] text-on-highlight uppercase">
              New
            </span>
          </h2>
          <p className="mt-1 flex max-w-[62ch] items-center gap-1.5 text-ui text-ink-2">
            <ShieldCheck className="size-4 shrink-0 text-highlight" aria-hidden />
            Everything runs in your browser. Files never leave this device.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label="Close Tools"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-interactive text-foreground transition-colors duration-state hover:bg-raised"
        >
          <X className="size-4" />
        </button>
      </header>

      <div role="group" aria-label="Choose a tool" className="mt-6 flex gap-2 overflow-x-auto pb-1">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" aria-pressed={tool === t.id} onClick={() => setTool(t.id)} className={chip(tool === t.id)}>
            <t.icon className="size-4" aria-hidden />
            {t.label}
          </button>
        ))}
      </div>

      <input
        ref={inputRef}
        type="file"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void loadFile(f)
          e.target.value = ''
        }}
      />

      <div className="mt-4">
        {tool === 'drop' && (
          <DropTool
            file={file}
            dragging={dragging}
            setDragging={setDragging}
            pick={() => inputRef.current?.click()}
            loadFile={loadFile}
            goTool={setTool}
          />
        )}
        {tool === 'photo' && <PhotoTool file={file} pick={() => inputRef.current?.click()} />}
        {tool === 'calculator' && <CalculatorTool />}
        {tool === 'converter' && <ConverterTool />}
        {tool === 'qr' && <QrTool />}
        {tool === 'social' && <SocialTool file={file} pick={() => inputRef.current?.click()} />}
      </div>
    </div>
  )
}

/* ---------------- universal drop -------------------------------- */

function DropTool({
  file, dragging, setDragging, pick, loadFile, goTool,
}: {
  file: LoadedFile | null
  dragging: boolean
  setDragging: (v: boolean) => void
  pick: () => void
  loadFile: (f: File) => Promise<void>
  goTool: (t: ToolId) => void
}) {
  const [hash, setHash] = useState<string | null>(null)
  useEffect(() => {
    setHash(null)
    if (!file) return
    let live = true
    void crypto.subtle.digest('SHA-256', file.bytes as BufferSource).then((buf) => {
      if (live) setHash([...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''))
    })
    return () => { live = false }
  }, [file])

  const text = useMemo(() => {
    if (!file || !['text', 'csv', 'json', 'svg'].includes(file.detected.kind)) return null
    return new TextDecoder().decode(file.bytes.slice(0, 200_000))
  }, [file])
  const stats = text ? textStats(text) : null

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={pick}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const f = e.dataTransfer.files?.[0]
          if (f) void loadFile(f)
        }}
        className={`flex min-h-44 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight focus-visible:outline-none ${
          dragging ? 'border-highlight bg-highlight/10' : 'border-border-interactive bg-panel hover:bg-raised'
        }`}
      >
        <Upload className="size-8 text-highlight" aria-hidden />
        <span className="font-serif text-lg font-semibold text-foreground">Drop anything</span>
        <span className="max-w-[44ch] text-ui text-ink-2">
          Photo, PDF, notes, screenshot — we figure out what it is. Or tap to pick, or paste.
          Nothing leaves this device.
        </span>
      </button>

      {file && (
        <section className={card} aria-label="Dropped file">
          <div className="flex flex-wrap items-start gap-4">
            {file.url && (
              <img src={file.url} alt="" className="max-h-36 w-auto rounded-lg border border-border object-contain" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-ui font-semibold text-foreground">{file.name}</p>
              <p className="mt-1 text-ui text-ink-2">
                {file.detected.label} · {formatBytes(file.bytes.length)}
                {stats && ` · ${stats.words} words · ${stats.lines} lines`}
              </p>
              {hash && (
                <p className="mt-2 font-mono text-meta break-all text-ink-3">
                  SHA-256 {hash}
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {file.detected.isImage && (
                  <button type="button" className={primaryBtn} onClick={() => goTool('photo')}>
                    <ImageIcon className="size-4" aria-hidden /> Photo tools
                  </button>
                )}
                <button type="button" className={ghostBtn} onClick={() => goTool('qr')}>
                  <QrCode className="size-4" aria-hidden /> Make QR
                </button>
                <button type="button" className={ghostBtn} onClick={() => goTool('calculator')}>
                  <Calculator className="size-4" aria-hidden /> Calculator
                </button>
              </div>
            </div>
          </div>
          {text && (
            <pre className="mt-4 max-h-56 overflow-auto rounded-lg bg-raised p-3 font-mono text-meta whitespace-pre-wrap text-ink-2">
              {text.slice(0, 4000)}
            </pre>
          )}
        </section>
      )}
    </div>
  )
}

/* ---------------- photo: EXIF + compress ------------------------ */

function PhotoTool({ file, pick }: { file: LoadedFile | null; pick: () => void }) {
  const [quality, setQuality] = useState(80)
  const [maxWidth, setMaxWidth] = useState(1600)
  const [format, setFormat] = useState<'image/jpeg' | 'image/webp' | 'image/png'>('image/jpeg')
  const [result, setResult] = useState<{ size: number; url: string; blob: Blob; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const exif: ExifResult | null = useMemo(
    () => (file?.detected.isImage ? readExif(file.bytes) : null),
    [file],
  )

  if (!file?.detected.isImage) {
    return (
      <section className={card}>
        <p className="font-serif text-lg font-semibold text-foreground">Pick a photo first</p>
        <p className="mt-1 max-w-[62ch] text-ui text-ink-2">
          See what your photo reveals (camera, time, GPS), remove that data without losing
          quality, or compress it smaller for sharing. All on this device.
        </p>
        <button type="button" className={`${primaryBtn} mt-4`} onClick={pick}>
          <Upload className="size-4" aria-hidden /> Choose photo
        </button>
      </section>
    )
  }

  const cleanName = file.name.replace(/(\.[^.]+)?$/, '-clean$1')
  const removeMetadata = () => {
    const stripped = stripMetadata(file.bytes)
    if (!stripped.removed.length) {
      setNote('No metadata found — this photo is already clean.')
      return
    }
    download(stripped.bytes as BlobPart, cleanName, file.detected.kind === 'png' ? 'image/png' : file.detected.kind === 'webp' ? 'image/webp' : 'image/jpeg')
    setNote(`Removed ${[...new Set(stripped.removed)].join(', ')} — picture data untouched, saved ${formatBytes(file.bytes.length - stripped.bytes.length)}.`)
  }

  const compress = async () => {
    setBusy(true)
    setNote(null)
    try {
      const bitmap = await createImageBitmap(new Blob([file.bytes as BlobPart]))
      const scale = Math.min(1, maxWidth / bitmap.width)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const ctx = canvas.getContext('2d')!
      if (format === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height) }
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, format, quality / 100))
      if (!blob) throw new Error('no blob')
      const ext = format === 'image/jpeg' ? 'jpg' : format.split('/')[1]
      setResult({
        size: blob.size,
        url: URL.createObjectURL(blob),
        blob,
        name: file.name.replace(/\.[^.]+$/, '') + `-small.${ext}`,
      })
    } catch {
      setNote('Could not compress this image in the browser.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className={card} aria-label="Photo details">
        <div className="flex flex-wrap items-start gap-4">
          {file.url && <img src={file.url} alt="" className="max-h-44 w-auto rounded-lg border border-border object-contain" />}
          <div className="min-w-0 flex-1">
            <p className="truncate text-ui font-semibold text-foreground">{file.name}</p>
            <p className="mt-1 text-ui text-ink-2">{file.detected.label} · {formatBytes(file.bytes.length)}</p>
            {exif?.gps && (
              <p className="mt-2 rounded-lg bg-highlight/10 p-3 text-ui text-foreground">
                This photo carries your GPS location ({exif.gps.lat.toFixed(4)}, {exif.gps.lon.toFixed(4)}).
                Remove metadata before sharing it.
              </p>
            )}
          </div>
        </div>
        {exif && exif.entries.length > 0 ? (
          <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {exif.entries.map((e) => (
              <div key={e.label} className="flex items-baseline justify-between gap-3 border-b border-border pb-1.5">
                <dt className="text-meta text-ink-3">{e.label}</dt>
                <dd className="text-right text-ui text-foreground">{e.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-4 text-ui text-ink-2">No EXIF data in this photo — nothing hidden to reveal.</p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={primaryBtn} onClick={removeMetadata}>
            <ShieldCheck className="size-4" aria-hidden /> Remove metadata (lossless)
          </button>
          <button type="button" className={ghostBtn} onClick={pick}>Choose another</button>
        </div>
        {note && <p className="mt-3 text-ui text-ink-2" role="status">{note}</p>}
      </section>

      <section className={card} aria-label="Compress photo">
        <p className="font-serif text-lg font-semibold text-foreground">Compress / convert</p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block">
            <span className="text-meta font-medium text-ink-2">Quality {quality}%</span>
            <input type="range" min={30} max={95} value={quality} onChange={(e) => setQuality(+e.target.value)}
              className="mt-2 w-full accent-highlight" aria-label="Compression quality" />
          </label>
          <label className="block">
            <span className="text-meta font-medium text-ink-2">Max width</span>
            <select value={maxWidth} onChange={(e) => setMaxWidth(+e.target.value)} className={`${inputCls} mt-1`} aria-label="Maximum width">
              {[800, 1200, 1600, 2400, 4000].map((w) => <option key={w} value={w}>{w}px</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-meta font-medium text-ink-2">Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as typeof format)} className={`${inputCls} mt-1`} aria-label="Output format">
              <option value="image/jpeg">JPEG</option>
              <option value="image/webp">WebP</option>
              <option value="image/png">PNG</option>
            </select>
          </label>
        </div>
        <button type="button" className={`${primaryBtn} mt-4`} onClick={() => void compress()} disabled={busy}>
          {busy ? 'Compressing…' : 'Compress'}
        </button>
        {result && (
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <img src={result.url} alt="" className="max-h-28 w-auto rounded-lg border border-border object-contain" />
            <div>
              <p className="text-ui text-foreground">
                {formatBytes(file.bytes.length)} → <strong>{formatBytes(result.size)}</strong>
                {result.size < file.bytes.length &&
                  ` (${Math.round((1 - result.size / file.bytes.length) * 100)}% smaller)`}
              </p>
              <button type="button" className={`${ghostBtn} mt-2`}
                onClick={() => download(result.blob, result.name, result.blob.type)}>
                <Download className="size-4" aria-hidden /> Download {result.name}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

/* ---------------- calculator ------------------------------------ */

const CALC_KEYS = [
  'C', '(', ')', '÷', '7', '8', '9', '×', '4', '5', '6', '−',
  '1', '2', '3', '+', '0', '.', 'π', '=', 'sin(', 'cos(', 'tan(', '^',
  'ln(', 'log(', '√(', '!', 'ncr(', ',', 'e', 'ans',
]

function CalculatorTool() {
  const [expr, setExpr] = useState('')
  const [mode, setMode] = useState<AngleMode>('deg')
  const [ans, setAns] = useState(0)
  const [history, setHistory] = useState<{ expr: string; value: number }[]>([])
  const [error, setError] = useState<string | null>(null)

  const preview = useMemo(() => {
    if (!expr.trim()) return null
    try { return evaluateExpression(expr, mode, ans) } catch { return null }
  }, [expr, mode, ans])

  const equals = () => {
    try {
      const value = evaluateExpression(expr, mode, ans)
      setAns(value)
      setHistory((h) => [{ expr, value }, ...h].slice(0, 12))
      setExpr(String(Math.round(value * 1e12) / 1e12))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check the expression')
    }
  }
  const press = (key: string) => {
    setError(null)
    if (key === 'C') setExpr('')
    else if (key === '=') equals()
    else setExpr((s) => s + key)
  }

  return (
    <section className={card} aria-label="Scientific calculator">
      <div className="flex items-center justify-between gap-2">
        <p className="font-serif text-lg font-semibold text-foreground">Scientific calculator</p>
        <div role="group" aria-label="Angle mode" className="flex gap-1">
          {(['deg', 'rad'] as AngleMode[]).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
              className={`min-h-11 rounded-full px-3.5 text-ui font-medium uppercase transition-colors duration-state ${mode === m ? 'bg-highlight text-on-highlight' : 'border border-border-interactive hover:bg-raised'}`}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <label className="mt-4 block">
        <span className="sr-only">Expression</span>
        <input
          value={expr}
          onChange={(e) => { setExpr(e.target.value); setError(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') equals() }}
          placeholder="sin(30) + ncr(10,3)"
          inputMode="text"
          className="h-14 w-full rounded-lg border border-input bg-raised px-3 text-right font-mono text-xl text-foreground outline-none placeholder:text-ink-3 focus:border-highlight focus:ring-2 focus:ring-highlight/20"
        />
      </label>
      <p className="mt-2 min-h-6 text-right font-mono text-ui text-ink-2" role="status">
        {error ?? (preview !== null ? `= ${Math.round(preview * 1e12) / 1e12}` : ' ')}
      </p>
      <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-8">
        {CALC_KEYS.map((key) => (
          <button key={key} type="button" onClick={() => press(key)}
            className={`min-h-11 rounded-lg px-1 font-mono text-ui transition-colors duration-state active:scale-[0.97] motion-reduce:transition-none ${
              key === '=' ? 'bg-highlight font-semibold text-on-highlight' : 'border border-border-interactive hover:bg-raised'
            }`}>
            {key}
          </button>
        ))}
      </div>
      {history.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">History</p>
          <ul className="mt-2 space-y-1">
            {history.map((h, i) => (
              <li key={i}>
                <button type="button" onClick={() => setExpr(h.expr)}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 text-left font-mono text-ui hover:bg-raised">
                  <span className="truncate text-ink-2">{h.expr}</span>
                  <span className="text-foreground">= {Math.round(h.value * 1e12) / 1e12}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/* ---------------- converter ------------------------------------- */

function ConverterTool() {
  const [catId, setCatId] = useState('length')
  const cat = UNIT_CATEGORIES.find((c) => c.id === catId)!
  const [from, setFrom] = useState('m')
  const [to, setTo] = useState('cm')
  const [value, setValue] = useState('1')

  const pickCat = (id: string) => {
    const next = UNIT_CATEGORIES.find((c) => c.id === id)!
    setCatId(id)
    setFrom(next.units[0].id)
    setTo(next.units[1]?.id ?? next.units[0].id)
  }
  const num = parseFloat(value)
  const result = Number.isFinite(num) ? convertUnit(catId, num, from, to) : null
  const fmt = (n: number) =>
    Math.abs(n) !== 0 && (Math.abs(n) < 1e-4 || Math.abs(n) >= 1e12)
      ? n.toExponential(6)
      : String(Math.round(n * 1e10) / 1e10)

  return (
    <section className={card} aria-label="Unit converter">
      <p className="font-serif text-lg font-semibold text-foreground">Unit converter</p>
      <div role="group" aria-label="Category" className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {UNIT_CATEGORIES.map((c) => (
          <button key={c.id} type="button" aria-pressed={catId === c.id} onClick={() => pickCat(c.id)} className={chip(catId === c.id)}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
        <label className="block">
          <span className="text-meta font-medium text-ink-2">From</span>
          <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal"
            className={`${inputCls} mt-1 font-mono`} aria-label="Value to convert" />
          <select value={from} onChange={(e) => setFrom(e.target.value)} className={`${inputCls} mt-2`} aria-label="From unit">
            {cat.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}
          </select>
        </label>
        <button type="button" aria-label="Swap units" onClick={() => { setFrom(to); setTo(from) }}
          className="mx-auto inline-flex size-11 items-center justify-center rounded-full border border-border-interactive hover:bg-raised">
          <Repeat className="size-4" aria-hidden />
        </button>
        <label className="block">
          <span className="text-meta font-medium text-ink-2">To</span>
          <output className="mt-1 flex h-11 items-center rounded-lg bg-highlight/10 px-3 font-mono text-ui font-semibold text-foreground" aria-label="Converted value">
            {result !== null ? fmt(result) : '—'}
          </output>
          <select value={to} onChange={(e) => setTo(e.target.value)} className={`${inputCls} mt-2`} aria-label="To unit">
            {cat.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}
          </select>
        </label>
      </div>
      {result !== null && (
        <p className="mt-4 text-ui text-ink-2">
          {value} {cat.units.find((x) => x.id === from)?.label} ={' '}
          <strong className="text-foreground">{fmt(result)} {cat.units.find((x) => x.id === to)?.label}</strong>
        </p>
      )}
    </section>
  )
}

/* ---------------- QR maker -------------------------------------- */

function QrTool() {
  const [text, setText] = useState('https://jeeguru.dpdns.org')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const qr = useMemo(() => {
    try { return { code: encodeQr(text), error: null as string | null } }
    catch (e) { return { code: null, error: e instanceof Error ? e.message : 'Cannot encode' } }
  }, [text])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !qr.code) return
    const quiet = 4
    const scale = 12
    const px = (qr.code.size + quiet * 2) * scale
    canvas.width = px
    canvas.height = px
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, px, px)
    ctx.fillStyle = '#111111'
    qr.code.modules.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale)
      }),
    )
  }, [qr.code])

  const savePng = () => {
    canvasRef.current?.toBlob((blob) => {
      if (blob) download(blob, 'jeeguru-qr.png', 'image/png')
    }, 'image/png')
  }

  return (
    <section className={card} aria-label="QR maker">
      <p className="font-serif text-lg font-semibold text-foreground">QR maker</p>
      <p className="mt-1 text-ui text-ink-2">Link, text or Wi-Fi — made on this device, no upload.</p>
      <label className="mt-4 block">
        <span className="sr-only">Text or link for the QR code</span>
        <input value={text} onChange={(e) => setText(e.target.value)} className={inputCls}
          placeholder="https://jeeguru.dpdns.org" />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={ghostBtn} onClick={() => setText('https://jeeguru.dpdns.org')}>JEE Guru link</button>
        <button type="button" className={ghostBtn} onClick={() => setText('WIFI:T:WPA;S:MyWiFi;P:password;;')}>Wi-Fi template</button>
      </div>
      {qr.error ? (
        <p className="mt-4 text-ui text-ink-2" role="status">{qr.error}</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <canvas ref={canvasRef} className="size-44 rounded-lg border border-border bg-white" aria-label="QR code preview" />
          <div>
            <p className="text-ui text-ink-2">Version {qr.code!.version} · error level M</p>
            <button type="button" className={`${primaryBtn} mt-2`} onClick={savePng}>
              <Download className="size-4" aria-hidden /> Download PNG
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/* ---------------- social: image sizes, captions, links ---------- */

function SocialTool({ file, pick }: { file: LoadedFile | null; pick: () => void }) {
  const [tab, setTab] = useState<'image' | 'text' | 'link'>('image')
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Social tool" className="flex gap-2 overflow-x-auto pb-1">
        {([['image', 'Post image'], ['text', 'Caption & thread'], ['link', 'Link tools']] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={chip(tab === id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'image' && <SocialImageTool file={file} pick={pick} />}
      {tab === 'text' && <SocialTextTool />}
      {tab === 'link' && <SocialLinkTool />}
    </div>
  )
}

function SocialImageTool({ file, pick }: { file: LoadedFile | null; pick: () => void }) {
  const [presetId, setPresetId] = useState('yt-thumb')
  const preset = SOCIAL_PRESETS.find((x) => x.id === presetId)!
  const [headline, setHeadline] = useState('')
  const [bg, setBg] = useState('#17130a')
  const [fg, setFg] = useState('#ffffff')
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const draw = useCallback(async (canvas: HTMLCanvasElement) => {
    canvas.width = preset.width
    canvas.height = preset.height
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, preset.width, preset.height)
    if (file?.detected.isImage) {
      try {
        const bitmap = await createImageBitmap(new Blob([file.bytes as BlobPart]))
        const scale = Math.max(preset.width / bitmap.width, preset.height / bitmap.height)
        const w = bitmap.width * scale
        const h = bitmap.height * scale
        ctx.drawImage(bitmap, (preset.width - w) / 2, (preset.height - h) / 2, w, h)
      } catch { /* plain background still works */ }
    }
    const words = headline.trim().split(/\s+/).filter(Boolean)
    if (words.length) {
      const size = Math.round(Math.min(preset.width, preset.height) * 0.11)
      ctx.font = `700 ${size}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const lines: string[] = []
      let line = ''
      for (const w of words) {
        const trial = line ? `${line} ${w}` : w
        if (ctx.measureText(trial).width > preset.width * 0.88 && line) { lines.push(line); line = w }
        else line = trial
      }
      if (line) lines.push(line)
      const lh = size * 1.18
      const blockH = lines.length * lh
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.fillRect(0, preset.height / 2 - blockH / 2 - size * 0.35, preset.width, blockH + size * 0.7)
      ctx.fillStyle = fg
      lines.forEach((l, i) =>
        ctx.fillText(l, preset.width / 2, preset.height / 2 - blockH / 2 + lh * (i + 0.5)))
    }
  }, [preset, headline, bg, fg, file])

  useEffect(() => {
    if (canvasRef.current) void draw(canvasRef.current)
  }, [draw])

  const save = async () => {
    const canvas = document.createElement('canvas')
    await draw(canvas)
    canvas.toBlob((blob) => {
      if (blob) download(blob, `jeeguru-${preset.id}-${preset.width}x${preset.height}.png`, 'image/png')
    }, 'image/png')
  }

  return (
    <section className={card} aria-label="Social post image maker">
      <p className="font-serif text-lg font-semibold text-foreground">Post image, exact size</p>
      <p className="mt-1 text-ui text-ink-2">
        Pick a platform size, drop a photo in Drop anything (or use a plain background),
        add a headline. Made on this device at the exact pixels.
      </p>
      <div role="group" aria-label="Platform size" className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {SOCIAL_PRESETS.map((x) => (
          <button key={x.id} type="button" aria-pressed={presetId === x.id}
            onClick={() => setPresetId(x.id)} className={chip(presetId === x.id)}>
            {x.label} {x.width}×{x.height}
          </button>
        ))}
      </div>
      <p className="mt-2 text-ui text-ink-2">{preset.note}.</p>
      <label className="mt-4 block">
        <span className="text-meta font-medium text-ink-2">Headline (optional)</span>
        <input value={headline} onChange={(e) => setHeadline(e.target.value)} className={`${inputCls} mt-1`}
          placeholder="Mock marks stuck? Fix the wrong list" />
      </label>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-ui text-ink-2">
          Background
          <input type="color" value={bg} onChange={(e) => setBg(e.target.value)}
            className="h-11 w-14 cursor-pointer rounded-lg border border-border bg-raised" aria-label="Background colour" />
        </label>
        <label className="flex items-center gap-2 text-ui text-ink-2">
          Text
          <input type="color" value={fg} onChange={(e) => setFg(e.target.value)}
            className="h-11 w-14 cursor-pointer rounded-lg border border-border bg-raised" aria-label="Text colour" />
        </label>
        <button type="button" className={ghostBtn} onClick={pick}>
          <Upload className="size-4" aria-hidden /> {file?.detected.isImage ? 'Change photo' : 'Add photo'}
        </button>
      </div>
      <canvas ref={canvasRef} aria-label={`${preset.label} preview`}
        style={{ aspectRatio: `${preset.width} / ${preset.height}` }}
        className="mx-auto mt-4 block max-h-80 w-auto max-w-full rounded-lg border border-border bg-raised" />
      <button type="button" className={`${primaryBtn} mt-4`} onClick={() => void save()}>
        <Download className="size-4" aria-hidden /> Download {preset.width}×{preset.height} PNG
      </button>
    </section>
  )
}

function SocialTextTool() {
  const [text, setText] = useState('')
  const [tagInput, setTagInput] = useState('jee main 2027 physics')
  const [style, setStyle] = useState<string>('bold')
  const [copied, setCopied] = useState<string | null>(null)
  const caption = formatCaption(text)
  const thread = splitThread(text, 280)
  const tags = formatHashtags(tagInput)
  const foundTags = extractHashtags(text)
  const foundMentions = extractMentions(text)
  const copy = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(label) }
    catch { setCopied(null) }
  }
  return (
    <div className="space-y-4">
      <section className={card} aria-label="Caption and thread">
        <p className="font-serif text-lg font-semibold text-foreground">Caption, limits & thread</p>
        <label className="mt-4 block">
          <span className="sr-only">Post text</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6}
            className="w-full rounded-lg border border-input bg-raised px-3 py-2 text-ui text-foreground outline-none placeholder:text-ink-3 focus:border-highlight focus:ring-2 focus:ring-highlight/20"
            placeholder="Write your post or caption here…" />
        </label>
        <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
          {SOCIAL_LIMITS.map((l) => (
            <li key={l.id} className={`text-meta ${caption.length > l.limit ? 'font-semibold text-foreground' : 'text-ink-2'}`}>
              {l.label}: {caption.length}/{l.limit}{caption.length > l.limit ? ' over' : ''}
            </li>
          ))}
        </ul>
        {(foundTags.length > 0 || foundMentions.length > 0) && (
          <p className="mt-3 text-ui text-ink-2">
            {foundTags.length > 0 && <>Hashtags: {foundTags.join(' ')} </>}
            {foundMentions.length > 0 && <>Mentions: {foundMentions.join(' ')}</>}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={ghostBtn} disabled={!caption}
            onClick={() => void copy('caption', caption)}>Copy clean caption</button>
          <button type="button" className={ghostBtn} disabled={!thread.length}
            onClick={() => void copy('thread', thread.join('\n\n'))}>Copy X thread ({thread.length})</button>
          {copied && <span className="inline-flex items-center text-ui text-ink-2" role="status">Copied {copied}.</span>}
        </div>
        {thread.length > 1 && (
          <ol className="mt-4 space-y-2">
            {thread.map((post, i) => (
              <li key={i} className="rounded-lg bg-raised p-3 text-ui whitespace-pre-wrap text-foreground">{post}</li>
            ))}
          </ol>
        )}
      </section>

      <section className={card} aria-label="Hashtag formatter">
        <p className="font-serif text-lg font-semibold text-foreground">Hashtags</p>
        <label className="mt-4 block">
          <span className="sr-only">Words to turn into hashtags</span>
          <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} className={inputCls}
            placeholder="jee main 2027 physics" />
        </label>
        <p className="mt-3 text-ui break-words text-foreground">{tags.join(' ') || '—'}</p>
        <button type="button" className={`${ghostBtn} mt-3`} disabled={!tags.length}
          onClick={() => void copy('hashtags', tags.join(' '))}>Copy hashtags</button>
      </section>

      <section className={card} aria-label="Fancy text">
        <p className="font-serif text-lg font-semibold text-foreground">Fancy text</p>
        <div role="group" aria-label="Text style" className="mt-4 flex gap-2 overflow-x-auto pb-1">
          {FANCY_STYLES.map((s) => (
            <button key={s.id} type="button" aria-pressed={style === s.id}
              onClick={() => setStyle(s.id)} className={chip(style === s.id)}>{s.label}</button>
          ))}
        </div>
        <p className="mt-3 text-lg break-words text-foreground">
          {fancyText(caption.split('\n')[0] || 'JEE Guru 2027', style)}
        </p>
        <button type="button" className={`${ghostBtn} mt-3`}
          onClick={() => void copy('fancy text', fancyText(caption || 'JEE Guru 2027', style))}>
          Copy styled text
        </button>
      </section>
    </div>
  )
}

function SocialLinkTool() {
  const [url, setUrl] = useState('https://jeeguru.dpdns.org/?utm_source=instagram&utm_medium=social&utm_campaign=january')
  const [source, setSource] = useState('youtube')
  const [medium, setMedium] = useState('shorts')
  const [campaign, setCampaign] = useState('mock-stuck')
  const [copied, setCopied] = useState(false)
  let cleaned = ''
  let built = ''
  let error: string | null = null
  try { cleaned = cleanUrl(url) } catch { error = 'That does not look like a full link (start with https://).' }
  try { built = buildUtm(cleaned || url, source, medium, campaign) } catch { /* shown above */ }
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(true) } catch { setCopied(false) }
  }
  return (
    <section className={card} aria-label="Link cleaner and campaign builder">
      <p className="font-serif text-lg font-semibold text-foreground">Clean link & campaign link</p>
      <p className="mt-1 text-ui text-ink-2">
        Strip tracking junk (utm, fbclid, gclid…) before sharing, or build a campaign
        link so you can see which post brought students in.
      </p>
      <label className="mt-4 block">
        <span className="text-meta font-medium text-ink-2">Link</span>
        <input value={url} onChange={(e) => { setUrl(e.target.value); setCopied(false) }}
          className={`${inputCls} mt-1`} inputMode="url" />
      </label>
      {error ? (
        <p className="mt-3 text-ui text-ink-2" role="status">{error}</p>
      ) : (
        <>
          <p className="mt-3 text-ui break-all text-foreground">Clean: {cleaned}</p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {([['Source', source, setSource], ['Medium', medium, setMedium], ['Campaign', campaign, setCampaign]] as const).map(
              ([label, value, set]) => (
                <label key={label} className="block">
                  <span className="text-meta font-medium text-ink-2">{label}</span>
                  <input value={value} onChange={(e) => set(e.target.value)} className={`${inputCls} mt-1`} />
                </label>
              ))}
          </div>
          <p className="mt-3 text-ui break-all text-foreground">Campaign: {built}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={ghostBtn} onClick={() => void copy(cleaned)}>Copy clean link</button>
            <button type="button" className={primaryBtn} onClick={() => void copy(built)}>Copy campaign link</button>
            {copied && <span className="inline-flex items-center text-ui text-ink-2" role="status">Copied.</span>}
          </div>
        </>
      )}
    </section>
  )
}
