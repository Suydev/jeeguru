// MathJax is only needed inside a walk (the QIS board reads
// window.MathJax for glyph outlines; answers render with KaTeX).
// It weighs ~265 KB on the wire, so it must not tax the landing,
// login or chat first view: load it lazily when a walk mounts.
// The board already handles a late MathJax ("not yet" maths is
// handwritten until it arrives), so this changes no behaviour.
let loading: Promise<void> | null = null

export function loadMathJax(): Promise<void> {
  if (loading) return loading
  loading = new Promise<void>((resolve) => {
    const w = window as unknown as { MathJax?: unknown }
    if (w.MathJax && (w.MathJax as { tex2mml?: unknown }).tex2mml) {
      resolve()
      return
    }
    w.MathJax = {
      startup: { typeset: false },
      tex: {
        inlineMath: [['$', '$'], ['\\(', '\\)']],
        displayMath: [['$$', '$$'], ['\\[', '\\]']],
      },
      chtml: { fontURL: '/qis/047a2d8ff504/assets/vendor/fonts/files' },
    }
    const script = document.createElement('script')
    script.async = true
    script.src = '/vendor/mathjax-3.2.2-tex-mml-chtml.js'
    script.onload = () => resolve()
    // A failed load must never block the walk: the board falls back
    // to readable text for maths it cannot outline.
    script.onerror = () => resolve()
    document.head.appendChild(script)
  })
  return loading
}
