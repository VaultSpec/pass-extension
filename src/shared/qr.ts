/**
 * Reads a QR code from a screenshot of the visible tab. Works in the background (service worker: OffscreenCanvas) and
 * in extension pages. The decoder is jsQR, the same one the web app uses.
 */
import jsQR from 'jsqr'

/** Part of the image, as fractions (0–1) of its width and height. */
export interface Crop { x: number; y: number; width: number; height: number }

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',', 2)
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'image/png'
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: mime })
}

function read(bitmap: ImageBitmap, crop: Crop, maxSide: number): string | null {
  const scale = Math.min(1, maxSide / Math.max(crop.width, crop.height))
  const w = Math.max(1, Math.round(crop.width * scale)), h = Math.max(1, Math.round(crop.height * scale))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = scale < 1
  ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h)
  return jsQR(data.data, w, h, { inversionAttempts: 'attemptBoth' })?.data ?? null
}

/** The text of a QR code in the image (or in `crop` of it), or null. */
export async function decodeQr(image: Blob | string, crop?: Crop): Promise<string | null> {
  const blob = typeof image === 'string' ? dataUrlToBlob(image) : image
  const bitmap = await createImageBitmap(blob)
  try {
    const W = bitmap.width, H = bitmap.height
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    const area = crop
      ? { x: Math.round(clamp(crop.x) * W), y: Math.round(clamp(crop.y) * H),
          width: Math.round((clamp(crop.x + crop.width) - clamp(crop.x)) * W), height: Math.round((clamp(crop.y + crop.height) - clamp(crop.y)) * H) }
      : { x: 0, y: 0, width: W, height: H }
    if (area.width < 8 || area.height < 8) return null
    // Full size first (small codes on large screens), then smaller (jsQR copes better with less noise)
    for (const side of [2400, 1200, 800]) {
      const found = read(bitmap, area, side)
      if (found) return found
    }
    return null
  } finally {
    bitmap.close()
  }
}
