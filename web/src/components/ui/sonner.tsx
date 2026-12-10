"use client"

/**
 * Toasts — the liquid-glass kit's GlassToaster stands where sonner stood
 * (OS-4). Every `toast(...)` call in the app imports from here, so the
 * swap is this one file: the kit's glass stack, bottom-centre like
 * sonner's, with the page lean-in (gather) left ON — when a toast
 * arrives the page leans in to meet it, the kit's signature motion.
 *
 * The old sonner props (position, style, className, theme) are accepted
 * and deliberately unused: the stack's place is the kit's, its material
 * is neutral glass in every theme, and sonner's colour variables have
 * no meaning on glass. The `sonner` package stays in package.json (its
 * removal is a separate lockfile change); nothing imports it any more.
 */
import { GlassToaster } from "@/components/liquid-glass/glass-toast"
import { JG_BLUR } from "@/components/liquid-glass-jeerag/preset"

export { toast } from "@/components/liquid-glass/glass-toast"

type ToasterProps = {
  position?: string
  style?: React.CSSProperties
  className?: string
  theme?: string
}

const Toaster = (_props: ToasterProps) => (
  <GlassToaster side="bottom" align="center" blur={JG_BLUR} title="Notifications" />
)

export { Toaster }
