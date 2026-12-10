import { useSyncExternalStore } from 'react'

/**
 * Premium wallpaper — the photograph behind Premium mode's glass
 * (theme value 'scenery'). Device-level, like the notebook prefs: it
 * describes how THIS device should look, never student data.
 *
 *   jeeguru:wallpaper:v1   localStorage { choice } — a bundled id or
 *                         'custom'.
 *   IndexedDB 'jeeguru-wallpaper' / store 'photos' / key 'current' —
 *                         the student's own photo, as a Blob.
 *
 * The custom photo NEVER leaves the device: it is read from the file
 * picker, downscaled on-device, stored in IndexedDB and shown through
 * a blob: URL. No fetch, no upload, no cloud copy — the Settings copy
 * says exactly that, and this module has no network code at all.
 *
 * Bundled wallpapers (vendored in web/public, never hotlinked, loaded
 * only when Premium is on screen):
 *   sakura  "Cherry blossom @ Kyoto" by ::::=UT=:::: (Panoramio), via
 *           Wikimedia Commons, CC BY-SA 3.0 — the default.
 *   fuji    "Mount Fuji from Lake Sai" by Alpsdake, via Wikimedia
 *           Commons, CC BY-SA 4.0.
 *   forest  "Tamarack trees and fog in Aitkin County, Minnesota" by
 *           Lorie Shaull, via Wikimedia Commons, CC BY 4.0.
 *   night   "Davis Mountains View of Milky Way" by Carl Young, via
 *           Wikimedia Commons, CC BY-SA 4.0.
 *
 * The backdrop itself is CSS (.scenery body::before in index.css);
 * this module only points its --wallpaper-desktop / --wallpaper-portrait
 * variables at the chosen image. With no variables set, the CSS falls
 * back to the bundled cherry blossom.
 */

export interface BundledWallpaper {
  id: string
  name: string
  desktop: string
  portrait: string
  thumb: string
}

export const BUNDLED_WALLPAPERS: BundledWallpaper[] = [
  {
    id: 'sakura',
    name: 'Cherry Blossom',
    desktop: '/sakura-desktop.webp',
    portrait: '/sakura-portrait.webp',
    thumb: '/wallpaper-sakura-thumb.webp',
  },
  {
    id: 'fuji',
    name: 'Fuji Lake',
    desktop: '/wallpaper-fuji-desktop.webp',
    portrait: '/wallpaper-fuji-portrait.webp',
    thumb: '/wallpaper-fuji-thumb.webp',
  },
  {
    id: 'forest',
    name: 'Misty Forest',
    desktop: '/wallpaper-forest-desktop.webp',
    portrait: '/wallpaper-forest-portrait.webp',
    thumb: '/wallpaper-forest-thumb.webp',
  },
  {
    id: 'night',
    name: 'Night Sky',
    desktop: '/wallpaper-night-desktop.webp',
    portrait: '/wallpaper-night-portrait.webp',
    thumb: '/wallpaper-night-thumb.webp',
  },
]

export const CUSTOM_WALLPAPER_ID = 'custom'
export const DEFAULT_WALLPAPER_ID = 'sakura'
export const WALLPAPER_CHOICE_KEY = 'jeeguru:wallpaper:v1'

/** A 10 MB phone photo becomes at most this on its longest side. */
export const MAX_WALLPAPER_DIMENSION = 1920

const DB_NAME = 'jeeguru-wallpaper'
const STORE_NAME = 'photos'
const CUSTOM_KEY = 'current'

export function bundledWallpaper(id: string): BundledWallpaper {
  return (
    BUNDLED_WALLPAPERS.find((w) => w.id === id) ??
    BUNDLED_WALLPAPERS.find((w) => w.id === DEFAULT_WALLPAPER_ID)!
  )
}

function isKnownChoice(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    (id === CUSTOM_WALLPAPER_ID || BUNDLED_WALLPAPERS.some((w) => w.id === id))
  )
}

/* ---------------- the choice + custom-photo store ---------------- */

export interface WallpaperState {
  /** A bundled id, or 'custom' when the student's own photo is chosen. */
  choice: string
  /** blob: URL of the custom photo, once loaded from IndexedDB. */
  customUrl: string | null
  /** True once a custom photo is known to exist on this device. */
  hasCustom: boolean
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function readChoice(): string {
  try {
    const raw = storage()?.getItem(WALLPAPER_CHOICE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { choice?: unknown }
      if (isKnownChoice(parsed.choice)) return parsed.choice
    }
  } catch {
    /* unreadable storage: the default below still applies */
  }
  return DEFAULT_WALLPAPER_ID
}

let state: WallpaperState = {
  choice: readChoice(),
  customUrl: null,
  hasCustom: false,
}
const listeners = new Set<() => void>()

function setState(next: WallpaperState) {
  state = next
  applyWallpaper()
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function wallpaperState(): WallpaperState {
  return state
}

export function useWallpaper(): WallpaperState {
  return useSyncExternalStore(subscribe, () => state, () => state)
}

export function setWallpaperChoice(id: string): void {
  if (!isKnownChoice(id)) return
  if (id === CUSTOM_WALLPAPER_ID && !state.hasCustom) return
  try {
    storage()?.setItem(WALLPAPER_CHOICE_KEY, JSON.stringify({ choice: id }))
  } catch {
    /* private mode / quota: the in-memory choice still holds */
  }
  setState({ ...state, choice: id })
}

/* ---------------- the custom photo (IndexedDB, device only) ------- */

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbGet(): Promise<Blob | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const req = db
        .transaction(STORE_NAME, 'readonly')
        .objectStore(STORE_NAME)
        .get(CUSTOM_KEY)
      req.onsuccess = () =>
        resolve(req.result instanceof Blob ? req.result : null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbPut(blob: Blob): Promise<boolean> {
  const db = await openDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(blob, CUSTOM_KEY)
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

async function idbDelete(): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(CUSTOM_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/* ---------------- downscale (pure math + a canvas pass) ----------- */

/** Fit (w, h) inside `max` on the longest side; never upscale. */
export function downscaleTarget(
  w: number,
  h: number,
  max: number = MAX_WALLPAPER_DIMENSION,
): { width: number; height: number } {
  const longest = Math.max(w, h)
  if (longest <= max) return { width: w, height: h }
  const scale = max / longest
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  }
}

async function fileToWallpaperBlob(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    const { width, height } = downscaleTarget(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2d context')
    ctx.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.8),
    )
    if (blob) return blob
    const jpeg = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    )
    if (jpeg) return jpeg
    throw new Error('could not encode the photo')
  } finally {
    bitmap.close()
  }
}

/**
 * Save the student's own photo as the wallpaper: downscaled here, on
 * the device, then into IndexedDB. Nothing is uploaded — ever.
 */
export async function saveCustomWallpaper(file: File): Promise<void> {
  const blob = await fileToWallpaperBlob(file)
  const stored = await idbPut(blob)
  if (!stored) throw new Error('could not save the photo on this device')
  if (state.customUrl) URL.revokeObjectURL(state.customUrl)
  setState({
    choice: CUSTOM_WALLPAPER_ID,
    customUrl: URL.createObjectURL(blob),
    hasCustom: true,
  })
  try {
    storage()?.setItem(
      WALLPAPER_CHOICE_KEY,
      JSON.stringify({ choice: CUSTOM_WALLPAPER_ID }),
    )
  } catch {
    /* in-memory choice still holds */
  }
}

/** Remove the student's photo; the choice returns to the default. */
export async function removeCustomWallpaper(): Promise<void> {
  await idbDelete()
  if (state.customUrl) URL.revokeObjectURL(state.customUrl)
  try {
    storage()?.setItem(
      WALLPAPER_CHOICE_KEY,
      JSON.stringify({ choice: DEFAULT_WALLPAPER_ID }),
    )
  } catch {
    /* in-memory choice still holds */
  }
  setState({
    choice: DEFAULT_WALLPAPER_ID,
    customUrl: null,
    hasCustom: false,
  })
}

/* ---------------- pointing the CSS at the choice ------------------ */

function applyWallpaper(): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (state.choice === CUSTOM_WALLPAPER_ID && state.customUrl) {
    root.style.setProperty('--wallpaper-desktop', `url("${state.customUrl}")`)
    root.style.setProperty('--wallpaper-portrait', `url("${state.customUrl}")`)
    return
  }
  const w = bundledWallpaper(state.choice)
  root.style.setProperty('--wallpaper-desktop', `url("${w.desktop}")`)
  root.style.setProperty('--wallpaper-portrait', `url("${w.portrait}")`)
}

let started = false

/**
 * Boot hook (main.tsx, beside initAppUpdate): paint the stored choice
 * immediately, then load the custom photo from IndexedDB if there is
 * one. If the stored choice was 'custom' but the photo is gone, fall
 * back to the default blossom.
 */
export function initWallpaper(): void {
  if (started || typeof window === 'undefined') return
  started = true
  applyWallpaper()
  void idbGet().then((blob) => {
    if (!blob) {
      if (state.choice === CUSTOM_WALLPAPER_ID) {
        setState({ ...state, choice: DEFAULT_WALLPAPER_ID })
      }
      return
    }
    if (state.customUrl) URL.revokeObjectURL(state.customUrl)
    setState({
      ...state,
      customUrl: URL.createObjectURL(blob),
      hasCustom: true,
    })
  })
}
