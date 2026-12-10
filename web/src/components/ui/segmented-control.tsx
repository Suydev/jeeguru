import type { ReactNode } from "react"
import { GlassTabs } from "../liquid-glass/glass-tabs"
import { cn } from "cn"

/**
 * The shared segmented control (Apple rebuild OS-3): the vendored
 * kit's GlassTabs, whose selection is a liquid-glass lens that
 * TRAVELS between segments on the kit's slide spring (and follows
 * the finger as a near-critical drag spring while pressed).
 * Behaviour is the UI SDK's radiogroup: one tab stop, arrow keys
 * move the selection.
 *
 * Jeeguru finishes applied here, once, for every surface that uses
 * the shared control:
 * - the lens rests in jeeguru's panel colour (the kit's default lens
 *   is plain white / neutral grey);
 * - segment targets are at least 44px tall (the kit's largest size
 *   is 40px) via the scoped rule in index.css ("Apple rebuild OS-3").
 */
function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  className,
  ...rest
}: {
  options: readonly { value: T; label: ReactNode; icon?: ReactNode; "aria-label"?: string }[]
  value: T
  onValueChange: (value: T) => void
  "aria-label": string
  className?: string
}) {
  return (
    <span data-jg-segmented className={cn("block", className)}>
      <GlassTabs<T>
        size="lg"
        highlightClassName="bg-panel"
        options={options}
        value={value}
        onValueChange={onValueChange}
        {...rest}
      />
    </span>
  )
}

export { SegmentedControl }
