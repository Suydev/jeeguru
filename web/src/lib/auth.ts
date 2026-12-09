import { useSyncExternalStore } from 'react'

import { clearAudioCache } from './tts'

export interface AccountIdentity {
  id: string
  name: string
  createdAt?: string
  importedAt?: string | null
}

export interface AccountSession {
  account: AccountIdentity
  expiresAt: string
  serverNow?: string
}

export type AuthStatus = 'loading' | 'signed-out' | 'signed-in' | 'error'

export interface AuthSnapshot {
  status: AuthStatus
  session: AccountSession | null
  error: string | null
}

export interface AuthResult {
  ok: boolean
  session: AccountSession | null
  message?: string
  retryAfterSeconds?: number
  locked?: boolean
}

interface SessionResponse {
  authenticated?: boolean
  account?: AccountIdentity
  expiresAt?: string
  serverNow?: string
  message?: string
}

const GENERIC_AUTH_ERROR = 'Email or password is incorrect.'
const EMPTY: AuthSnapshot = { status: 'loading', session: null, error: null }

function retryAfterSeconds(res: Response): number | undefined {
  const raw = res.headers.get('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw)
  return Number.isFinite(seconds) ? seconds : undefined
}

async function readJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T
  } catch {
    return null
  }
}

function validSession(body: SessionResponse | null): AccountSession | null {
  if (!body?.authenticated || !body.account || !body.expiresAt) return null
  return {
    account: body.account,
    expiresAt: body.expiresAt,
    serverNow: body.serverNow,
  }
}

async function postCredentials(
  path: '/api/auth/signup' | '/api/auth/login' | '/api/auth/claim',
  payload: Record<string, string>,
): Promise<AuthResult> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = await readJson<SessionResponse>(res)
  const session = validSession(body)
  if (res.ok && session) return { ok: true, session }

  const locked = res.status === 423 || res.status === 429
  return {
    ok: false,
    session: null,
    message: locked ? body?.message : body?.message ?? GENERIC_AUTH_ERROR,
    retryAfterSeconds: retryAfterSeconds(res),
    locked,
  }
}

export interface SimpleResult {
  ok: boolean
  message?: string
}

async function postSimple(
  path: string,
  payload: Record<string, string>,
): Promise<SimpleResult> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const body = await readJson<{ ok?: boolean; message?: string }>(res)
    return {
      ok: res.ok && body?.ok !== false,
      message: body?.message,
    }
  } catch {
    return { ok: false, message: 'Could not reach the server. Try again.' }
  }
}

class BrowserAuthStore {
  private snapshot: AuthSnapshot = EMPTY
  private readonly listeners = new Set<() => void>()

  getSnapshot = () => this.snapshot

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async refresh(): Promise<AuthSnapshot> {
    this.set({ ...this.snapshot, status: 'loading', error: null })
    // A stalled session request must not hold the app on the blank loading
    // screen forever: bound it, and let the catch below land on the same
    // 'error' state as any other failed check.
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    try {
      const res = await fetch('/api/auth/session', {
        credentials: 'include',
        signal: ctrl.signal,
      })
      if (!res.ok) {
        // Any non-200 (503 unconfigured, 404 on a mixed-version server,
        // a proxy error) means the accounts system did not answer: the
        // app runs in local mode and the shell must not gate on a
        // session that cannot exist. Only a 200 {authenticated:false}
        // is a definitive signed-out.
        const next: AuthSnapshot = {
          status: 'error',
          session: null,
          error: 'Cloud accounts are unavailable on this server.',
        }
        this.set(next)
        return next
      }
      const session = validSession(await readJson<SessionResponse>(res))
      const next: AuthSnapshot = session
        ? { status: 'signed-in', session, error: null }
        : { status: 'signed-out', session: null, error: null }
      this.set(next)
      return next
    } catch {
      const next: AuthSnapshot = {
        status: 'error',
        session: null,
        error: 'Could not check your session.',
      }
      this.set(next)
      return next
    } finally {
      clearTimeout(timer)
    }
  }

  async signup(email: string, password: string): Promise<AuthResult> {
    const result = await postCredentials('/api/auth/signup', { email, password })
    this.applyResult(result)
    return result
  }

  async login(email: string, password: string): Promise<AuthResult> {
    const result = await postCredentials('/api/auth/login', { email, password })
    this.applyResult(result)
    return result
  }

  /** One-time setup for accounts created before email login existed. */
  async claim(
    name: string,
    password: string,
    email: string,
    newPassword: string,
  ): Promise<AuthResult> {
    const result = await postCredentials('/api/auth/claim', {
      name,
      password,
      email,
      newPassword,
    })
    this.applyResult(result)
    return result
  }

  async forgotPassword(email: string): Promise<SimpleResult> {
    return postSimple('/api/auth/forgot-password', { email })
  }

  async resetPassword(accessToken: string, password: string): Promise<SimpleResult> {
    return postSimple('/api/auth/reset-password', { accessToken, password })
  }

  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<SimpleResult> {
    return postSimple('/api/auth/change-password', {
      currentPassword,
      newPassword,
    })
  }

  async logout(): Promise<void> {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
    }).catch(() => undefined)
    // Cached Listen clips derive from this account's own chats — they
    // leave with the account (the 'jeerag-audio' store in lib/tts).
    void clearAudioCache()
    this.set({ status: 'signed-out', session: null, error: null })
  }

  private applyResult(result: AuthResult) {
    if (result.ok && result.session) {
      this.set({ status: 'signed-in', session: result.session, error: null })
    } else {
      this.set({ status: 'signed-out', session: null, error: result.message ?? null })
    }
  }

  private set(snapshot: AuthSnapshot) {
    this.snapshot = snapshot
    for (const listener of this.listeners) listener()
  }
}

export const authClient = new BrowserAuthStore()

export function useAuthSnapshot(): AuthSnapshot {
  return useSyncExternalStore(authClient.subscribe, authClient.getSnapshot)
}

export function requireSignedIn(snapshot: AuthSnapshot): AccountSession | null {
  return snapshot.status === 'signed-in' ? snapshot.session : null
}
