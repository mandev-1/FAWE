/**
 * What the app remembers between visits. Everything is kept on the user's own
 * device; nothing here is ever sent over the network.
 */
import type { CellInput } from '../xlsx/cellInput'

export type SavedImage = {
  id: string
  name: string
  mime: string
  bytes: ArrayBuffer
  rotationDeg: number
  kind: 'image' | 'text'
  text?: string
  fontSizePt?: number
  distressed?: boolean
  /** Upload before automatic background removal. */
  original?: { mime: string; bytes: ArrayBuffer }
}

export type SavedDocument = {
  kind: 'pdf' | 'xlsx'
  name: string
  bytes: ArrayBuffer
}

/** An overlay on a page, with position/size relative to the page (0–1). */
export type SavedOverlay = {
  imageId: string
  /** 1-based page (or worksheet) number. */
  pageIndex: number
  normCx: number
  normCy: number
  normW: number
  normH: number
  rotationDeg: number
}

export type SavedCellEdit = {
  sheetIndex: number
  row: number
  col: number
  input: CellInput
}

/** Work done on the open document; replaced whenever another document is opened. */
export type SavedDocumentState = {
  overlays: SavedOverlay[]
  cellEdits: SavedCellEdit[]
}

export type SavedSession = {
  images: SavedImage[]
  document: SavedDocument | null
  documentState: SavedDocumentState
}
