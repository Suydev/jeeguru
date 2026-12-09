import { useEffect } from 'react'
import { useTheme } from 'next-themes'

/** Must match `--bg-0` of each ladder in src/index.css. */
const CANVAS: Record<string, string> = {
  dark: '#131110',
  light: '#f6f1e8',
  /* Premium: the veil's base colour — the canvas the browser chrome
     sees is the warm wash over the wallpaper. */
  scenery: '#fcf4f0',
}

/**
 * #38 — keeps `<meta name="theme-color">` on the active canvas colour so the
 * browser chrome (address bar, PWA title bar) follows the theme, as the
 * legacy theme.js did. Renders nothing.
 */
export function ThemeMeta() {
  const { resolvedTheme } = useTheme()
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    meta.setAttribute('content', CANVAS[resolvedTheme ?? 'dark'] ?? CANVAS.dark)
  }, [resolvedTheme])
  return null
}
