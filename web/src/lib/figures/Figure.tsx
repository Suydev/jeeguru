/**
 * Figure — the one component every surface uses: a figure spec in,
 * a validated figure out, or nothing at all (with the reason logged
 * to the console) when validation fails. Chemistry kinds load the
 * RDKit engine lazily on first need; every other kind renders
 * synchronously from the spec kit.
 */
import { useEffect, useState } from 'react'
import { parseFigureSpec, type FigureSpec } from './spec.ts'
import { isChemKind, renderFigure, renderFigureSync, type FigureRender } from './render.ts'
import { drawingToSvg } from './svg.ts'

export function Figure({
  spec,
  className,
  caption,
}: {
  spec: FigureSpec | unknown
  className?: string
  caption?: string
}) {
  const kind = (spec as FigureSpec)?.kind
  const chem = typeof kind === 'string' && isChemKind(kind)
  const [asyncRender, setAsyncRender] = useState<FigureRender | null>(null)
  const [settled, setSettled] = useState(!chem)

  useEffect(() => {
    if (!chem) return
    let live = true
    setSettled(false)
    renderFigure(spec).then((r) => {
      if (!live) return
      setAsyncRender(r)
      setSettled(true)
    })
    return () => {
      live = false
    }
  }, [spec, chem])

  let inner: string | null = null
  let facts: Record<string, number | string> | undefined
  if (chem) {
    if (!settled || !asyncRender) return null
    if (asyncRender.type === 'svg') {
      inner = asyncRender.svg
      facts = asyncRender.facts
    } else {
      inner = drawingToSvg(asyncRender.drawing)
      facts = asyncRender.drawing.facts
    }
  } else {
    // Same strict parse the chemistry route runs: a model-written
    // spec reaches the SVG builder only after validation, never raw
    // (security audit 2026-12-10, part C).
    const parsed = parseFigureSpec(spec)
    if (!parsed.ok) return null
    const drawing = renderFigureSync(parsed.spec)
    if (!drawing) return null
    inner = drawingToSvg(drawing)
    facts = drawing.facts
  }
  const label = caption ?? (spec as FigureSpec)?.caption
  return (
    <figure className={className} data-figure-kind={kind} data-figure-facts={facts ? JSON.stringify(facts) : undefined}>
      <style>{'.jeeguru-figure-svg svg{width:100%;height:auto;display:block}'}</style>
      <div className="jeeguru-figure-svg" dangerouslySetInnerHTML={{ __html: inner }} />
      {label ? <figcaption>{label}</figcaption> : null}
    </figure>
  )
}
