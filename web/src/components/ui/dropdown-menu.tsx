import * as React from "react"
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from "../liquid-glass/glass-dropdown-menu"
import { cn } from "cn"

/**
 * Dropdown menu (Apple rebuild OS-1): the vendored kit's
 * GlassDropdownMenu under jeeguru's long-standing component names, so
 * every call site keeps its shape. The menu is real liquid glass: it
 * swells out of its control on a neck that thins and snaps (the kit's
 * stretch opening), its rows arrive one after another, and the
 * control's label returns letter by letter on close.
 *
 * API translation, Base UI shape → kit/UI SDK shape:
 * - Trigger's `render` element becomes the kit's own glass button
 *   carrying the element's content and meaningful props (see the
 *   Trigger below for the measured reasons: asChild gets no glass
 *   at all, and a foreign anchor host never finishes closing).
 * - Item's `onClick` becomes the SDK item's `onSelect` (pointer and
 *   keyboard selection both run it, then the menu closes).
 * - Item's `variant="destructive"` becomes the kit's `destructive`.
 * Jeeguru finishes: rows are at least 44px tall (the kit's are 40px)
 * via the scoped rule in index.css ("Apple rebuild OS-1"); content
 * defaults to jeeguru's align=end / 6px offset.
 */

function DropdownMenu({
  ...props
}: React.ComponentProps<typeof GlassDropdownMenu>) {
  return <GlassDropdownMenu {...props} />
}

function DropdownMenuTrigger({
  render,
  children,
  className,
  ...props
}: {
  render?: React.ReactElement<{ className?: string }>
  children?: React.ReactNode
  className?: string
} & Omit<
    React.ComponentProps<typeof GlassDropdownMenuTrigger>,
    "children" | "className"
  >) {
  if (render) {
    // The trigger is the kit's own glass button — never an asChild
    // clone of jeeguru's Button. Measured in the rig: the kit's glass
    // menu only exists when the opening control is the kit's anchor
    // (its own canvas host). asChild serves the plain SDK panel (no
    // glass, wrong text colour), and an anchor canvas injected into
    // a foreign button paints the glass but the menu then never
    // finishes closing. So the render element contributes its
    // content and its meaningful props (label, title, test id,
    // sizing/colour classes) to the kit's button; Button-only props
    // (variant, size) are dropped — the kit button is the look now:
    // a real Liquid Glass pill the menu swells out of.
    const rp = render.props as {
      className?: string
      children?: React.ReactNode
      "aria-label"?: string
      title?: string
      "data-testid"?: string
      disabled?: boolean
      id?: string
    }
    return (
      <GlassDropdownMenuTrigger
        className={cn(rp.className, className)}
        aria-label={rp["aria-label"]}
        title={rp.title}
        data-testid={rp["data-testid"]}
        disabled={rp.disabled}
        id={rp.id}
        {...props}
      >
        {children ?? rp.children}
      </GlassDropdownMenuTrigger>
    )
  }
  return (
    <GlassDropdownMenuTrigger className={className} {...props}>
      {children}
    </GlassDropdownMenuTrigger>
  )
}

function DropdownMenuContent({
  className,
  sideOffset = 6,
  align = "end",
  side = "bottom",
  ...props
}: React.ComponentProps<typeof GlassDropdownMenuContent>) {
  return (
    <GlassDropdownMenuContent
      data-slot="dropdown-menu-content"
      data-jg-menu-content=""
      className={className}
      sideOffset={sideOffset}
      align={align}
      side={side}
      {...props}
    />
  )
}

function DropdownMenuItem({
  className,
  variant = "default",
  onClick,
  ...props
}: {
  className?: string
  variant?: "default" | "destructive"
  onClick?: () => void
  "aria-current"?: React.AriaAttributes["aria-current"]
} & Omit<
    React.ComponentProps<typeof GlassDropdownMenuItem>,
    "className" | "onSelect" | "aria-current"
  >) {
  return (
    <GlassDropdownMenuItem
      data-slot="dropdown-menu-item"
      data-jg-menu-item=""
      destructive={variant === "destructive" || undefined}
      onSelect={onClick}
      className={cn("text-ui", className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof GlassDropdownMenuSeparator>) {
  return (
    <GlassDropdownMenuSeparator
      data-slot="dropdown-menu-separator"
      className={className}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
}
