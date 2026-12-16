/**
 * Detect a file's real type from its first bytes. Used for uploads and for data
 * read back from local storage, so neither a misleading extension/MIME type nor
 * a tampered stored record decides how bytes are handled.
 */

export type SniffedType = 'png' | 'jpeg' | 'webp' | 'pdf' | 'zip'

export const IMAGE_MIME: Record<'png' | 'jpeg' | 'webp', string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

function startsWith(b: Uint8Array, sig: number[], offset = 0) {
  return sig.every((v, i) => b[offset + i] === v)
}

export function sniffBytes(bytes: Uint8Array): SniffedType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'webp'
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'zip'
  // PDF readers accept the header anywhere in the first 1 KiB.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  if (head.includes('%PDF-')) return 'pdf'
  return null
}

export async function sniffFile(file: Blob): Promise<SniffedType | null> {
  return sniffBytes(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))
}

/** MIME type of a supported overlay image, or null if the bytes aren't PNG/JPEG/WebP. */
export async function overlayImageMime(file: Blob): Promise<string | null> {
  const t = await sniffFile(file)
  return t === 'png' || t === 'jpeg' || t === 'webp' ? IMAGE_MIME[t] : null
}
