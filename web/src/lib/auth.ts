import { useSyncExternalStore } from 'react'

import { recordAppError } from './errorLog'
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

// Account POSTs must never hang forever: on 2026-12-10 a sign-up on
// the new domain sat unanswered for ten minutes because this fetch
// had no bound (the session GET already had one). Thirty seconds is
// far past a healthy answer (~5 s worst case) and lands the student
// on a plain try-again message instead of a frozen form.
const AUTH_POST_TIMEOUT_MS = 30_000

async function postBounded(path: string, payload: Record<string, string>): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), AUTH_POST_TIMEOUT_MS)
  try {
    return await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    })
  } finally {
    clearTimeout(timer)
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

const AUTH_OP_LABEL: Record<string, string> = {
  '/api/auth/signup': 'Sign up',
  '/api/auth/login': 'Sign in',
  '/api/auth/claim': 'Account claim',
  '/api/auth/forgot-password': 'Forgot password',
  '/api/auth/reset-password': 'Password reset',
  '/api/auth/change-password': 'Change password',
  '/api/auth/magic-link': 'Sign-in link',
  '/api/auth/token-session': 'Email link',
  '/api/auth/invite': 'Invite',
  '/api/auth/change-email': 'Change email',
  '/api/auth/reauthenticate': 'Security check',
  '/api/auth/delete-account': 'Delete account',
}

async function postCredentials(
  path: '/api/auth/signup' | '/api/auth/login' | '/api/auth/claim',
  payload: Record<string, string>,
): Promise<AuthResult> {
  // Only transport and server failures are recorded (lib/errorLog):
  // a 4xx here is the server ANSWERING (wrong password, locked) —
  // a student state, not an app error. The log line never carries the
  // email or password, only the operation and what failed.
  let res: Response
  try {
    res = await postBounded(path, payload)
  } catch (error) {
    recordAppError('Sign in', 'api', `${AUTH_OP_LABEL[path]} could not reach the server`)
    // A bounded wait that expires is a plain student state, not a
    // thrown transport error the form cannot explain.
    if (error instanceof DOMException && error.name === 'AbortError') {
      return {
        ok: false,
        session: null,
        message: 'That took too long. Check your connection and try again.',
      }
    }
    throw error
  }
  if (res.status >= 500) {
    recordAppError('Sign in', 'api', `${AUTH_OP_LABEL[path]} failed on the server (${res.status})`)
  }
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
    const res = await postBounded(path, payload)
    if (res.status >= 500) {
      recordAppError('Sign in', 'api', `${AUTH_OP_LABEL[path] ?? 'Account request'} failed on the server (${res.status})`)
    }
    const body = await readJson<{ ok?: boolean; message?: string }>(res)
    return {
      ok: res.ok && body?.ok !== false,
      message: body?.message,
    }
  } catch {
    recordAppError('Sign in', 'api', `${AUTH_OP_LABEL[path] ?? 'Account request'} could not reach the server`)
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
        recordAppError('Sign in', 'api', `Session check failed (${res.status})`)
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
      recordAppError('Sign in', 'api', 'Session check could not reach the server')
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

  async magicLink(email: string): Promise<SimpleResult> {
    return postSimple('/api/auth/magic-link', { email })
  }

  async tokenSession(accessToken: string): Promise<AuthResult> {
    try {
      const res = await postBounded('/api/auth/token-session', { accessToken })
      const body = await readJson<SessionResponse>(res)
      const session = validSession(body)
      if (res.ok && session) {
        this.set({ status: 'signed-in', session, error: null })
        return { ok: true, session }
      }
      return { ok: false, session: null, message: body?.message }
    } catch {
      return { ok: false, session: null, message: 'Could not reach the server. Try again.' }
    }
  }

  async invite(email: string): Promise<SimpleResult> {
    return postSimple('/api/auth/invite', { email })
  }

  async changeEmail(email: string, password: string): Promise<SimpleResult> {
    return postSimple('/api/auth/change-email', { email, password })
  }

  async reauthenticate(password: string): Promise<SimpleResult> {
    return postSimple('/api/auth/reauthenticate', { password })
  }

  async deleteAccount(password: string): Promise<SimpleResult> {
    const result = await postSimple('/api/auth/delete-account', { password })
    if (result.ok) {
      void clearAudioCache()
      this.set({ status: 'signed-out', session: null, error: null })
    }
    return result
  }

  async logout(): Promise<void> {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
    }).catch(() => undefined)
    // Cached Listen clips derive from this account's own chats — they
    // leave with the account (the 'jeeguru-audio' store in lib/tts).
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
