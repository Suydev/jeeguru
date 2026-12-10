/**
 * Jeeguru's calibrated optics for the vendored Liquid Glass kit
 * (`../liquid-glass/`, bilalgursen/liquid-glass, MIT — vendored verbatim;
 * kit files are never edited, customisation lives here and in props).
 *
 * The values are the shipped-iOS-27 calibration from
 * `~/workspace/jeeguru-apple-full/APPLE-CONVERSION-MAP.md` (Calibration §):
 * the target is the Apple that shipped, not the WWDC25 keynote version.
 *
 * - Diffusion: frost blur ~10px behind the bend (the bend lives in the
 *   engine's displacement, the frost is what makes it read as Apple's
 *   material rather than a clear lens).
 * - Tint: NEUTRAL. No `tintColor` is set anywhere in this preset — the
 *   engine's own default is a luminosity tint (white on a light page,
 *   black on a dark one), which is exactly Apple's rule: the colour in
 *   the glass comes from the content behind it, never from the app's
 *   surface colour (the old v3 fault Suyash called "colours weird").
 * - Dark edge: iOS 27's signature shape-following dark rim, switched ON
 *   for light and dark glass alike via the outline (the kit draws no
 *   edge on light glass by default). Paired — never replaced — with a
 *   brighter specular (`rim` up from 1), per calibration §2 + §3.
 * - Saturation ~1.3 (calibration §4), down from the pre-calibration 1.5.
 *   Applies to every GlassLayer surface via `optics`; the kit's popup
 *   surfaces (menus/select/popover) carry their own baked recipe inside
 *   the kit and are not preset-able without editing kit files.
 * - Shadows: pills keep the kit's light shadow; the menu/thick recipe
 *   deepens it (calibration §6 starting point ≈ 0 8px 28px / 0.22).
 *
 * Every number here is a starting target proven on the stripe/busy-photo
 * rigs (Phase 0), not an Apple-published constant — Apple publishes none.
 */
import type { GlassOptics } from '../liquid-glass/glass-layer'

/** The dark, shape-following edge (calibration §2), on in both themes. */
const DARK_EDGE: GlassOptics = {
  outlineColor: '#000000',
  outlineAlpha: 0.22,
  outlineWidth: 1,
}

/** Brighter specular than the kit default (calibration §3). */
const SPECULAR: GlassOptics = { rim: 1.35 }

/** Small floating surfaces: citation capsules, status pill, jump pill. */
export const JG_OPTICS_PILL: GlassOptics = {
  ...DARK_EDGE,
  ...SPECULAR,
  saturation: 1.3,
}

/** Floating bars: viewer toolbar, drill strip, composer-class bars. */
export const JG_OPTICS_BAR: GlassOptics = {
  ...DARK_EDGE,
  ...SPECULAR,
  saturation: 1.3,
  shadow: 1.25,
  shadowSoftness: 1.15,
}

/**
 * The thick recipe (calibration §6 + OS-1): menus and large floating
 * panels — deeper soft shadow than the pills, same neutral material.
 * For GlassLayer-hosted surfaces; the kit's own menu components carry
 * the kit recipe internally.
 */
export const JG_OPTICS_MENU: GlassOptics = {
  ...DARK_EDGE,
  ...SPECULAR,
  saturation: 1.3,
  shadow: 1.8,
  shadowSoftness: 1.3,
  shadowOffset: 1.2,
}

/**
 * Clear variant (OS-8): extra-transparent glass over media. Clear is
 * only ever used with JG_CLEAR_DIM beneath the controls and bold
 * glyphs on top — all three of Apple's conditions, or the surface
 * falls back to Regular.
 */
export const JG_OPTICS_CLEAR: GlassOptics = {
  ...DARK_EDGE,
  rim: 1.2,
  saturation: 1.3,
  clearBlur: 0.6,
  clearBlurEdge: 2.6,
}

/**
 * Apple's documented dimming layer behind Clear glass over bright
 * content: 35% dark (calibration §8). Rendered by the surface itself
 * (the kit's Clear is an optics setting; the dimming layer is ours).
 */
export const JG_CLEAR_DIM = 'rgb(0 0 0 / 0.35)'

/** Frost (backdrop blur, px) for Regular glass — calibration §1 (~10px). */
export const JG_BLUR = 10

/** Frost for Clear glass: near-sharp; the bend does the work. */
export const JG_BLUR_CLEAR = 2

/** Tint cover for Regular glass pills/bars (luminosity only, see header). */
export const JG_TINT = 0.5

/** Tint cover for Clear glass (lower = clearer; pairs with JG_CLEAR_DIM). */
export const JG_TINT_CLEAR = 0.22
