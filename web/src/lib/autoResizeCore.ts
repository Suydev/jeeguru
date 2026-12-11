// web/src/lib/autoResizeCore.ts
// Pure menu-fit maths for lib/autoResize (no React, unit-tested).

export interface MenuFit {
  side: 'bottom' | 'top'
  /** px the menu box may occupy, trigger edge to viewport margin. */
  maxHeight: number
}

/** Pure fit maths — unit-tested in web/tests/auto_resize_test.ts. */
export function fitMenuSpace(args: {
  triggerTop: number
  triggerBottom: number
  viewportHeight: number
  /** Gap between trigger and menu (sideOffset). */
  offset?: number
  /** Breathing room kept from the viewport edge (spacing scale). */
  margin?: number
  /** Hard cap however tall the screen is. */
  max?: number
  /** Below this much room below, flip above if above is roomier. */
  flipBelow?: number
}): MenuFit {
  const offset = args.offset ?? 8
  const margin = args.margin ?? 12
  const max = args.max ?? 576
  const flipBelow = args.flipBelow ?? 320
  const below = args.viewportHeight - args.triggerBottom - offset - margin
  const above = args.triggerTop - offset - margin
  const side: MenuFit['side'] =
    below < flipBelow && above > below ? 'top' : 'bottom'
  const room = side === 'bottom' ? below : above
  // Never collapse under ~3 rows + a heading; if the screen is truly
  // tiny the list still scrolls inside this floor.
  const maxHeight = Math.max(160, Math.min(max, Math.floor(room)))
  return { side, maxHeight }
}

