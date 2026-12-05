// Generates the PWA PNG icons from the SVG sources in public/icons/.
// Runs as `prebuild` (and `predev`) so the PNGs are never committed —
// the repo carries only the SVG sources and this script.
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

const root = path.dirname(fileURLToPath(import.meta.url))
const iconsDir = path.join(root, '..', 'public', 'icons')

const square = await readFile(path.join(iconsDir, 'icon.svg'))
const atom = await readFile(path.join(iconsDir, 'atom.svg'))

await mkdir(iconsDir, { recursive: true })

async function png(svg, size, out) {
  await sharp(svg, { density: 384 })
    .resize(size, size)
    .png()
    .toFile(path.join(iconsDir, out))
  console.log(`icons: ${out} (${size}x${size})`)
}

await png(square, 192, 'icon-192.png')
await png(square, 512, 'icon-512.png')
await png(square, 180, 'apple-touch-icon.png')

// Maskable: full-bleed accent background, atom inside the safe zone (~80%).
const inner = await sharp(atom, { density: 384 }).resize(410, 410).png().toBuffer()
await sharp({
  create: { width: 512, height: 512, channels: 4, background: '#F5C84B' },
})
  .composite([{ input: inner, gravity: 'center' }])
  .png()
  .toFile(path.join(iconsDir, 'icon-maskable-512.png'))
console.log('icons: icon-maskable-512.png (512x512)')
