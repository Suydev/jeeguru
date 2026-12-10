// web/src/lib/studioStore.ts
/**
 * Guru Studio artefacts (Suyash, 2026-12-10): things the student asked
 * the agent to make — PYQ sets picked from the real bank, revision
 * sheets pointing at a Concept Sheet chapter. Kept per account on
 * this device (same envelope pattern as the notebook/pins), so two
 * accounts on one device never see each other's studio. Every action
 * is visible and reversible: rename, delete, reopen.
 */

export interface StudioArtefact {
  id: string
  kind: 'pyq-set' | 'revision-sheet'
  title: string
  /** What the student asked for, verbatim. */
  prompt: string
  /** Real bank question ids (pyq-set). Never invented. */
  qids: string[]
  /** Honest pool size the set was picked from. */
  poolCount: number
  chapterName?: string
  subject?: string
  createdAt: number
}

const VERSION = 1

function keyFor(accountId: string | null): string {
  return `jeeguru:studio:v${VERSION}:${accountId ?? 'signed-out'}`
}

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = 'jeeguru:studio:probe'
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

export function loadStudio(accountId: string | null): StudioArtefact[] {
  const s = storage()
  if (!s) return []
  try {
    const raw = s.getItem(keyFor(accountId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (x): x is StudioArtefact =>
        !!x &&
        typeof x === 'object' &&
        typeof (x as StudioArtefact).id === 'string' &&
        typeof (x as StudioArtefact).title === 'string' &&
        Array.isArray((x as StudioArtefact).qids),
    )
  } catch {
    return []
  }
}

export function saveStudio(
  accountId: string | null,
  items: StudioArtefact[],
): void {
  const s = storage()
  if (!s) return
  try {
    s.setItem(keyFor(accountId), JSON.stringify(items))
  } catch {
    // Quota or private mode: the studio simply doesn't persist.
  }
}

export function newStudioId(): string {
  return `studio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
