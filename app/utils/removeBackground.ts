/**
 * Client-side background removal for signatures / stamps on a flat background
 * (scans, screenshots, photos of paper). The background colour is estimated from
 * the image border and keyed out with a soft edge; edge pixels are un-blended so
 * antialiasing doesn't keep a halo of the old background.
 */

/** Width of the border band sampled for the background colour (fraction of min side). */
const BORDER_FRACTION = 0.03
/** Border pixels that already have alpha below this count as transparent. */
const TRANSPARENT_ALPHA = 250
/** Border noise above this RGB distance means the background isn't flat enough to key. */
const MAX_BORDER_NOISE = 70
/** Minimum width of the soft ramp from fully transparent to fully opaque (RGB distance). */
const MIN_SOFT_RANGE = 30
/** Largest possible RGB distance, used as histogram size. */
const MAX_DIST = 442

export type RemoveBackgroundResult =
  | { status: 'removed'; file: File }
  | { status: 'skipped'; reason: 'already-transparent' | 'busy-background' }

async function loadBitmap(file: File) {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('bad image'))
      img.src = url
    })
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function median(values: number[]) {
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] ?? 0
}

export async function removeBackground(file: File): Promise<RemoveBackgroundResult> {
  const img = await loadBitmap(file)
  const w = img.naturalWidth
  const h = img.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D is not available')
  ctx.drawImage(img, 0, 0)
  const data = ctx.getImageData(0, 0, w, h)
  const px = data.data

  // Sample a band along all four edges.
  const band = Math.max(1, Math.round(Math.min(w, h) * BORDER_FRACTION))
  const border: number[] = []
  for (let y = 0; y < h; y++) {
    const edgeRow = y < band || y >= h - band
    for (let x = 0; x < w; x++) {
      if (edgeRow || x < band || x >= w - band) border.push((y * w + x) * 4)
    }
  }

  const transparent = border.filter((i) => px[i + 3]! < TRANSPARENT_ALPHA).length
  if (transparent > border.length * 0.5) {
    return { status: 'skipped', reason: 'already-transparent' }
  }

  const bgR = median(border.map((i) => px[i]!))
  const bgG = median(border.map((i) => px[i + 1]!))
  const bgB = median(border.map((i) => px[i + 2]!))

  const dist = (i: number) =>
    Math.hypot(px[i]! - bgR, px[i + 1]! - bgG, px[i + 2]! - bgB)

  // Noise floor: most border pixels should sit within this distance of the background.
  const borderDists = border.map(dist).sort((a, b) => a - b)
  const noise = borderDists[Math.floor(borderDists.length * 0.9)] ?? 0
  if (noise > MAX_BORDER_NOISE) {
    return { status: 'skipped', reason: 'busy-background' }
  }
  const lo = Math.max(8, noise)

  // Opaque point: typical ink distance from the background, so only true edge
  // pixels end up semi-transparent (a fixed ramp leaves light, opaque halos).
  const dists = new Float32Array(w * h)
  const hist = new Uint32Array(MAX_DIST + 1)
  let fgCount = 0
  for (let p = 0; p < dists.length; p++) {
    const d = dist(p * 4)
    dists[p] = d
    if (d > lo + MIN_SOFT_RANGE) {
      hist[Math.min(MAX_DIST, Math.round(d))]!++
      fgCount++
    }
  }
  let hi = lo + MIN_SOFT_RANGE
  for (let d = 0, seen = 0; d <= MAX_DIST && fgCount > 0; d++) {
    seen += hist[d]!
    if (seen >= fgCount * 0.5) {
      hi = Math.max(hi, d)
      break
    }
  }

  for (let i = 0; i < px.length; i += 4) {
    const d = dists[i / 4]!
    if (d <= lo) {
      px[i + 3] = 0
      continue
    }
    if (d >= hi) continue
    const a = (d - lo) / (hi - lo)
    // Un-blend from the background so soft edges keep the ink colour.
    px[i] = Math.min(255, Math.max(0, bgR + (px[i]! - bgR) / a))
    px[i + 1] = Math.min(255, Math.max(0, bgG + (px[i + 1]! - bgG) / a))
    px[i + 2] = Math.min(255, Math.max(0, bgB + (px[i + 2]! - bgB) / a))
    px[i + 3] = Math.round(px[i + 3]! * a)
  }
  ctx.putImageData(data, 0, 0)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not encode PNG')
  const name = file.name.replace(/\.[^.]+$/, '') + '.png'
  return { status: 'removed', file: new File([blob], name, { type: 'image/png' }) }
}
