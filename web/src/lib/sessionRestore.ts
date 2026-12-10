/**
 * Full session restore (Suyash, 2026-12-10): closing the browser tab
 * must never lose the student's place. Whatever panel/tab was open —
 * chat, Studio creation, drill, concept sheet, Settings section —
 * reopens exactly there on return, per account, across reloads and
 * app-update refreshes. Scroll position of the chat thread rides
 * along where it is sensible.
 *
 * One small record per account in localStorage. Every read validates
 * shape and panel name; a corrupt or stale record restores nothing
 * rather than breaking the shell.
 */

export type RestorablePanel =
  | 'pastChats'
  | 'pyqPractice'
  | 'dailyChallenge'
  | 'conceptSheet'
  | 'stats'
  | 'studio'
  | 'deck'
  | 'notebook'
  | 'missed'
  | 'settings'

const PANELS: readonly RestorablePanel[] = [
  'pastChats',
  'pyqPractice',
  'dailyChallenge',
  'conceptSheet',
  'stats',
  'studio',
  'deck',
  'notebook',
  'missed',
  'settings',
]

export interface SessionRestoreRecord {
  v: 1
  /** The one overlay panel that was open, if any. */
  panel: RestorablePanel | null
  /** Concept-sheet landing target, when the sheet was open at one. */
  conceptSheetTarget: {
    bankChapter?: string
    bankSubject?: string
    topicHint?: string | null
  } | null
  conceptSheetChapter: string | null
  /** Chapter drill screen that was open (serialisable meta). */
  drillChapter: Record<string, unknown> | null
  /** Attempt session that was open (qids + position). */
  attemptSession: {
    qids: string[]
    startIndex?: number
    title: string
    uniqueSet?: boolean
    autoStartTimer?: boolean
  } | null
  /** Settings tab: general | voice | model | account | data. */
  settingsTab: string | null
  /** Studio creation that was open, and whether memory was showing. */
  studioSelectedId: string | null
  studioShowMemory: boolean
  /** Chat thread scroll, tied to the chat it belongs to. */
  scrollChatId: string | null
  scrollTop: number | null
  updatedAt: number
}

const EMPTY: SessionRestoreRecord = {
  v: 1,
  panel: null,
  conceptSheetTarget: null,
  conceptSheetChapter: null,
  drillChapter: null,
  attemptSession: null,
  settingsTab: null,
  studioSelectedId: null,
  studioShowMemory: false,
  scrollChatId: null,
  scrollTop: null,
  updatedAt: 0,
}

let accountId: string | null = null

export function configureSessionRestoreAccount(id: string | null): void {
  accountId = id
}

function storageKey(): string {
  return accountId
    ? `jeeguru:session-restore:v1:${accountId}`
    : 'jeeguru:session-restore:v1:signed-out'
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

export function parseSessionRestore(raw: string | null): SessionRestoreRecord {
  if (!raw) return { ...EMPTY }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isRecord(parsed) || parsed.v !== 1) return { ...EMPTY }
    const panel =
      typeof parsed.panel === 'string' &&
      (PANELS as readonly string[]).includes(parsed.panel)
        ? (parsed.panel as RestorablePanel)
        : null
    const target = isRecord(parsed.conceptSheetTarget)
      ? {
          bankChapter: String(parsed.conceptSheetTarget.bankChapter ?? ''),
          bankSubject: String(parsed.conceptSheetTarget.bankSubject ?? ''),
          topicHint:
            typeof parsed.conceptSheetTarget.topicHint === 'string'
              ? parsed.conceptSheetTarget.topicHint
              : null,
        }
      : null
    const attempt = isRecord(parsed.attemptSession)
      ? {
          qids: Array.isArray(parsed.attemptSession.qids)
            ? parsed.attemptSession.qids.filter(
                (q): q is string => typeof q === 'string',
              )
            : [],
          startIndex:
            typeof parsed.attemptSession.startIndex === 'number'
              ? parsed.attemptSession.startIndex
              : 0,
          title:
            typeof parsed.attemptSession.title === 'string'
              ? parsed.attemptSession.title
              : 'Attempt question',
          uniqueSet: parsed.attemptSession.uniqueSet === true,
          autoStartTimer: parsed.attemptSession.autoStartTimer === true,
        }
      : null
    return {
      v: 1,
      panel,
      conceptSheetTarget: target?.bankChapter || target?.bankSubject ? target : null,
      conceptSheetChapter:
        typeof parsed.conceptSheetChapter === 'string'
          ? parsed.conceptSheetChapter
          : null,
      drillChapter: isRecord(parsed.drillChapter)
        ? parsed.drillChapter
        : null,
      attemptSession: attempt && attempt.qids.length > 0 ? attempt : null,
      settingsTab:
        typeof parsed.settingsTab === 'string' ? parsed.settingsTab : null,
      studioSelectedId:
        typeof parsed.studioSelectedId === 'string'
          ? parsed.studioSelectedId
          : null,
      studioShowMemory: parsed.studioShowMemory === true,
      scrollChatId:
        typeof parsed.scrollChatId === 'string' ? parsed.scrollChatId : null,
      scrollTop:
        typeof parsed.scrollTop === 'number' &&
        Number.isFinite(parsed.scrollTop)
          ? parsed.scrollTop
          : null,
      updatedAt:
        typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    }
  } catch {
    return { ...EMPTY }
  }
}

export function loadSessionRestore(): SessionRestoreRecord {
  try {
    return parseSessionRestore(localStorage.getItem(storageKey()))
  } catch {
    return { ...EMPTY }
  }
}

/** Merge a patch into the record. Never throws. */
export function patchSessionRestore(
  patch: Partial<Omit<SessionRestoreRecord, 'v' | 'updatedAt'>>,
): void {
  try {
    const next: SessionRestoreRecord = {
      ...loadSessionRestore(),
      ...patch,
      v: 1,
      updatedAt: Date.now(),
    }
    localStorage.setItem(storageKey(), JSON.stringify(next))
  } catch {
    // Storage pressure / private mode: restore is best-effort, the
    // app itself never depends on it.
  }
}
