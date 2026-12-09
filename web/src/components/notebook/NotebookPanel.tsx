import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  HelpCircle,
  Lightbulb,
  NotebookText,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  removeNotebookItem,
  setNotebookItemNote,
  useNotebookItems,
} from '@/lib/notebookStore'
import {
  NOTEBOOK_KIND_LABEL,
  type NotebookItem,
  type NotebookItemKind,
} from '@/lib/notebookTypes'
import {
  buildNotebookGroups,
  findNotebook,
  NOTEBOOK_SORTS,
  type ChapterNotebook,
  type NotebookSort,
} from '@/lib/notebookViews'
import { cn } from '@/lib/utils'

const KIND_ICON: Record<NotebookItemKind, typeof HelpCircle> = {
  question: HelpCircle,
  passage: FileText,
  page: BookOpen,
  concept: Lightbulb,
}

export interface NotebookPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Reopen a bookmarked question in the solver. */
  onOpenQuestion: (qid: string) => void
  /** Reopen a bookmarked passage / notes page in the page viewer. */
  onOpenPage: (file: string, page: number, excerpt?: string) => void
  /** Reopen a bookmarked concept sheet at its chapter. */
  onOpenConceptSheet: (chapter: string) => void
}

/**
 * The Notebook — everything the student bookmarked, filed automatically
 * into one notebook per chapter, grouped by subject (Quizrr's model).
 * Two levels, like Quizrr's notebooks page: the notebook list first, then
 * the items inside one chapter notebook, each opening its source.
 */
export function NotebookPanel({
  open,
  onOpenChange,
  onOpenQuestion,
  onOpenPage,
  onOpenConceptSheet,
}: NotebookPanelProps) {
  const items = useNotebookItems()
  const [sort, setSort] = useState<NotebookSort>('count-desc')
  const [query, setQuery] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)

  const groups = useMemo(
    () => buildNotebookGroups(items, sort, query),
    [items, sort, query],
  )
  const opened = openKey ? findNotebook(groups, openKey) : null
  const currentSort =
    NOTEBOOK_SORTS.find((s) => s.value === sort) ?? NOTEBOOK_SORTS[0]!

  const openItem = (item: NotebookItem) => {
    setOpenKey(null)
    onOpenChange(false)
    if (item.kind === 'question' && item.qid) {
      onOpenQuestion(item.qid)
    } else if (
      (item.kind === 'passage' || item.kind === 'page') &&
      item.file &&
      item.page != null
    ) {
      onOpenPage(
        item.file,
        item.page,
        item.kind === 'passage' ? item.preview : undefined,
      )
    } else if (item.kind === 'concept' && item.conceptChapter) {
      onOpenConceptSheet(item.conceptChapter)
    } else if (item.kind === 'concept' && item.qid) {
      onOpenQuestion(item.qid)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) setOpenKey(null)
        onOpenChange(next)
      }}
    >
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 bg-panel p-0 text-foreground sm:max-w-md"
      >
        <SheetHeader className="border-b border-border px-5 py-4 text-left">
          <SheetTitle className="flex items-center gap-2 text-title font-semibold">
            <NotebookText className="size-5 text-highlight" aria-hidden />
            Notebook
          </SheetTitle>
          <SheetDescription className="text-meta text-ink-2">
            Everything you bookmarked, filed by chapter.{' '}
            {items.length > 0
              ? `${items.length} saved ${items.length === 1 ? 'item' : 'items'}.`
              : 'For revising hard questions later, use the Doubt Deck.'}
          </SheetDescription>
        </SheetHeader>

        {opened ? (
          <ChapterNotebookView
            notebook={opened}
            onBack={() => setOpenKey(null)}
            onOpenItem={openItem}
          />
        ) : (
          <>
            {items.length > 0 ? (
              <div className="flex items-center gap-2 border-b border-border px-5 py-3">
                <label className="relative min-w-24 flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-2"
                    aria-hidden
                  />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search Notebook"
                    aria-label="Search Notebook"
                    className="h-10 w-full rounded-lg border border-input bg-raised pl-9 pr-3 text-ui outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Sort notebooks: ${currentSort.label}`}
                        className="h-10 shrink-0 justify-between bg-raised px-3 text-meta font-normal"
                      />
                    }
                  >
                    <span className="whitespace-nowrap">{currentSort.label}</span>
                    <ChevronDown className="text-ink-2" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {NOTEBOOK_SORTS.map((s) => {
                      const active = s.value === sort
                      return (
                        <DropdownMenuItem
                          key={s.value}
                          onClick={() => setSort(s.value)}
                          aria-current={active || undefined}
                        >
                          <span
                            className={cn(
                              'min-w-0 flex-1 truncate',
                              active && 'font-semibold',
                            )}
                          >
                            {s.label}
                          </span>
                          {active ? (
                            <Check className="text-highlight" aria-hidden />
                          ) : null}
                        </DropdownMenuItem>
                      )
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {items.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                  <Bookmark className="size-8 text-ink-2" aria-hidden />
                  <p className="text-ui font-medium">No notebooks yet</p>
                  <p className="max-w-64 text-meta text-ink-2">
                    Tap the bookmark on any question, passage, notes page or
                    concept card — it lands here, filed under its chapter.
                  </p>
                </div>
              ) : groups.length === 0 ? (
                <p className="py-8 text-center text-meta text-ink-2">
                  No notebooks found for “{query}”.
                </p>
              ) : (
                <div className="flex flex-col gap-6">
                  {groups.map((g) => (
                    <section key={g.subject} aria-label={g.subject}>
                      <h3 className="mb-2 flex items-baseline justify-between text-meta font-semibold uppercase tracking-wide text-ink-2">
                        <span>{g.subject}</span>
                        <span className="font-normal normal-case">
                          {g.count} saved
                        </span>
                      </h3>
                      <ul className="flex flex-col gap-2">
                        {g.notebooks.map((nb) => (
                          <li key={nb.key}>
                            <button
                              type="button"
                              onClick={() => setOpenKey(nb.key)}
                              className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-raised px-4 py-3 text-left transition-colors hover:bg-overlay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              <BookOpen
                                className="size-5 shrink-0 text-highlight"
                                aria-hidden
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-ui font-medium">
                                  {nb.chapter}
                                </span>
                                <span className="block truncate text-meta text-ink-2">
                                  {nb.items[nb.items.length - 1]?.title ?? ''}
                                </span>
                              </span>
                              <span className="shrink-0 rounded-full bg-overlay px-2 py-0.5 text-meta font-medium">
                                {nb.count} {nb.count === 1 ? 'item' : 'items'}
                              </span>
                              <ChevronRight
                                className="size-4 shrink-0 text-ink-2"
                                aria-hidden
                              />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function ChapterNotebookView({
  notebook,
  onBack,
  onOpenItem,
}: {
  notebook: ChapterNotebook
  onBack: () => void
  onOpenItem: (item: NotebookItem) => void
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-5 py-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="Back to all notebooks"
          className="size-9 shrink-0"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Button>
        <div className="min-w-0">
          <h3 className="truncate text-ui font-semibold">{notebook.chapter}</h3>
          <p className="text-meta text-ink-2">
            {notebook.subject} · {notebook.count}{' '}
            {notebook.count === 1 ? 'item' : 'items'}
          </p>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <ul className="flex flex-col gap-3">
          {notebook.items.map((item) => (
            <NotebookItemRow key={item.id} item={item} onOpenItem={onOpenItem} />
          ))}
        </ul>
      </div>
    </div>
  )
}

function NotebookItemRow({
  item,
  onOpenItem,
}: {
  item: NotebookItem
  onOpenItem: (item: NotebookItem) => void
}) {
  const Icon = KIND_ICON[item.kind]
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const [editingNote, setEditingNote] = useState(false)
  const [noteDraft, setNoteDraft] = useState(item.note)

  return (
    <li className="rounded-xl border border-border bg-raised p-4">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-highlight" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-meta font-medium text-ink-2">
            {NOTEBOOK_KIND_LABEL[item.kind]} ·{' '}
            {new Date(item.createdAt).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
            })}
          </p>
          <p className="mt-0.5 text-ui font-medium leading-snug">{item.title}</p>
          {item.preview ? (
            <p className="mt-1 line-clamp-3 text-meta leading-relaxed text-ink-2">
              {item.preview}
            </p>
          ) : null}
        </div>
      </div>

      {editingNote ? (
        <div className="mt-3">
          <textarea
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            rows={3}
            autoFocus
            placeholder="Your note on this — a trap, a trick, why you saved it…"
            aria-label="Your note"
            className="w-full rounded-lg border border-input bg-panel px-3 py-2 text-ui outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setNotebookItemNote(item.id, noteDraft.trim())
                setEditingNote(false)
              }}
            >
              Save note
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setNoteDraft(item.note)
                setEditingNote(false)
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : item.note ? (
        <button
          type="button"
          onClick={() => {
            setNoteDraft(item.note)
            setEditingNote(true)
          }}
          className="mt-3 block w-full cursor-pointer rounded-lg bg-overlay px-3 py-2 text-left text-meta leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="font-medium text-foreground">Your note: </span>
          {item.note}
        </button>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button type="button" size="sm" onClick={() => onOpenItem(item)}>
          Open
        </Button>
        {!item.note && !editingNote ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setNoteDraft('')
              setEditingNote(true)
            }}
          >
            <Pencil className="size-3.5" aria-hidden /> Add note
          </Button>
        ) : null}
        <span className="flex-1" />
        {confirmingRemove ? (
          <>
            <span className="text-meta text-ink-2">Remove?</span>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => removeNotebookItem(item.id)}
            >
              Remove
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setConfirmingRemove(false)}
            >
              Keep
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setConfirmingRemove(true)}
            aria-label="Remove from Notebook"
            className={cn('text-ink-2 hover:text-destructive')}
          >
            <Trash2 className="size-3.5" aria-hidden /> Remove
          </Button>
        )}
      </div>
    </li>
  )
}
