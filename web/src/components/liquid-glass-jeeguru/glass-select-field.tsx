'use client'

/**
 * Jeeguru adapter for the kit's GlassSelect (liquid-glass/glass-select.tsx).
 *
 * The kit component is a fixed `w-64` column with a visible label on top —
 * right for a settings form, wrong for a compact toolbar pill that sits
 * beside a search field (the Doubt Deck's sort control). The kit files are
 * vendored verbatim and never edited, so this adapter rebuilds the same
 * control from the kit's own pieces, in the same pattern glass-select.tsx
 * itself uses:
 *
 *   - @ui-sdk/react Select primitives own the behaviour (keyboard,
 *     typeahead, focus, positioning, ARIA),
 *   - useGlassPopup / GlassPopupAnchor / GlassPopupSurface from the kit's
 *     glass-popup.tsx own the liquid-glass material (the list swells out
 *     of the trigger as one body of glass).
 *
 * Differences from the kit component, and only these:
 *   - no visible label and no fixed width: the trigger is a compact pill
 *     that sizes to its row (min-height 44px, the app's touch target);
 *   - the accessible name comes from `ariaLabel` on the trigger instead
 *     of a SelectLabel;
 *   - the trigger wears jeeguru's own tokens (border / panel / foreground)
 *     instead of the kit's neutral black/white classes, so the closed
 *     pill reads correctly in the light, dark and premium themes; the
 *     open list keeps the kit's own tone-aware classes, because its text
 *     colour follows the glass tone the engine measures, not the theme.
 */
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import type { CSSProperties, ReactNode } from 'react'

import type { GlassTempo } from '../liquid-glass/engine'
import {
  GlassPopupAnchor,
  GlassPopupSurface,
  useGlassPopup,
} from '../liquid-glass/glass-popup'

export type GlassSelectFieldOption = {
  value: string
  label: ReactNode
  disabled?: boolean
}

export type GlassSelectFieldProps = {
  options: GlassSelectFieldOption[]
  value: string
  onValueChange: (value: string) => void
  /** The trigger's accessible name (the kit uses a visible label instead). */
  ariaLabel: string
  /** Carried on the trigger, where the native <select> used to carry it. */
  testId?: string
  placeholder?: string
  disabled?: boolean
  tempo?: GlassTempo
  className?: string
}

export function GlassSelectField({
  options,
  value,
  onValueChange,
  ariaLabel,
  testId,
  placeholder,
  disabled,
  tempo,
  className = '',
}: GlassSelectFieldProps) {
  const popup = useGlassPopup({ matchWidth: true, tempo })

  return (
    <Select
      value={value}
      onValueChange={(next: unknown) =>
        onValueChange((next as string | null) ?? '')
      }
      placeholder={placeholder}
      disabled={disabled}
    >
      <SelectTrigger
        data-glass-host=""
        aria-label={ariaLabel}
        data-testid={testId}
        className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-full border border-border bg-panel pr-3 pl-4 text-ui font-medium whitespace-nowrap text-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-highlight disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
      >
        <GlassPopupAnchor popup={popup} />
        <SelectValue />
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-4 shrink-0 opacity-60"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </SelectTrigger>
      <SelectContent
        data-glass-popup=""
        data-glass-skip=""
        sideOffset={12}
        className="rounded-3xl p-1.5 text-ui text-neutral-900 outline-none data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900"
      >
        <GlassPopupSurface popup={popup} />
        <SelectList className="max-h-72 overflow-y-auto rounded-[18px] outline-none">
          {options.map((o, i) => (
            <SelectItem
              key={o.value}
              value={o.value}
              disabled={o.disabled}
              style={{ '--glass-i': i } as CSSProperties}
              className="relative flex min-h-11 cursor-pointer items-center rounded-2xl px-3.5 font-medium outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-black/8 data-[selected]:font-semibold dark:data-[highlighted]:bg-white/12"
            >
              {o.label}
            </SelectItem>
          ))}
        </SelectList>
      </SelectContent>
    </Select>
  )
}

export default GlassSelectField
