// web/src/components/shell/YourDataSection.tsx
/**
 * Settings → Your data (Suyash, 2026-12-10): export a copy of
 * everything, import it on a new browser, and optionally sync to
 * the student's own Google Drive. Plain words, honest status.
 * Drive is an upgrade, never a gate — everything works without it.
 */
import { useRef, useState } from 'react'
import { toast } from '@/components/ui/sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useAuthSnapshot } from '@/lib/auth'
import {
  applyBundleFull,
  bundleCounts,
  collectBundleFull,
  parseBundle,
  type StudentDataBundle,
} from '@/lib/studentData'
import {
  connectAndSync,
  disconnectDrive,
  driveClientId,
  loadDriveStatus,
  syncNow,
  type DriveStatus,
} from '@/lib/driveSync'

function plainError(err: unknown): string {
  return err instanceof Error
    ? err.message
    : 'Something went wrong. Your files on this device are safe — try again.'
}

export function YourDataSection() {
  const auth = useAuthSnapshot()
  const accountId = auth.session?.account.id ?? null
  const [status, setStatus] = useState<DriveStatus>(() =>
    loadDriveStatus(accountId),
  )
  const [busy, setBusy] = useState<string | null>(null)
  const [pendingImport, setPendingImport] =
    useState<StudentDataBundle | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const driveReady = driveClientId() !== null
  const connected = status.folderId !== null

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label)
    try {
      await work()
    } catch (err) {
      toast(plainError(err))
    } finally {
      setBusy(null)
    }
  }

  async function exportCopy() {
    const bundle = await collectBundleFull(accountId)
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `jee-guru-my-data-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    const counts = bundleCounts(bundle)
    const total = counts.lines.reduce((n, l) => n + l.count, 0)
    toast(
      `Copy saved — ${total} items of yours in one file. Keep it somewhere safe.`,
    )
  }

  async function pickImport(files: File[]) {
    let bundle: StudentDataBundle | null = null
    const memoryFiles: Record<string, string> = {}
    for (const file of files) {
      if (/\.md$/i.test(file.name)) {
        memoryFiles[`memory/${file.name}`] = await file.text()
        continue
      }
      bundle = parseBundle(await file.text()) ?? bundle
    }
    if (!bundle && Object.keys(memoryFiles).length === 0) {
      toast('That file is not a JEE Guru data copy. Nothing was changed.')
      return
    }
    setPendingImport(
      bundle
        ? { ...bundle, files: { ...bundle.files, ...memoryFiles } }
        : {
            format: 'jeeguru-student-data',
            version: 1,
            exportedAt: '',
            files: memoryFiles,
          },
    )
  }

  async function confirmImport() {
    if (!pendingImport) return
    const report = await applyBundleFull(accountId, pendingImport)
    setPendingImport(null)
    const kept =
      report.memoryFiles.keptBoth.length +
      report.creationsKeptBoth +
      report.stores.reduce((n, l) => n + l.keptBoth, 0)
    const added =
      report.memoryFiles.added.length +
      report.creationsAdded +
      report.deckCardsAdded +
      report.stores.reduce((n, l) => n + l.added, 0)
    toast(
      `Imported — ${added} items added` +
        (kept > 0
          ? `, ${kept} differing ${kept === 1 ? 'copy' : 'copies'} kept beside the original.`
          : '.') +
        (report.notes.length ? ` ${report.notes[0]}` : ''),
    )
  }

  const counts = pendingImport ? bundleCounts(pendingImport) : null

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label>Your copy</Label>
        <p className="text-meta text-ink-3">
          Save everything of yours — agent memory files, Guru Studio
          creations, chats, Doubt Deck, Notebook, saved sheets, drill
          progress and settings — as one file. On a new browser, import
          it and everything is back. You can also pick the .md memory
          files from your Drive “JEE Guru” folder. Your own-model API
          key and passwords are never included — add the key again on
          the new browser.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            disabled={busy !== null}
            onClick={() => void run('export', exportCopy)}
          >
            Export everything
          </Button>
          <Button
            className="min-h-11"
            variant="outline"
            disabled={busy !== null}
            onClick={() => fileRef.current?.click()}
          >
            Import a copy
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json,.md,text/markdown"
            multiple
            className="hidden"
            aria-label="Choose your JEE Guru data copy"
            onChange={(e) => {
              const files = e.target.files ? [...e.target.files] : []
              e.target.value = ''
              if (files.length) void pickImport(files)
            }}
          />
        </div>
        {pendingImport && counts ? (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-meta">This copy holds:</p>
            <ul className="space-y-0.5 text-meta text-ink-3">
              {counts.lines.map((l) => (
                <li key={l.label}>
                  {l.label}: {l.count}
                </li>
              ))}
            </ul>
            <p className="text-meta text-ink-3">
              Anything different from what is here is kept beside the
              original — nothing is overwritten.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                disabled={busy !== null}
                onClick={() => void run('import', confirmImport)}
              >
                Import now
              </Button>
              <Button
                className="min-h-11"
                variant="outline"
                onClick={() => setPendingImport(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="space-y-2">
        <Label>Google Drive sync</Label>
        <p className="text-meta text-ink-3">
          Keep your agent files and creations in a “JEE Guru” folder in
          your own Drive, synced straight from this browser. We never
          see those files. Everything also works without Drive — it
          just stays on this device.
        </p>
        {!driveReady ? (
          <p className="text-meta text-ink-3">
            Drive sync is not switched on yet — the Google sign-in id
            is still being set up. Export and import above work now.
          </p>
        ) : connected ? (
          <>
            <p className="text-meta">
              Connected
              {status.connectedEmail ? ` as ${status.connectedEmail}` : ''}
              {status.lastSyncedAt
                ? ` · last synced ${new Date(status.lastSyncedAt).toLocaleString()}`
                : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                disabled={busy !== null}
                onClick={() =>
                  void run('sync', async () => {
                    const result = await syncNow(accountId)
                    setStatus(result.status)
                    toast(
                      result.keptBoth.length > 0
                        ? `Synced. ${result.keptBoth.length} differing ${result.keptBoth.length === 1 ? 'copy was' : 'copies were'} kept beside the original.`
                        : 'Synced with your Drive.',
                    )
                  })
                }
              >
                {busy === 'sync' ? 'Syncing…' : 'Sync now'}
              </Button>
              <Button
                className="min-h-11"
                variant="outline"
                disabled={busy !== null}
                onClick={() => {
                  disconnectDrive(accountId)
                  setStatus(loadDriveStatus(accountId))
                  toast(
                    'Disconnected on this device. Your files stay in your Drive.',
                  )
                }}
              >
                Disconnect
              </Button>
            </div>
          </>
        ) : (
          <Button
            className="min-h-11"
            disabled={busy !== null}
            onClick={() =>
              void run('connect', async () => {
                const result = await connectAndSync(accountId)
                setStatus(result.status)
                toast('Drive connected and synced.')
              })
            }
          >
            {busy === 'connect' ? 'Connecting…' : 'Connect Google Drive'}
          </Button>
        )}
      </div>
    </div>
  )
}
