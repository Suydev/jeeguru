// FreeLimitBanner — limit-hit banner with 12-hour reset countdown
// (Suyash, 2026-12-12). Windows 01:00-13:00 / 13:00-01:00 IST;
// banner shows only when a free bucket is empty, counts down to
// the next 1 o'clock, then re-checks itself so the banner clears
// on refresh without the student doing anything. Plain words,
// solid content surface (fingerprint: glass is navigation only).
import { useCallback, useEffect, useRef, useState } from 'react'
import { Clock, X } from 'lucide-react'
import { fetchFreeLimit, type FreeLimitStatus } from '@/lib/api'

function countdownText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${h}:${pad(m)}:${pad(sec)}`
}

export function FreeLimitBanner() {
  const [status, setStatus] = useState<FreeLimitStatus | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [dismissedFor, setDismissedFor] = useState<string | null>(() => {
    try { return sessionStorage.getItem('jeeguru-limit-banner-dismissed') }
    catch { return null }
  })
  const refreshing = useRef(false)

  const load = useCallback(async () => {
    const next = await fetchFreeLimit()
    if (next) setStatus(next)
  }, [])

  useEffect(() => {
    void load()
    const poll = window.setInterval(() => { void load() }, 60_000)
    const tick = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => { window.clearInterval(poll); window.clearInterval(tick) }
  }, [load])

  const resetMs = status ? Date.parse(status.resets_at) : NaN
  const left = Number.isFinite(resetMs) ? resetMs - now : NaN

  // Auto-refresh at 1 o'clock: when the countdown ends, re-read the
  // limit; the new window has fresh counts, so the banner clears.
  useEffect(() => {
    if (!status || !Number.isFinite(left) || left > 0 || refreshing.current) return
    refreshing.current = true
    void load().finally(() => { refreshing.current = false })
  }, [left, status, load])

  if (!status?.applies || status.unlimited || status.unavailable) return null
  const answersOut = status.answers.remaining === 0
  const walksOut = status.walks.remaining === 0
  if (!answersOut && !walksOut) return null
  if (dismissedFor === status.resets_at) return null

  const what = answersOut && walksOut
    ? 'teacher answers and step-by-step walks'
    : answersOut ? 'teacher answers' : 'step-by-step walks'
  const resetClock = new Date(resetMs).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit',
  })

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto max-w-xl rounded-2xl border border-border bg-surface-2 px-4 py-3 shadow-lg sm:inset-x-6"
    >
      <div className="flex items-start gap-3">
        <Clock className="mt-0.5 size-5 shrink-0 text-highlight" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-ui font-medium text-ink-1">
            Free limit reached for this 12 hours
          </p>
          <p className="mt-0.5 text-meta text-ink-2">
            You have used your free {what}. They refresh at {resetClock}{' '}
            India time — in{' '}
            <span className="font-medium tabular-nums text-ink-1">
              {Number.isFinite(left) ? countdownText(left) : '…'}
            </span>
            . Drills, sheets, your Notebook and Doubt Deck keep working,
            and your own model in Settings → Model has no JEE Guru limit.
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss limit banner"
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-ink-3 hover:text-ink-1"
          onClick={() => {
            setDismissedFor(status.resets_at)
            try {
              sessionStorage.setItem(
                'jeeguru-limit-banner-dismissed', status.resets_at)
            } catch { /* private mode: dismiss for this view only */ }
          }}
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
