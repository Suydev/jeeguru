import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BookMarked, Check, ExternalLink, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tex } from '@/lib/math'
import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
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

/** Typeset the $...$ segments of a string; everything else stays text. */
function texParts(text: string, keyPrefix: string): ReactNode[] {
  return text.split(/(\$[^$]+\$)/g).map((part, i) =>
    part.startsWith('$') && part.endsWith('$') && part.length > 2 ? (
      <SheetTex key={`${keyPrefix}-${i}`} tex={part.slice(1, -1)} />
    ) : (
      <span key={`${keyPrefix}-${i}`}>{part}</span>
    ),
  )
}

/**
 * Concept-note prose: serif text with $...$ maths typeset inline and the
 * author's key phrases highlighter-marked, the way the printed notes feel.
 * Marks are matched on the raw string first, so a mark may span a maths
 * segment without breaking either rendering.
 */
function RichText({ text, marks = [] }: { text: string; marks?: string[] }) {
  const chunks: { text: string; marked: boolean }[] = []
  let rest = text
  const usable = marks.filter((m) => m && text.includes(m))
  while (rest) {
    let at = -1
    let hit = ''
    for (const m of usable) {
      const i = rest.indexOf(m)
      if (i >= 0 && (at < 0 || i < at)) {
        at = i
        hit = m
      }
    }
    if (at < 0) {
      chunks.push({ text: rest, marked: false })
      break
    }
    if (at > 0) chunks.push({ text: rest.slice(0, at), marked: false })
    chunks.push({ text: hit, marked: true })
    rest = rest.slice(at + hit.length)
  }
  return (
    <>
      {chunks.map((c, i) =>
        c.marked ? (
          <mark key={i} className="cs-mark">
            {texParts(c.text, `m${i}`)}
          </mark>
        ) : (
          <span key={i}>{texParts(c.text, `t${i}`)}</span>
        ),
      )}
    </>
  )
}

/** Section heading in the hand, numbered in periwinkle — the card's voice. */
function HandHeading({ n, children }: { n: number; children: ReactNode }) {
  return (
    <h3
      className="text-[27px] leading-tight font-semibold text-foreground"
      style={{ fontFamily: 'var(--font-hand)' }}
    >
      <span className="text-highlight">{n}. </span>
      {children}
    </h3>
  )
}

function PageChip({ url, page }: { url: string; page: number }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="ml-1.5 inline-flex translate-y-[-1px] items-center gap-0.5 rounded-full border border-citation/40 px-1.5 py-px align-middle text-[11px] font-sans text-citation"
    >
      p.{page}
      <ExternalLink className="size-2.5" />
    </a>
  )
}

function NoteCard({ sheet }: { sheet: ConceptSheet }) {
  const pageUrl = new Map(sheet.sources.map((s) => [s.page, s.url]))
  const crumb = [sheet.subject, sheet.chapter, sheet.topic].filter(Boolean).join(' · ')
  return (
    <article
      className="min-w-0 rounded-2xl border border-border-strong bg-panel p-5 shadow-overlay sm:p-6"
      data-testid="concept-sheet"
    >
      <div className="flex items-center gap-2">
        <span className="rounded-full border border-border-strong px-2.5 py-1 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
          ◎ Concept note
        </span>
        {sheet.thin && (
          <span className="text-[11px] font-sans text-ink-2 italic">mostly worked examples</span>
        )}
      </div>
      {crumb && <p className="mt-3 text-meta font-sans text-ink-2">{crumb}</p>}
      <h2 className="mt-1 text-2xl font-bold text-foreground">{sheet.title || sheet.chapter}</h2>

      <section className="mt-5">
        <HandHeading n={1}>The Concept</HandHeading>
        <div className="mt-2 font-serif text-[17px] leading-relaxed text-foreground/95">
          {sheet.callout && (
            <aside className="hidden rounded-xl border border-border-strong bg-raised p-3.5 sm:float-right sm:mb-2 sm:ml-5 sm:block sm:w-60">
              <p
                className="text-[21px] leading-none font-semibold text-highlight"
                style={{ fontFamily: 'var(--font-hand)' }}
              >
                {sheet.callout.title}
              </p>
              <div className="mt-2 space-y-1.5 text-[15px] leading-snug">
                {sheet.callout.lines.map((line, i) => (
                  <p key={i}>
                    <RichText text={line} />
                  </p>
                ))}
              </div>
            </aside>
          )}
          <div className="space-y-3">
            {(sheet.core ?? []).map((c, i) => (
              <div key={i}>
                <p>
                  <RichText text={c.text} marks={c.marks} />
                  {c.page != null && pageUrl.get(c.page) && (
                    <PageChip url={pageUrl.get(c.page)!} page={c.page} />
                  )}
                </p>
                {i === 0 && sheet.callout && (
                  <aside className="mt-3 rounded-xl border border-border-strong bg-raised p-3.5 sm:hidden">
                    <p
                      className="text-[21px] leading-none font-semibold text-highlight"
                      style={{ fontFamily: 'var(--font-hand)' }}
                    >
                      {sheet.callout.title}
                    </p>
                    <div className="mt-2 space-y-1.5 text-[15px] leading-snug">
                      {sheet.callout.lines.map((line, j) => (
                        <p key={j}>
                          <RichText text={line} />
                        </p>
                      ))}
                    </div>
                  </aside>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {sheet.formulas.length > 0 && (
        <section className="mt-6 clear-both">
          <p
            className="text-[22px] leading-none font-semibold text-foreground"
            style={{ fontFamily: 'var(--font-hand)' }}
          >
            Key formulas
          </p>
          <div className="mt-2.5 flex flex-wrap items-start gap-2.5">
            {sheet.formulas.map((f) => {
              const src = sheet.sources.find((s) => s.n === f.source)
              return (
                <div
                  key={f.tex}
                  className="max-w-full overflow-x-auto rounded-xl border-2 border-highlight/45 bg-raised px-4 py-3 text-center"
                >
                  <SheetTex tex={f.tex} display />
                  <p className="mt-1.5 text-meta font-sans text-ink-2">
                    {f.label}
                    {src && <PageChip url={src.url} page={src.page} />}
                  </p>
                </div>
              )
            })}
          </div>
          {sheet.symbols.length > 0 && (
            <dl className="mt-3 grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
              {sheet.symbols.map((s) => (
                <div key={s.symbol} className="flex items-baseline gap-2.5 text-ui">
                  <dt className="min-w-12 shrink-0">
                    <SheetTex tex={s.symbol} />
                  </dt>
                  <dd className="font-serif text-ink-2">{s.meaning}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      {(sheet.patterns ?? []).length > 0 && (
        <section className="mt-7">
          <HandHeading n={2}>How JEE Asks It</HandHeading>
          <div className="mt-2.5 overflow-hidden rounded-xl border border-border-strong">
            <table className="cs-table w-full table-fixed border-collapse text-left font-serif text-[15.5px] leading-snug">
              <tbody>
                {(sheet.patterns ?? []).map((p, i) => (
                  <tr key={i} className="border-b border-border last:border-0">
                    <td className="cs-pat w-[38%] px-3.5 py-2.5 align-top font-semibold [overflow-wrap:anywhere]">
                      <RichText text={p.pattern} />
                    </td>
                    <td className="px-3.5 py-2.5 align-top text-foreground/95 [overflow-wrap:anywhere]">
                      <RichText text={p.move} />
                      {p.page != null && pageUrl.get(p.page) && (
                        <PageChip url={pageUrl.get(p.page)!} page={p.page} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {(sheet.remember ?? []).length > 0 && (
        <section className="mt-7">
          <HandHeading n={3}>Remember!</HandHeading>
          <div className="mt-2.5 rounded-xl border border-border-strong bg-raised/60 p-4">
            <ul className="space-y-2 font-serif text-[15.5px] leading-snug text-foreground/95">
              {(sheet.remember ?? []).map((r, i) => (
                <li key={i} className="flex gap-2.5">
                  <Check className="mt-1 size-4 shrink-0 text-highlight" />
                  <span>
                    <RichText text={r} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <footer className="mt-6 border-t border-border pt-3">
        <p className="text-meta font-sans text-ink-2">
          Read from the chapter's own pages — every formula and move traces to a page. Tap a page
          chip to see it.
        </p>
        {sheet.gap && <p className="mt-1.5 text-meta font-sans text-ink-2 italic">{sheet.gap}</p>}
      </footer>
    </article>
  )
}

/** Sheets saved before the redo carry no note fields; render their old shape plainly. */
function LegacySheet({ sheet }: { sheet: ConceptSheet }) {
  return (
    <article className="space-y-5" data-testid="concept-sheet">
      <div className="rounded-xl border border-border bg-panel p-4">
        <p className="text-meta font-semibold uppercase tracking-wider text-highlight">Given / Find</p>
        <p className="mt-2 text-ui">
          <strong>Given:</strong> {sheet.given}
        </p>
        <p className="mt-1 text-ui">
          <strong>Find:</strong> {sheet.find}
        </p>
        <p className="mt-2 text-meta text-ink-2 italic">
          This sheet was saved before the concept-note redo. Open the chapter again to replace it
          with the new note.
        </p>
      </div>
      {sheet.formulas.length > 0 && (
        <section>
          <h3 className="font-serif text-lg font-semibold">Boxed formula summary</h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {sheet.formulas.map((f) => (
              <div key={f.tex} className="rounded-xl border-2 border-highlight/45 bg-raised p-4 text-center">
                <SheetTex tex={f.tex} display />
                <p className="mt-2 text-meta text-ink-2">{f.label}</p>
              </div>
            ))}
          </div>
        </section>
      )}
      {sheet.concepts.length > 0 && (
        <section>
          <h3 className="font-serif text-lg font-semibold">Concepts in the notes</h3>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-ui text-ink-2">
            {sheet.concepts.map((c, i) => (
              <li key={i}>{c.text}</li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}

export function ConceptSheetDialog({ open, onOpenChange, chapterRequest, onChapterRequestConsumed }: { open: boolean; onOpenChange: (open: boolean) => void; chapterRequest?: string | null; onChapterRequestConsumed?: () => void }) {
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
  // Notebook reopen: land on the bookmarked sheet's chapter.
  useEffect(() => {
    if (!open || !chapterRequest) return
    pickChapter(chapterRequest)
    onChapterRequestConsumed?.()
    // pickChapter is stable enough for this one-shot consume.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chapterRequest])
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
    catch { setError('The concept sheet could not be opened.') }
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
    <DialogContent className="cs-dots max-h-[92dvh] overflow-y-auto border-border-strong bg-overlay shadow-overlay sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><BookMarked className="size-4 text-highlight" />Concept sheet</DialogTitle>
        <DialogDescription>The chapter's deep core, read from your own notes.</DialogDescription>
      </DialogHeader>
      <div className="flex gap-2">
        <select aria-label="Chapter" value={chapter} onChange={e => pickChapter(e.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-raised px-3 text-ui">
          <option value="">Choose a chapter…</option>
          {topics.map(t => <option key={t.file} value={t.topic}>{t.chapter}. {t.topic}</option>)}
        </select>
        <button type="button" disabled={!chapter || busy} onClick={() => void generate()} className="rounded-lg bg-highlight px-4 text-ui font-medium text-on-highlight disabled:opacity-50">{busy ? 'Opening…' : 'Open sheet'}</button>
      </div>
      {savedList.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <span className="text-meta font-semibold uppercase tracking-wider text-ink-2">Saved sheets</span>
        {savedList.map(entry => <span key={entry.chapter} className="inline-flex items-center gap-1 rounded-full border border-border bg-raised py-1 pl-3 pr-1 text-meta">
          <button type="button" onClick={() => pickChapter(entry.chapter)} className="max-w-56 truncate">{entry.sheet?.chapter ?? entry.chapter}</button>
          <button type="button" aria-label={`Delete saved sheet for ${entry.sheet?.chapter ?? entry.chapter}`} onClick={() => removeSaved(entry.chapter)} className="rounded-full p-1 text-ink-2 hover:text-foreground"><X className="size-3" /></button>
        </span>)}
      </div>}
      {error && <p className="text-ui text-error">{error}</p>}
      {sheet && !sheet.covered && (
        <p className="rounded-xl border border-border bg-panel p-4 text-ui text-ink-2">{sheet.gap}</p>
      )}
      {sheet && sheet.covered && (
        <>
          <div className="flex items-center gap-2">
            {savedAt && <p className="min-w-0 flex-1 text-meta text-ink-2">Saved · {new Date(savedAt).toLocaleString()} · Open the sheet again to refresh it.</p>}
            <NotebookBookmarkButton
              label="Bookmark"
              item={{
                kind: 'concept',
                sourceKey: `concept-sheet:${chapter}`,
                subject: sheet.subject ?? topics.find(t => t.topic === chapter)?.subject ?? 'Notes',
                chapter: sheet.chapter,
                title: `${sheet.title || sheet.chapter} — concept sheet`,
                preview: `${sheet.given} ${sheet.find}`.slice(0, 280),
                conceptChapter: chapter,
              }}
            />
          </div>
          {(sheet.core ?? []).length > 0 ? <NoteCard sheet={sheet} /> : <LegacySheet sheet={sheet} />}
        </>
      )}
    </DialogContent>
  </Dialog>
}
