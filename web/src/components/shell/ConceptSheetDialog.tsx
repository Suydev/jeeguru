import { useEffect, useRef, useState } from 'react'
import { BookMarked, ExternalLink, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tex } from '@/lib/math'
import { fetchConceptSheet, fetchTopics, type ConceptSheet, type TopicRow } from '@/lib/api'
import {
  deleteConceptSheet,
  listSavedConceptSheets,
  pullConceptSheets,
  pushConceptSheets,
  readSavedConceptSheet,
  saveConceptSheet,
  type SavedConceptSheet,
} from '@/lib/conceptSheetStore'

/**
 * KaTeX lays a fraction out as a table of zero-height rows whose glyphs
 * are placed by baseline arithmetic; some engines get that arithmetic
 * wrong and the numerator/denominator paint outside the formula box
 * (measured 0px tall, clipped away). The sheet therefore rebuilds every
 * \frac in its rendered HTML as a plain stacked fraction — two rows and
 * a rule — which every engine lays out the same way. The accessible
 * MathML tree KaTeX emits is left untouched.
 */
function rebuildFractions(root: HTMLElement) {
  const fracs = Array.from(root.querySelectorAll('.mfrac'))
  // Reverse order: a fraction nested inside another is rebuilt first, so
  // the outer rebuild carries the finished inner one in its innerHTML.
  for (const frac of fracs.reverse()) {
    const vlist = frac.firstElementChild?.querySelector('.vlist')
    if (!vlist) continue
    const rows = Array.from(vlist.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement,
    )
    const contentOf = (row: HTMLElement) =>
      Array.from(row.children).find((el) => !el.classList.contains('pstrut'))
    const lineRow = rows.find((r) => r.querySelector('.frac-line'))
    const parts = rows
      .filter((r) => r !== lineRow)
      .map(contentOf)
      .filter((el): el is Element => !!el)
    // vlist rows run bottom-up: denominator first, numerator last.
    if (parts.length !== 2) continue
    const [den, num] = parts
    const wrap = document.createElement('span')
    wrap.className = 'cs-frac'
    const numEl = document.createElement('span')
    numEl.className = 'cs-frac-num'
    numEl.innerHTML = num.innerHTML
    const denEl = document.createElement('span')
    denEl.className = 'cs-frac-den'
    denEl.innerHTML = den.innerHTML
    wrap.append(numEl, denEl)
    frac.replaceWith(wrap)
  }
}

function SheetTex({ tex, display }: { tex: string; display?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (ref.current) rebuildFractions(ref.current)
  })
  return (
    <span ref={ref} className="contents">
      <Tex tex={tex} display={display} />
    </span>
  )
}

export function ConceptSheetDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [topics, setTopics] = useState<TopicRow[]>([])
  const [chapter, setChapter] = useState('')
  const [sheet, setSheet] = useState<ConceptSheet | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [savedList, setSavedList] = useState<SavedConceptSheet[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open || topics.length) return
    const ctrl = new AbortController()
    setError('')
    void fetchTopics(ctrl.signal)
      .then(setTopics)
      .catch(() => {
        if (!ctrl.signal.aborted) setError('Chapter list is unavailable.')
      })
    return () => ctrl.abort()
  }, [open, topics.length])
  // Saved sheets: show the local list at once, then merge the account's
  // cloud copy (a sheet saved on another device appears here too).
  useEffect(() => {
    if (!open) return
    setSavedList(listSavedConceptSheets())
    let live = true
    void pullConceptSheets().then((changed) => {
      if (live && changed) setSavedList(listSavedConceptSheets())
    })
    return () => {
      live = false
    }
  }, [open ])
  const pickChapter = (value: string) => {
    setChapter(value)
    setError('')
    const saved = value ? readSavedConceptSheet(value) : null
    setSheet(saved?.sheet ?? null)
    setSavedAt(saved?.savedAt ?? null)
  }
  const generate = async () => {
    if (!chapter) return
    setBusy(true); setError(''); setSheet(null); setSavedAt(null)
    try {
      const fresh = await fetchConceptSheet(chapter)
      const entry = saveConceptSheet(chapter, fresh)
      setSheet(fresh)
      setSavedAt(entry.savedAt)
      setSavedList(listSavedConceptSheets())
      void pushConceptSheets()
    }
    catch { setError('The concept sheet could not be generated.') }
    finally { setBusy(false) }
  }
  const removeSaved = (target: string) => {
    deleteConceptSheet(target)
    setSavedList(listSavedConceptSheets())
    if (target === chapter) {
      setSheet(null)
      setSavedAt(null)
    }
    void pushConceptSheets()
  }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto border-border-strong bg-overlay shadow-overlay sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><BookMarked className="size-4 text-highlight" />Concept sheet</DialogTitle>
        <DialogDescription>One chapter, grounded only in your indexed notes.</DialogDescription>
      </DialogHeader>
      <div className="flex gap-2">
        <select aria-label="Chapter" value={chapter} onChange={e => pickChapter(e.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-raised px-3 text-ui">
          <option value="">Choose a chapter…</option>
          {topics.map(t => <option key={t.file} value={t.topic}>{t.chapter}. {t.topic}</option>)}
        </select>
        <button type="button" disabled={!chapter || busy} onClick={() => void generate()} className="rounded-lg bg-highlight px-4 text-ui font-medium text-on-highlight disabled:opacity-50">{busy ? 'Reading notes…' : 'Generate'}</button>
      </div>
      {savedList.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <span className="text-meta font-semibold uppercase tracking-wider text-ink-2">Saved sheets</span>
        {savedList.map(entry => <span key={entry.chapter} className="inline-flex items-center gap-1 rounded-full border border-border bg-raised py-1 pl-3 pr-1 text-meta">
          <button type="button" onClick={() => pickChapter(entry.chapter)} className="max-w-56 truncate">{entry.sheet?.chapter ?? entry.chapter}</button>
          <button type="button" aria-label={`Delete saved sheet for ${entry.sheet?.chapter ?? entry.chapter}`} onClick={() => removeSaved(entry.chapter)} className="rounded-full p-1 text-ink-2 hover:text-foreground"><X className="size-3" /></button>
        </span>)}
      </div>}
      {error && <p className="text-ui text-error">{error}</p>}
      {sheet && <article className="space-y-5" data-testid="concept-sheet">
        {savedAt && <p className="text-meta text-ink-2">Saved · {new Date(savedAt).toLocaleString()} · Generate again to refresh it from the notes.</p>}
        <div className="rounded-xl border border-border bg-panel p-4">
          <p className="text-meta font-semibold uppercase tracking-wider text-highlight">Given / Find</p>
          <p className="mt-2 text-ui"><strong>Given:</strong> {sheet.given}</p>
          <p className="mt-1 text-ui"><strong>Find:</strong> {sheet.find}</p>
          {sheet.sources.length > 0 && <p className="mt-3 flex flex-wrap gap-2 text-meta text-ink-2">Sources {sheet.sources.map(s => <a key={`${s.file}-${s.page}`} href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full border border-citation/50 px-2 py-1 text-citation">[{s.n}] p.{s.page}<ExternalLink className="size-3" /></a>)}</p>}
        </div>
        <section>
          <h3 className="font-serif text-lg font-semibold">Boxed formula summary</h3>
          {sheet.formulas.length ? <div className="mt-2 grid gap-3 sm:grid-cols-2">{sheet.formulas.map(f => <div key={f.tex} className="rounded-xl border-2 border-highlight/45 bg-raised p-4 text-center"><SheetTex tex={f.tex} display /><p className="mt-2 text-meta text-ink-2">{f.label} [{f.source}]</p></div>)}</div> : <p className="mt-2 text-ui text-ink-2">No formula was clear enough in the indexed scan to box honestly.</p>}
        </section>
        {sheet.symbols.length > 0 && <section><h3 className="font-serif text-lg font-semibold">Symbols legend</h3><dl className="mt-2 grid gap-2 sm:grid-cols-2">{sheet.symbols.map(s => <div key={s.symbol} className="flex gap-3 rounded-lg border border-border p-3"><dt className="min-w-14"><SheetTex tex={s.symbol} /></dt><dd className="text-ui text-ink-2">{s.meaning}</dd></div>)}</dl></section>}
        {sheet.concepts.length > 0 && <section><h3 className="font-serif text-lg font-semibold">Concepts in the notes</h3><ul className="mt-2 list-disc space-y-2 pl-5 text-ui text-ink-2">{sheet.concepts.map((c, i) => <li key={i}>{c.text} [{c.source}]</li>)}</ul></section>}
        <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4"><h3 className="font-serif text-lg font-semibold">Gap</h3><p className="mt-1 text-ui text-ink-2">{sheet.gap}</p></section>
      </article>}
    </DialogContent>
  </Dialog>
}
