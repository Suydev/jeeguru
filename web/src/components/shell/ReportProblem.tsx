// ReportProblem — More menu -> Report a problem. Stores the report in
// Supabase through POST /api/reports (account from the session).
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Flag } from 'lucide-react'

import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import { JG_BLUR, JG_OPTICS_PILL } from '@/components/liquid-glass-jeeguru/preset'

const CATEGORIES = [
  { value: 'rendering', label: 'Looks broken / formula wrong' },
  { value: 'wrong-answer', label: 'Wrong answer or key' },
  { value: 'broken', label: 'Something does not work' },
  { value: 'idea', label: 'Idea' },
  { value: 'other', label: 'Other' },
] as const

export function ReportProblem({
  open,
  onClose,
  initialCategory = 'rendering',
  contextNote = '',
}: {
  open: boolean
  onClose: () => void
  initialCategory?: string
  contextNote?: string
}) {
  const [category, setCategory] = useState<string>(initialCategory)
  const [message, setMessage] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  if (!open) return null

  async function send() {
    if (message.trim().length < 3 || state === 'sending') return
    setState('sending')
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          message: contextNote ? `${message.trim()}\n[${contextNote}]` : message.trim(),
          page: window.location.pathname + window.location.search,
          context: {
            width: window.innerWidth,
            device: window.innerWidth < 768 ? 'phone' : 'desktop',
          },
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) throw new Error('failed')
      setState('sent')
      setMessage('')
    } catch {
      setState('error')
    }
  }

  // Portal to <body>: the dialog is opened from inside the phone drawer
  // (a transformed Sheet) and from sheet surfaces — rendered in place, a
  // transformed ancestor becomes the containing block for position:fixed
  // and clips the dialog to that box. At body level it always covers the
  // screen (glass-speed audit P0, 2026-12-12).
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Report a problem"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/45 p-4 backdrop-blur-md backdrop-saturate-150"
      onClick={onClose}
    >
      <div
        className="glass-surface max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-border bg-panel/90 p-5 text-foreground shadow-xl backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold">Report a problem</h2>
        <p className="mt-1 text-sm text-ink-3">
          Tell us what looks wrong. We read every report.
        </p>
        {state === 'sent' ? (
          <>
            <p className="mt-4 text-sm font-medium">Thank you — report saved.</p>
            <button
              type="button"
              onClick={onClose}
              className="mt-4 min-h-11 w-full rounded-full bg-foreground px-4 font-medium text-background"
            >
              Done
            </button>
          </>
        ) : (
          <>
            <label className="mt-4 block text-sm font-medium" htmlFor="report-category">
              What kind?
            </label>
            <select
              id="report-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-3"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <label className="mt-4 block text-sm font-medium" htmlFor="report-message">
              What happened?
            </label>
            <textarea
              id="report-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="Example: Coordination formula shows raw symbols"
              className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
            />
            {state === 'error' ? (
              <p className="mt-2 text-sm text-red-600">
                Could not save. Check connection and try again.
              </p>
            ) : null}
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 flex-1 rounded-full border border-border px-4 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={send}
                disabled={message.trim().length < 3 || state === 'sending'}
                className="min-h-11 flex-1 rounded-full bg-foreground px-4 font-medium text-background disabled:opacity-40"
              >
                {state === 'sending' ? 'Sending…' : 'Send report'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}


/**
 * The red report icon: true Liquid Glass pill (kit GlassLayer, neutral
 * tint) with a red flag — quiet at rest, unmistakable when a student
 * spots a rendering error or wrong key. 44px touch target. Placed only
 * where content can be wrong: chat answer end beside Listen, concept
 * notes, PYQ solution. Never in navigation chrome beyond the More menu.
 */
export function ReportIconButton({
  surface,
  contextNote = '',
  initialCategory = 'rendering',
}: {
  surface: string
  contextNote?: string
  initialCategory?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-label={`Report a problem with this ${surface}`}
        title="Report a problem"
        onClick={() => setOpen(true)}
        className="relative inline-flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full text-red-500 transition-transform active:scale-95"
      >
        <GlassLayer material="tinted" tint={0.72} blur={JG_BLUR} optics={JG_OPTICS_PILL} />
        <Flag aria-hidden className="relative z-10 size-[18px]" fill="currentColor" fillOpacity={0.18} />
      </button>
      <ReportProblem
        open={open}
        onClose={() => setOpen(false)}
        initialCategory={initialCategory}
        contextNote={contextNote || surface}
      />
    </>
  )
}
