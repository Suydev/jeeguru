// web/src/lib/driveSync.ts
/**
 * Google Drive sync (Suyash, 2026-12-10): the student's own Drive
 * holds their agent files + Studio creations, in a visible
 * "JEE Guru" folder. The browser talks straight to Drive with a
 * Google sign-in token that lives only in memory — our server
 * never sees the token or the files, and literally cannot read
 * them. Drive is an upgrade, never a gate: without it everything
 * keeps working on this device.
 *
 * Scope is drive.file only (files this app creates): no Google
 * verification review, no user cap, and the app cannot touch
 * anything else in the student's Drive.
 *
 * The Client ID is public configuration, not a secret. It comes
 * from VITE_GOOGLE_DRIVE_CLIENT_ID at build time, or a device
 * override (jeeguru:drive-client-id) so it can be set before the
 * next deploy. Until one exists, Settings says so plainly.
 */
import {
  applyBundleFull,
  collectBundleFull,
  mergeFiles,
  type StudentDataBundle,
} from './studentData'

export const DRIVE_FOLDER_NAME = 'JEE Guru'
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const GIS_SRC = 'https://accounts.google.com/gsi/client'

export function driveClientId(): string | null {
  const fromEnv = (
    import.meta as { env?: Record<string, string | undefined> }
  ).env?.VITE_GOOGLE_DRIVE_CLIENT_ID
  if (fromEnv) return fromEnv
  try {
    return window.localStorage.getItem('jeeguru:drive-client-id')
  } catch {
    return null
  }
}

export interface DriveStatus {
  connectedEmail: string | null
  folderId: string | null
  lastSyncedAt: number | null
}

function statusKey(accountId: string | null): string {
  return `jeeguru:drive-status:v1:${accountId ?? 'signed-out'}`
}

export function loadDriveStatus(accountId: string | null): DriveStatus {
  try {
    const raw = window.localStorage.getItem(statusKey(accountId))
    if (raw) {
      const p = JSON.parse(raw) as Partial<DriveStatus>
      return {
        connectedEmail: p.connectedEmail ?? null,
        folderId: p.folderId ?? null,
        lastSyncedAt: p.lastSyncedAt ?? null,
      }
    }
  } catch {
    // fall through to empty status
  }
  return { connectedEmail: null, folderId: null, lastSyncedAt: null }
}

function saveDriveStatus(accountId: string | null, status: DriveStatus) {
  try {
    window.localStorage.setItem(statusKey(accountId), JSON.stringify(status))
  } catch {
    // status is a convenience, never a blocker
  }
}

/* ---------------- Google sign-in (GIS), token in memory only ------- */

interface TokenResponse {
  access_token?: string
  error?: string
}

interface GisTokenClient {
  requestAccessToken: (opts?: { prompt?: string }) => void
}

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (cfg: {
            client_id: string
            scope: string
            callback: (resp: TokenResponse) => void
            error_callback?: (err: { type?: string }) => void
          }) => GisTokenClient
          revoke: (token: string, done?: () => void) => void
        }
      }
    }
  }
}

let accessToken: string | null = null
// Which JEE Guru account the in-memory token was connected under.
// Without this, signing out and in as another account on the same
// device would reuse the first account's Google token and sync the
// second account's files into the first account's Drive (security
// audit 2026-12-10, part C). A mismatch forgets + revokes the token
// and asks Google again.
let accessTokenAccount: string | null | undefined = undefined
let gisLoading: Promise<void> | null = null

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  if (gisLoading) return gisLoading
  gisLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = GIS_SRC
    script.async = true
    script.onload = () => resolve()
    script.onerror = () =>
      reject(new Error('Google sign-in could not load. Check your connection and try again.'))
    document.head.appendChild(script)
  })
  return gisLoading
}

/** Ask Google for a Drive token. Popup; resolves with the token. */
export async function requestDriveToken(
  interactive: boolean,
): Promise<string> {
  const clientId = driveClientId()
  if (!clientId) {
    throw new Error(
      'Drive sync is not switched on yet — the Google sign-in id is still being set up.',
    )
  }
  await loadGis()
  const oauth2 = window.google?.accounts.oauth2
  if (!oauth2) throw new Error('Google sign-in could not load. Try again.')
  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.access_token) {
          accessToken = resp.access_token
          resolve(resp.access_token)
        } else {
          reject(
            new Error(
              'Google did not connect Drive. Nothing was changed — you can try again.',
            ),
          )
        }
      },
      error_callback: () =>
        reject(
          new Error(
            'Google sign-in was closed or blocked. Nothing was changed — you can try again.',
          ),
        ),
    })
    client.requestAccessToken(interactive ? {} : { prompt: '' })
  })
}

export function forgetDriveToken(): void {
  if (accessToken && window.google?.accounts.oauth2) {
    window.google.accounts.oauth2.revoke(accessToken)
  }
  accessToken = null
  accessTokenAccount = undefined
}

/** The in-memory token, only if it was connected under this account. */
function tokenForAccount(accountId: string | null): string | null {
  if (accessToken && accessTokenAccount !== accountId) forgetDriveToken()
  return accessToken
}

/* ---------------- Drive REST client (injectable for tests) --------- */

export type FetchFn = (
  input: string,
  init?: RequestInit,
) => Promise<Response>

export interface DriveFileMeta {
  id: string
  name: string
  modifiedTime?: string
}

/** Bundle path <-> flat file name inside the JEE Guru folder. */
export function driveFileName(path: string): string {
  return path.replaceAll('/', '__')
}
export function bundlePath(name: string): string {
  return name.replaceAll('__', '/')
}

export class DriveClient {
  constructor(
    private token: string,
    private fetchFn: FetchFn = (input, init) => fetch(input, init),
  ) {}

  private async call(
    url: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const resp = await this.fetchFn(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(init.headers ?? {}),
      },
    })
    if (!resp.ok) {
      throw new Error(
        resp.status === 401 || resp.status === 403
          ? 'Google sign-in expired. Connect Drive again to keep syncing.'
          : 'Drive could not be reached. Your files on this device are safe — try again in a moment.',
      )
    }
    return resp
  }

  async aboutEmail(): Promise<string | null> {
    try {
      const resp = await this.call(
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
      )
      const body = (await resp.json()) as {
        user?: { emailAddress?: string }
      }
      return body.user?.emailAddress ?? null
    } catch {
      return null
    }
  }

  async ensureFolder(): Promise<string> {
    const q = encodeURIComponent(
      `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    )
    const resp = await this.call(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
    )
    const body = (await resp.json()) as { files?: DriveFileMeta[] }
    if (body.files && body.files.length > 0) return body.files[0].id
    const created = await this.call(
      'https://www.googleapis.com/drive/v3/files?fields=id',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: DRIVE_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
        }),
      },
    )
    const folder = (await created.json()) as { id: string }
    return folder.id
  }

  async listFiles(folderId: string): Promise<DriveFileMeta[]> {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`)
    const resp = await this.call(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&pageSize=1000`,
    )
    const body = (await resp.json()) as { files?: DriveFileMeta[] }
    return body.files ?? []
  }

  async download(fileId: string): Promise<string> {
    const resp = await this.call(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    )
    return resp.text()
  }

  async upload(
    folderId: string,
    name: string,
    content: string,
    existingId?: string,
  ): Promise<string> {
    const metadata = existingId
      ? { name }
      : { name, parents: [folderId] }
    const boundary = `jeeguru-${Math.random().toString(36).slice(2)}`
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n--${boundary}\r\n` +
      `Content-Type: text/plain; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`
    const url = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart&fields=id`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id'
    const resp = await this.call(url, {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    })
    const out = (await resp.json()) as { id: string }
    return out.id
  }
}

/* ---------------- Sync engine -------------------------------------- */

export interface SyncResult {
  status: DriveStatus
  pulled: number
  pushed: number
  keptBoth: string[]
}

/**
 * Two-way sync of the bundle files: pull Drive copies, merge
 * keep-both into this device, push the merged set back. The
 * student's files end up identical on device and Drive, with any
 * differing copy kept beside the original — never overwritten.
 */
export async function syncWithDrive(
  accountId: string | null,
  client: DriveClient,
): Promise<SyncResult> {
  const folderId = await client.ensureFolder()
  const remoteMeta = await client.listFiles(folderId)
  const remoteByName = new Map(remoteMeta.map((f) => [f.name, f]))

  const remoteFiles: Record<string, string> = {}
  for (const meta of remoteMeta) {
    if (meta.name === 'manifest.json') continue
    remoteFiles[bundlePath(meta.name)] = await client.download(meta.id)
  }

  const local = await collectBundleFull(accountId)
  const merged = mergeFiles(local.files, remoteFiles)
  const bundle: StudentDataBundle = { ...local, files: merged.files }
  await applyBundleFull(accountId, bundle)
  // Re-collect so creations/settings merges are reflected in the push.
  const finalFiles: Record<string, string> =
    (await collectBundleFull(accountId)).files
  for (const [path, content] of Object.entries(merged.files)) {
    if (path.startsWith('memory/')) finalFiles[path] = content
  }

  let pushed = 0
  for (const [path, content] of Object.entries(finalFiles)) {
    const name = driveFileName(path)
    const existing = remoteByName.get(name)
    if (existing && remoteFiles[path] === content) continue
    await client.upload(folderId, name, content, existing?.id)
    pushed += 1
  }
  await client.upload(
    folderId,
    'manifest.json',
    JSON.stringify(
      {
        format: 'jeeguru-student-data',
        version: 1,
        syncedAt: new Date().toISOString(),
        files: Object.keys(finalFiles).sort(),
      },
      null,
      2,
    ),
    remoteByName.get('manifest.json')?.id,
  )

  const status: DriveStatus = {
    connectedEmail:
      (await client.aboutEmail()) ??
      loadDriveStatus(accountId).connectedEmail,
    folderId,
    lastSyncedAt: Date.now(),
  }
  saveDriveStatus(accountId, status)
  return {
    status,
    pulled: merged.report.added.length,
    pushed,
    keptBoth: merged.report.keptBoth,
  }
}

/** Connect (Google popup) then run a first sync. */
export async function connectAndSync(
  accountId: string | null,
): Promise<SyncResult> {
  const token = await requestDriveToken(true)
  accessTokenAccount = accountId
  return syncWithDrive(accountId, new DriveClient(token))
}

/** Sync again; reuses the in-memory token or quietly asks Google. */
export async function syncNow(
  accountId: string | null,
): Promise<SyncResult> {
  const token = tokenForAccount(accountId) ?? (await requestDriveToken(false))
  accessTokenAccount = accountId
  return syncWithDrive(accountId, new DriveClient(token))
}

/** Disconnect this device. Files stay in the student's Drive. */
export function disconnectDrive(accountId: string | null): void {
  forgetDriveToken()
  saveDriveStatus(accountId, {
    connectedEmail: null,
    folderId: null,
    lastSyncedAt: loadDriveStatus(accountId).lastSyncedAt,
  })
}
