/**
 * Validation of data read back from local storage. Stored records are treated
 * as untrusted input (they may be corrupted, from an older version, or edited
 * by other software): anything that doesn't match exactly is dropped.
 */
import type { CellInput } from '../xlsx/cellInput'
import { IMAGE_MIME, sniffBytes } from '../fileSniff'
import type {
  SavedCellEdit,
  SavedDocument,
  SavedDocumentState,
  SavedImage,
  SavedOverlay,
} from './types'

export const LIMITS = {
  images: 5,
  imageBytes: 20 * 1024 * 1024,
  documentBytes: 150 * 1024 * 1024,
  nameLength: 255,
  textLength: 10_000,
  overlays: 500,
  cellEdits: 20_000,
  pages: 10_000,
  /** Excel's own grid limits. */
  rows: 1_048_576,
  cols: 16_384,
} as const

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max

function str(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.length <= max ? v : null
}

function bytes(v: unknown, max: number): ArrayBuffer | null {
  return v instanceof ArrayBuffer && v.byteLength > 0 && v.byteLength <= max ? v : null
}

/** MIME type derived from the bytes themselves, never from the stored field. */
function imageMime(buf: ArrayBuffer): string | null {
  const t = sniffBytes(new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024)))
  return t === 'png' || t === 'jpeg' || t === 'webp' ? IMAGE_MIME[t] : null
}

function validateImage(v: unknown): SavedImage | null {
  if (!isObj(v)) return null
  const id = str(v.id, 100)
  const name = str(v.name, LIMITS.nameLength)
  const buf = bytes(v.bytes, LIMITS.imageBytes)
  const mime = buf ? imageMime(buf) : null
  if (!id || name === null || !buf || !mime || !isFiniteNum(v.rotationDeg)) return null
  if (v.kind !== 'image' && v.kind !== 'text') return null
  const img: SavedImage = { id, name, mime, bytes: buf, rotationDeg: v.rotationDeg, kind: v.kind }
  if (v.kind === 'text') {
    const text = str(v.text, LIMITS.textLength)
    if (text === null || !isFiniteNum(v.fontSizePt) || v.fontSizePt <= 0 || v.fontSizePt > 1000) return null
    img.text = text
    img.fontSizePt = v.fontSizePt
    img.distressed = v.distressed === true
  }
  if (isObj(v.original)) {
    const ob = bytes(v.original.bytes, LIMITS.imageBytes)
    const om = ob ? imageMime(ob) : null
    if (ob && om) img.original = { mime: om, bytes: ob }
  }
  return img
}

export function validateImages(v: unknown): SavedImage[] {
  if (!Array.isArray(v)) return []
  const out: SavedImage[] = []
  const ids = new Set<string>()
  for (const item of v.slice(0, LIMITS.images)) {
    const img = validateImage(item)
    if (img && !ids.has(img.id)) {
      ids.add(img.id)
      out.push(img)
    }
  }
  return out
}

export function validateDocument(v: unknown): SavedDocument | null {
  if (!isObj(v)) return null
  const name = str(v.name, LIMITS.nameLength)
  const buf = bytes(v.bytes, LIMITS.documentBytes)
  if (!name || !buf) return null
  const t = sniffBytes(new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024)))
  if (v.kind === 'pdf' && t === 'pdf') return { kind: 'pdf', name, bytes: buf }
  if (v.kind === 'xlsx' && t === 'zip') return { kind: 'xlsx', name, bytes: buf }
  return null
}

function validateOverlay(v: unknown, imageIds: ReadonlySet<string>): SavedOverlay | null {
  if (!isObj(v)) return null
  const imageId = str(v.imageId, 100)
  if (!imageId || !imageIds.has(imageId) || !isInt(v.pageIndex, 1, LIMITS.pages)) return null
  const inRange = (n: unknown, lo: number, hi: number): n is number => isFiniteNum(n) && n >= lo && n <= hi
  if (!inRange(v.normCx, -1, 2) || !inRange(v.normCy, -1, 2)) return null
  if (!inRange(v.normW, 0.001, 3) || !inRange(v.normH, 0.001, 3)) return null
  if (!isFiniteNum(v.rotationDeg)) return null
  return {
    imageId,
    pageIndex: v.pageIndex,
    normCx: v.normCx,
    normCy: v.normCy,
    normW: v.normW,
    normH: v.normH,
    rotationDeg: v.rotationDeg,
  }
}

function validateCellInput(v: unknown): CellInput | null {
  if (!isObj(v)) return null
  if (v.kind === 'empty') return { kind: 'empty' }
  if (v.kind === 'number' && isFiniteNum(v.value)) return { kind: 'number', value: v.value }
  const text = v.kind === 'text' ? str(v.value, 32_767) : null // Excel's per-cell limit
  return text !== null ? { kind: 'text', value: text } : null
}

function validateCellEdit(v: unknown): SavedCellEdit | null {
  if (!isObj(v)) return null
  if (!isInt(v.sheetIndex, 0, LIMITS.pages) || !isInt(v.row, 1, LIMITS.rows) || !isInt(v.col, 1, LIMITS.cols)) {
    return null
  }
  const input = validateCellInput(v.input)
  return input ? { sheetIndex: v.sheetIndex, row: v.row, col: v.col, input } : null
}

export function validateDocumentState(v: unknown, imageIds: ReadonlySet<string>): SavedDocumentState {
  const state: SavedDocumentState = { overlays: [], cellEdits: [] }
  if (!isObj(v)) return state
  if (Array.isArray(v.overlays)) {
    for (const o of v.overlays.slice(0, LIMITS.overlays)) {
      const ok = validateOverlay(o, imageIds)
      if (ok) state.overlays.push(ok)
    }
  }
  if (Array.isArray(v.cellEdits)) {
    for (const e of v.cellEdits.slice(0, LIMITS.cellEdits)) {
      const ok = validateCellEdit(e)
      if (ok) state.cellEdits.push(ok)
    }
  }
  return state
}
