import { useEffect, useRef } from "react"
import { Switch as KitSwitch } from "../liquid-glass/controls/Switch"
import { cn } from "cn"

/**
 * Apple's switch, from the vendored Liquid Glass kit
 * (bilalgursen/liquid-glass, `controls/Switch`) — adopted on Suyash's
 * wholesale order (2026-12-10) with the recorded restoration:
 * Apple's green #34C759 on, the kit's largest size as the floor.
 * The knob is real refracting glass on the kit's own runtime: it
 * stretches into a clear lens while dragged, springs back with a
 * small bounce (knobBounce), flicks toggle, and under reduced motion
 * every spring freezes at its target.
 *
 * This adapter keeps the call-site API the app already uses
 * (checked / onCheckedChange / id / aria-label) and guarantees the
 * 44px tap height the old CSS switch had: the kit track is 36px
 * tall, so the wrapper centres it in a 44px-tall hit area and
 * forwards clicks that land on the wrapper's own padding.
 * The kit control carries its own generated id; the caller's `id`
 * (which Settings' <Label htmlFor> points at) and `aria-label` are
 * adopted onto the control element after mount.
 */
function Switch({
  id,
  checked,
  onCheckedChange,
  disabled,
  className,
  "aria-label": ariaLabel,
}: {
  id?: string
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
  className?: string
  "aria-label"?: string
  /** Accepted for call-site compatibility; the kit's largest size is the floor. */
  size?: "sm" | "default"
}) {
  const wrapRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const el = wrapRef.current?.querySelector<HTMLElement>('[role="switch"]')
    if (!el) return
    if (id) el.id = id
    if (ariaLabel) el.setAttribute("aria-label", ariaLabel)
  }, [id, ariaLabel])

  return (
    <span
      ref={wrapRef}
      data-slot="switch"
      className={cn("relative inline-flex min-h-11 items-center", className)}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const el = wrapRef.current?.querySelector<HTMLElement>('[role="switch"]')
        el?.click()
      }}
    >
      <KitSwitch
        label=""
        color="#34C759"
        size="lg"
        checked={!!checked}
        onChange={(next) => onCheckedChange?.(next)}
        disabled={disabled}
      />
      {/* OFF-state finish (Suyash, 2026-12-10): the kit's dark OFF
          track sits too close to jeeguru's dark panels, so the wide
          white knob read as a lone white pill — not a switch. His
          design: a WHITE capsule for the OFF track, the knob white
          on it but clearly separated (a whisper-grey gradient, a
          hairline and a soft shadow do the separating). The overlays
          paint exactly over the kit's track/knob geometry, fade in
          as the kit knob settles home, and step aside while the
          switch is pressed or dragged so the kit's own lens shows.
          ON is untouched: the kit's green, no overlays. */}
      {!checked && (
        <>
          <span
            aria-hidden
            className={cn("jg-switch-off-capsule", disabled && "opacity-40")}
          />
          <span
            aria-hidden
            className={cn("jg-switch-off-knob", disabled && "opacity-40")}
          />
        </>
      )}
    </span>
  )
}

export { Switch }
