import { Check, CircleDashed } from 'lucide-react'
import type { ConceptMemoryStatus } from '@/lib/conceptMemoryStore'

/**
 * The one memory control, shared by the sheet (under each core
 * concept) and the saved Concepts page: two solid 44px choices,
 * "Remembered" and "Not yet". Tapping the chosen one again clears
 * the mark. State reads in words and icon, never colour alone.
 */
export function ConceptMemoryToggle({
  status,
  onChange,
  label,
}: {
  status: ConceptMemoryStatus | null
  onChange: (status: ConceptMemoryStatus | null) => void
  /** Names the concept for screen readers, e.g. its chapter. */
  label: string
}) {
  const base =
    'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-ui font-medium transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight focus-visible:outline-none sm:flex-none sm:px-4'
  return (
    <div
      role="group"
      aria-label={`Memory mark for ${label}`}
      className="flex w-full gap-2 sm:w-auto"
    >
      <button
        type="button"
        aria-pressed={status === 'remembered'}
        onClick={() => onChange(status === 'remembered' ? null : 'remembered')}
        className={`${base} ${
          status === 'remembered'
            ? 'bg-highlight text-on-highlight'
            : 'border border-border-interactive text-foreground hover:bg-raised'
        }`}
      >
        <Check className="size-4 shrink-0" aria-hidden />
        Remembered
      </button>
      <button
        type="button"
        aria-pressed={status === 'not-yet'}
        onClick={() => onChange(status === 'not-yet' ? null : 'not-yet')}
        className={`${base} ${
          status === 'not-yet'
            ? 'border border-highlight bg-raised text-highlight'
            : 'border border-border-interactive text-foreground hover:bg-raised'
        }`}
      >
        <CircleDashed className="size-4 shrink-0" aria-hidden />
        Not yet
      </button>
    </div>
  )
}

/** A concept's words without maths markers, for list rows. */
export function plainConceptText(text: string): string {
  return text
    .replace(/\$\$?([^$]+)\$\$?/g, '$1')
    .replace(/\\([a-zA-Z]+)/g, '$1')
    .replace(/[*_`#{}^]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
