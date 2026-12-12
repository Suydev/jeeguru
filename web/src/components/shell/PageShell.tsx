import type { ReactNode } from 'react'
import { X } from 'lucide-react'

/**
 * Proper page in the main area (Suyash, 2026-12-11): important
 * features are pages/tabs in the sidebar shell, not floating
 * windows. Same shape as Guru Studio: eyebrow, serif title, one
 * plain sentence, content on solid surfaces below. Liquid glass
 * is for navigation only (tab bars), never for content cards.
 */
export function PageShell({
  eyebrow,
  title,
  description,
  onClose,
  closeLabel,
  wide = false,
  children,
}: {
  eyebrow: string
  title: string
  description: string
  onClose: () => void
  closeLabel: string
  wide?: boolean
  children: ReactNode
}) {
  return (
    <section
      aria-label={title}
      className={`mx-auto w-full px-4 pt-6 pb-16 animate-in fade-in slide-in-from-bottom-2 duration-[120ms] motion-reduce:animate-none sm:px-6 ${
        wide ? 'max-w-[880px]' : 'max-w-[760px]'
      }`}
    >
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
            {eyebrow}
          </p>
          <h2 className="mt-1 font-serif text-display font-semibold tracking-[-0.02em]">
            {title}
          </h2>
          <p className="mt-1 max-w-[62ch] text-ui text-ink-2">{description}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-[999px] text-ink-2 outline-none transition-colors hover:bg-raised hover:text-foreground focus-visible:ring-2 focus-visible:ring-highlight"
        >
          <X className="size-5" aria-hidden />
        </button>
      </header>
      <div className="mt-6">{children}</div>
    </section>
  )
}
