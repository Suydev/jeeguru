// web/src/components/studio/StudioPanel.tsx
import {
  ArrowLeft,
  BookMarked,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  fetchDrillQueue,
  fetchPyqMeta,
  searchPyqBank,
  type PyqChapterMeta,
  type PyqDrillRow,
} from '@/lib/api'
import {
  loadStudio,
  newStudioId,
  saveStudio,
  type StudioArtefact,
} from '@/lib/studioStore'
import { cn } from '@/lib/utils'

/**
 * Guru Studio (Suyash, 2026-12-10): the student's own space. Tell the
 * agent what to make — "best questions from the bank on rotation",
 * "a 15-question thermodynamics set", "revision sheet for amines" —
 * and it builds it from the REAL bank / Concept Sheets with honest
 * counts, then keeps it here: reopen, rename, delete, start the drill.
 * Nothing is invented: every question id comes from the bank API.
 */

const EXAMPLES = [
  'Best questions from the bank on rotation',
  'Make me a 15-question set on thermodynamics',
  'Hardest unique questions in electrostatics',
  'Revision sheet for amines',
]

const ALIASES: Record<string, string[]> = {
  rotation: ['rotational'],
  thermo: ['thermodynamics'],
  electrostatics: ['electrostatic'],
  optics: ['ray optics', 'wave optics'],
  calculus: ['definite integration', 'indefinite integration', 'differential equations'],
  algebra: ['matrices', 'determinants', 'complex numbers'],
  organic: ['amines', 'alcohols', 'aldehydes'],
}

function matchChapter(
  prompt: string,
  chapters: PyqChapterMeta[],
): PyqChapterMeta | null {
  const p = prompt.toLowerCase()
  let best: { ch: PyqChapterMeta; score: number } | null = null
  for (const ch of chapters) {
    const name = ch.name.toLowerCase()
    let score = 0
    if (p.includes(name)) score += 10
    for (const word of name.split(/[^a-z]+/).filter((w) => w.length > 3)) {
      if (p.includes(word)) score += 2
      if (p.includes(word.replace(/s$/, ''))) score += 1
    }
    for (const [alias, targets] of Object.entries(ALIASES)) {
      if (p.includes(alias) && targets.some((t) => name.includes(t))) score += 4
    }
    if (score > 0 && (!best || score > best.score)) best = { ch, score }
  }
  return best?.ch ?? null
}

function parseCount(prompt: string): number {
  const m = /(\d{1,3})\s*(questions|pyqs|problems)/i.exec(prompt)
  const n = m ? Number(m[1]) : 12
  return Math.min(50, Math.max(3, n))
}

/** Pick a spread: unique first, difficulty mix, recent years first. */
function pickBest(rows: PyqDrillRow[], count: number): string[] {
  const scored = rows.filter((r) => !r.unscored)
  const pool = scored.length >= count ? scored : rows
  const byDiff = new Map<string, PyqDrillRow[]>()
  for (const r of pool) {
    const d = (r.difficulty ?? 'unknown').toLowerCase()
    byDiff.set(d, [...(byDiff.get(d) ?? []), r])
  }
  for (const list of byDiff.values()) {
    list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
  }
  const order = ['hard', 'medium', 'easy', 'unknown']
  const picked: string[] = []
  let round = 0
  while (picked.length < count) {
    let added = false
    for (const d of order) {
      const list = byDiff.get(d) ?? []
      const row = list[round]
      if (row && !picked.includes(row.qid)) {
        picked.push(row.qid)
        added = true
        if (picked.length >= count) break
      }
    }
    if (!added) break
    round += 1
  }
  return picked
}

export interface StudioPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  accountId: string | null
  onAttemptPyq?: (qids: string[], startIndex: number, title?: string) => void
  onOpenConceptSheetAt?: (chapter: string) => void
}

export default function StudioPanel({
  open,
  onOpenChange,
  accountId,
  onAttemptPyq,
  onOpenConceptSheetAt,
}: StudioPanelProps) {
  const [items, setItems] = useState<StudioArtefact[]>([])
  const [prompt, setPrompt] = useState('')
  const [building, setBuilding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameText, setRenameText] = useState('')

  useEffect(() => {
    if (open) {
      setItems(loadStudio(accountId))
      setSelectedId(null)
      setError(null)
    }
  }, [open, accountId])

  const persist = (next: StudioArtefact[]) => {
    setItems(next)
    saveStudio(accountId, next)
  }

  const selected = items.find((i) => i.id === selectedId) ?? null

  const build = async (raw: string) => {
    const ask = raw.trim()
    if (!ask || building) return
    setBuilding(true)
    setError(null)
    try {
      const meta = await fetchPyqMeta()
      const chapter = matchChapter(ask, meta.chapterDetails)
      const wantsSheet = /revision|sheet|notes|summary/i.test(ask)
      if (wantsSheet && chapter) {
        const art: StudioArtefact = {
          id: newStudioId(),
          kind: 'revision-sheet',
          title: `${chapter.name} — revision sheet`,
          prompt: ask,
          qids: [],
          poolCount: chapter.count,
          chapterName: chapter.name,
          subject: chapter.subject,
          createdAt: Date.now(),
        }
        persist([art, ...items])
        setSelectedId(art.id)
        setPrompt('')
        return
      }
      const count = parseCount(ask)
      let qids: string[] = []
      let poolCount = 0
      let title = ''
      if (chapter) {
        const queue = await fetchDrillQueue(
          { chapterId: chapter.id, subject: [chapter.subject], uniqueOnly: true },
          { limit: 400 },
        )
        poolCount = queue.available || queue.total
        qids = pickBest(queue.questions, count)
        title = `${chapter.name} — best ${qids.length} PYQs`
      } else {
        const found = await searchPyqBank(ask)
        poolCount = found.length
        qids = found.slice(0, count).map((q) => q.qid)
        title = `PYQ set — ${ask.slice(0, 48)}`
      }
      if (qids.length === 0) {
        setError(
          'I could not find matching questions in the bank for that. Try naming a chapter, like "rotation" or "thermodynamics".',
        )
        return
      }
      const art: StudioArtefact = {
        id: newStudioId(),
        kind: 'pyq-set',
        title,
        prompt: ask,
        qids,
        poolCount,
        chapterName: chapter?.name,
        subject: chapter?.subject,
        createdAt: Date.now(),
      }
      persist([art, ...items])
      setSelectedId(art.id)
      setPrompt('')
    } catch {
      setError('Building failed — check your connection and try again.')
    } finally {
      setBuilding(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-highlight" aria-hidden />
            Guru Studio
          </DialogTitle>
          <DialogDescription>
            Your space. Tell Guru what to make — a PYQ set from the real
            bank, a revision sheet — and it is kept here for you.
          </DialogDescription>
        </DialogHeader>

        {selected ? (
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-2 text-ui whitespace-nowrap font-medium text-ink-2 hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden /> All my creations
            </button>
            {renaming ? (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  const t = renameText.trim()
                  if (t) {
                    persist(
                      items.map((i) =>
                        i.id === selected.id ? { ...i, title: t } : i,
                      ),
                    )
                  }
                  setRenaming(false)
                }}
              >
                <Input
                  value={renameText}
                  onChange={(e) => setRenameText(e.target.value)}
                  aria-label="New name"
                  autoFocus
                />
                <Button type="submit" className="min-h-11">Save</Button>
              </form>
            ) : (
              <h3 className="text-title font-semibold">{selected.title}</h3>
            )}
            <p className="text-ui text-ink-2">
              You asked: “{selected.prompt}”
            </p>
            {selected.kind === 'pyq-set' ? (
              <>
                <p className="text-ui text-ink-2">
                  {selected.qids.length} questions picked from{' '}
                  {selected.poolCount.toLocaleString('en-IN')} in the bank
                  {selected.chapterName ? ` for ${selected.chapterName}` : ''}.
                  Every question is a real past-year question.
                </p>
                <Button
                  className="min-h-11 self-start"
                  onClick={() => {
                    onOpenChange(false)
                    onAttemptPyq?.(selected.qids, 0, selected.title)
                  }}
                >
                  <Play aria-hidden /> Start this set
                </Button>
              </>
            ) : (
              <Button
                className="min-h-11 self-start"
                onClick={() => {
                  onOpenChange(false)
                  if (selected.chapterName) {
                    onOpenConceptSheetAt?.(selected.chapterName)
                  }
                }}
              >
                <BookMarked aria-hidden /> Open the sheet
              </Button>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                variant="ghost"
                className="min-h-11"
                onClick={() => {
                  setRenameText(selected.title)
                  setRenaming(true)
                }}
              >
                Rename
              </Button>
              <Button
                variant="ghost"
                className="min-h-11 text-destructive"
                onClick={() => {
                  persist(items.filter((i) => i.id !== selected.id))
                  setSelectedId(null)
                }}
              >
                <Trash2 aria-hidden /> Delete
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                void build(prompt)
              }}
            >
              <Input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Make me… e.g. best questions on rotation"
                aria-label="What should Guru make?"
                className="min-h-11"
              />
              <Button type="submit" disabled={building || !prompt.trim()} className="min-h-11">
                {building ? 'Building…' : 'Make it'}
              </Button>
            </form>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={building}
                  onClick={() => void build(ex)}
                  className="min-h-11 rounded-full border border-border bg-panel px-3.5 text-ui text-ink-2 transition-colors hover:border-border-strong hover:text-foreground disabled:opacity-50"
                >
                  {ex}
                </button>
              ))}
            </div>
            {error ? (
              <p role="alert" className="text-ui text-destructive">{error}</p>
            ) : null}
            {items.length === 0 ? (
              <p className="py-4 text-center text-ui text-ink-3">
                Nothing here yet. Ask Guru to make your first set.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        'flex min-h-11 w-full items-center gap-3 rounded-2xl border border-border bg-panel px-4 py-3 text-left transition-colors hover:border-border-strong hover:bg-raised',
                      )}
                    >
                      <Sparkles className="size-5 flex-none text-highlight" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-medium">
                          {item.title}
                        </span>
                        <span className="block text-meta text-ink-3">
                          {item.kind === 'pyq-set'
                            ? `${item.qids.length} questions · from ${item.poolCount.toLocaleString('en-IN')} in the bank`
                            : 'Revision sheet'}{' '}
                          · {new Date(item.createdAt).toLocaleDateString('en-IN')}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
