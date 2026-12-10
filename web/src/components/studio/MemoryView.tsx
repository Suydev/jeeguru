// web/src/components/studio/MemoryView.tsx
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Lock,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  deleteStudioMemory,
  deleteStudioMemoryFile,
  fetchStudioMemoryFile,
  fetchStudioMemoryFiles,
  saveStudioMemoryFile,
  StudioMemoryUnavailableError,
  type StudioMemoryFile,
} from '@/lib/api'
import { DocBody } from './shared'

/**
 * "Guru's notebook about you" — a small folder of private pages Guru
 * keeps for this account (how it teaches you, who you are, weak
 * spots, recent notes, your standing instructions, plus pages added
 * along the way), shown in the open: open any page, edit it, add a
 * page, delete one page or the whole notebook. Plain words, no
 * mechanism names. If the server does not offer the notebook yet,
 * that is said honestly instead of faking an empty one.
 */

const PAGE_LABELS: Record<string, { label: string; hint: string }> = {
  'soul.md': {
    label: 'How Guru teaches you',
    hint: 'The teaching style that works for you',
  },
  'user.md': { label: 'Who you are', hint: 'Class, target exam, subjects' },
  'study.md': {
    label: 'Weak spots and patterns',
    hint: 'What to push next, and what worked',
  },
  'memory.md': {
    label: 'Recent notes',
    hint: 'What you made lately, and lasting notes',
  },
  'agents.md': {
    label: 'Your standing instructions',
    hint: 'Preferences Guru should always follow',
  },
}

function pageLabel(name: string): string {
  return PAGE_LABELS[name]?.label ?? name.replace(/\.md$/, '').replace(/-/g, ' ')
}

function formatUpdated(updatedAt?: number): string | null {
  if (!updatedAt) return null
  return new Date(updatedAt).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/** "Weak Topics!" -> "weak-topics.md"; null when nothing usable. */
function slugifyPageName(raw: string): string | null {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/\.md$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug ? `${slug}.md` : null
}

export function MemoryView() {
  const [state, setState] = useState<
    'loading' | 'ready' | 'unavailable' | 'error'
  >('loading')
  const [files, setFiles] = useState<StudioMemoryFile[]>([])
  const [openName, setOpenName] = useState<string | null>(null)
  const [markdown, setMarkdown] = useState('')
  const [pageUpdatedAt, setPageUpdatedAt] = useState<number | undefined>(
    undefined,
  )
  const [pageLoading, setPageLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDeletePage, setConfirmDeletePage] = useState(false)
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false)
  const [newPageName, setNewPageName] = useState('')
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    setState('loading')
    try {
      const loaded = await fetchStudioMemoryFiles()
      setFiles(loaded.files)
      setState('ready')
    } catch (err) {
      setState(
        err instanceof StudioMemoryUnavailableError ? 'unavailable' : 'error',
      )
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const refreshList = async () => {
    try {
      const loaded = await fetchStudioMemoryFiles()
      setFiles(loaded.files)
    } catch {
      /* the page on screen is already saved; list refresh can wait */
    }
  }

  const openPage = async (name: string) => {
    setOpenName(name)
    setEditing(false)
    setConfirmDeletePage(false)
    setNotice(null)
    setPageLoading(true)
    try {
      const page = await fetchStudioMemoryFile(name)
      setMarkdown(page.markdown)
      setPageUpdatedAt(page.updatedAt)
    } catch (err) {
      setMarkdown('')
      setPageUpdatedAt(undefined)
      setNotice(
        err instanceof Error
          ? err.message
          : 'That page could not be loaded. Try again.',
      )
    } finally {
      setPageLoading(false)
    }
  }

  const save = async () => {
    if (!openName) return
    setBusy(true)
    setNotice(null)
    try {
      const saved = await saveStudioMemoryFile(openName, draft)
      setMarkdown(saved.markdown)
      setPageUpdatedAt(saved.updatedAt ?? Date.now())
      setEditing(false)
      setNotice('Saved. Guru will go by this from now on.')
      void refreshList()
    } catch (err) {
      setNotice(
        err instanceof StudioMemoryUnavailableError
          ? 'The notebook is not available on this server yet, so nothing was saved.'
          : err instanceof Error
            ? err.message
            : 'That could not be saved. Check your connection and try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const createPage = async () => {
    const name = slugifyPageName(newPageName)
    if (!name) {
      setNotice('Give the page a name with letters or numbers, like weak-topics.')
      return
    }
    if (files.some((f) => f.name === name)) {
      setNewPageName('')
      void openPage(name)
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      await saveStudioMemoryFile(name, `# ${pageLabel(name)}\n\n`)
      setNewPageName('')
      await refreshList()
      void openPage(name)
    } catch (err) {
      setNotice(
        err instanceof Error
          ? err.message
          : 'That page could not be added. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const deletePage = async () => {
    if (!openName) return
    setBusy(true)
    setNotice(null)
    try {
      await deleteStudioMemoryFile(openName)
      setOpenName(null)
      setConfirmDeletePage(false)
      setNotice('Page deleted.')
      void refreshList()
    } catch (err) {
      setNotice(
        err instanceof Error
          ? err.message
          : 'That page could not be deleted. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const deleteAll = async () => {
    setBusy(true)
    setNotice(null)
    try {
      await deleteStudioMemory()
      setFiles([])
      setOpenName(null)
      setConfirmDeleteAll(false)
      setNotice('Deleted. Guru starts fresh with you.')
    } catch (err) {
      setNotice(
        err instanceof StudioMemoryUnavailableError
          ? 'The notebook is not available on this server yet.'
          : 'That could not be deleted. Check your connection and try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const openUpdated = formatUpdated(pageUpdatedAt)

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="flex items-start gap-2 text-ui text-ink-2">
        <Lock className="mt-0.5 size-4 flex-none" aria-hidden />
        <span>
          Guru&rsquo;s notebook about you — private to your account.
          Guru uses these pages to aim tests and explanations at what
          you actually need. Only you can see them, and you can change
          or delete any page any time.
        </span>
      </p>

      {state === 'loading' ? (
        <p className="py-6 text-center text-ui text-ink-3" role="status">
          Loading Guru&rsquo;s notebook…
        </p>
      ) : state === 'unavailable' ? (
        <div className="rounded-2xl border border-border bg-panel px-4 py-4">
          <p className="text-ui text-ink-2">
            The notebook is not switched on yet. When it is, what Guru
            remembers about you will show up here for you to read, edit
            or delete.
          </p>
        </div>
      ) : state === 'error' ? (
        <div className="rounded-2xl border border-border bg-panel px-4 py-4">
          <p role="alert" className="text-ui text-error">
            Guru&rsquo;s notebook could not be loaded. Check your
            connection and try again.
          </p>
          <Button className="mt-3 min-h-11" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : openName ? (
        <>
          <Button
            variant="ghost"
            className="min-h-11 self-start"
            onClick={() => {
              setOpenName(null)
              setEditing(false)
              setConfirmDeletePage(false)
              setNotice(null)
            }}
          >
            <ChevronLeft aria-hidden /> All pages
          </Button>
          <div className="min-w-0">
            <h4 className="text-body font-semibold">
              {pageLabel(openName)}
            </h4>
            <p className="text-meta text-ink-3">
              <span className="font-mono">{openName}</span>
              {openUpdated ? ` · Last updated ${openUpdated}` : ''}
            </p>
          </div>

          {pageLoading ? (
            <p className="py-6 text-center text-ui text-ink-3" role="status">
              Loading this page…
            </p>
          ) : editing ? (
            <>
              <p className="text-meta text-ink-3">
                Write it plainly, in short lines. No scores or counts
                that keep changing — Guru reads those live from your
                study data instead.
              </p>
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-label={pageLabel(openName)}
                rows={12}
                maxLength={20000}
                className="min-h-11 resize-y font-mono text-ui"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => void save()}
                >
                  {busy ? 'Saving…' : 'Save'}
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="min-w-0 rounded-2xl border border-border bg-panel px-4 py-4">
                {markdown.trim() ? (
                  <DocBody body={markdown} />
                ) : (
                  <p className="text-ui text-ink-3">
                    Nothing on this page yet. As you study with Guru,
                    it will write here — and keep it corrected as
                    things change. You can also write it yourself.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  className="min-h-11"
                  onClick={() => {
                    setDraft(markdown)
                    setEditing(true)
                    setNotice(null)
                  }}
                >
                  <Pencil aria-hidden /> Edit
                </Button>
                {!confirmDeletePage ? (
                  <Button
                    variant="ghost"
                    className="min-h-11 text-error"
                    onClick={() => setConfirmDeletePage(true)}
                  >
                    <Trash2 aria-hidden /> Delete this page
                  </Button>
                ) : null}
              </div>
              {confirmDeletePage ? (
                <section
                  aria-label="Delete this page?"
                  className="rounded-2xl border border-error/30 bg-error/8 px-4 py-4"
                >
                  <h4 className="text-body font-semibold">
                    Delete this page?
                  </h4>
                  <p className="mt-1 text-ui text-ink-2">
                    Guru forgets what is on this page. The other pages
                    stay.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => void deletePage()}
                    >
                      {busy ? 'Deleting…' : 'Yes, delete this page'}
                    </Button>
                    <Button
                      variant="ghost"
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => setConfirmDeletePage(false)}
                    >
                      Keep it
                    </Button>
                  </div>
                </section>
              ) : null}
            </>
          )}
        </>
      ) : (
        <>
          {files.length === 0 ? (
            <div className="rounded-2xl border border-border bg-panel px-4 py-4">
              <p className="text-ui text-ink-3">
                The notebook is empty. As you study with Guru, it will
                start pages here about who you are, your weak spots
                and what worked — or add a page yourself below.
              </p>
            </div>
          ) : (
            <ul className="flex min-w-0 flex-col gap-2">
              {files.map((file) => {
                const updated = formatUpdated(file.updatedAt)
                return (
                  <li key={file.name}>
                    <button
                      type="button"
                      onClick={() => void openPage(file.name)}
                      className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-2xl border border-border bg-panel px-4 py-3 text-left"
                    >
                      <FileText
                        className="size-5 flex-none text-ink-3"
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ui font-medium">
                          {pageLabel(file.name)}
                        </span>
                        <span className="block truncate text-meta text-ink-3">
                          <span className="font-mono">{file.name}</span>
                          {PAGE_LABELS[file.name]
                            ? ` · ${PAGE_LABELS[file.name].hint}`
                            : ''}
                          {updated ? ` · Updated ${updated}` : ''}
                        </span>
                      </span>
                      <ChevronRight
                        className="size-5 flex-none text-ink-3"
                        aria-hidden
                      />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Input
              value={newPageName}
              onChange={(e) => setNewPageName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void createPage()
              }}
              placeholder="New page name, like weak-topics"
              aria-label="New page name"
              className="min-h-11 min-w-0 flex-1"
            />
            <Button
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => void createPage()}
            >
              <Plus aria-hidden /> Add page
            </Button>
          </div>

          {files.length > 0 && !confirmDeleteAll ? (
            <Button
              variant="ghost"
              className="min-h-11 self-start text-error"
              onClick={() => setConfirmDeleteAll(true)}
            >
              <Trash2 aria-hidden /> Delete the whole notebook
            </Button>
          ) : null}
          {confirmDeleteAll ? (
            <section
              aria-label="Delete the whole notebook?"
              className="rounded-2xl border border-error/30 bg-error/8 px-4 py-4"
            >
              <h4 className="text-body font-semibold">
                Delete the whole notebook?
              </h4>
              <p className="mt-1 text-ui text-ink-2">
                Every page goes, and Guru starts fresh with you. Your
                creations and chats stay untouched.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => void deleteAll()}
                >
                  {busy ? 'Deleting…' : 'Yes, delete it all'}
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => setConfirmDeleteAll(false)}
                >
                  Keep it
                </Button>
              </div>
            </section>
          ) : null}
        </>
      )}

      {notice ? (
        <p role="status" className="text-ui text-ink-2">
          {notice}
        </p>
      ) : null}
    </div>
  )
}
