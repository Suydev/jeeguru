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
  applyBundle,
  bundleCounts,
  collectBundle,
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

  function exportCopy() {
    const bundle = collectBundle(accountId)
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
    toast(
      `Copy saved — ${counts.memoryFiles} agent files and ${counts.creations} Studio creations. Keep it somewhere safe.`,
    )
  }

  async function pickImport(file: File) {
    const bundle = parseBundle(await file.text())
    if (!bundle) {
      toast('That file is not a JEE Guru data copy. Nothing was changed.')
      return
    }
    setPendingImport(bundle)
  }

  function confirmImport() {
    if (!pendingImport) return
    const report = applyBundle(accountId, pendingImport)
    setPendingImport(null)
    const kept =
      report.memoryFiles.keptBoth.length + report.creationsKeptBoth
    toast(
      `Imported — ${report.memoryFiles.added.length} agent files and ${report.creationsAdded} creations added` +
        (kept > 0
          ? `, ${kept} differing ${kept === 1 ? 'copy' : 'copies'} kept beside the original.`
          : '.'),
    )
  }

  const counts = pendingImport ? bundleCounts(pendingImport) : null

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label>Your copy</Label>
        <p className="text-meta text-ink-3">
          Save everything of yours — agent memory files, Guru Studio
          creations and device preferences — as one file. On a new
          browser, import it and everything is back. Keys and passwords
          are never included.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            disabled={busy !== null}
            onClick={exportCopy}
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
            accept="application/json,.json"
            className="hidden"
            aria-label="Choose your JEE Guru data copy"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void pickImport(file)
            }}
          />
        </div>
        {pendingImport && counts ? (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-meta">
              This copy holds {counts.memoryFiles} agent files and{' '}
              {counts.creations} Studio creations. Anything different
              from what is here is kept beside the original — nothing
              is overwritten.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" onClick={confirmImport}>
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
