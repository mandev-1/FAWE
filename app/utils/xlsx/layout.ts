/**
 * Worksheet geometry: column widths, row heights and merged areas for the
 * previewed part of each sheet, plus mapping between sheet pixels and cells.
 * All sizes are CSS px at 96 dpi, the unit Excel uses for drawing anchors.
 */
import type { Row, Workbook, Worksheet } from 'exceljs'
import { EMU_PER_PX, decodeCellRef } from './ooxml'
import type { CellAnchor, CellPoint } from './edits/PlaceImage'

/** Excel's default column width (8.43 chars of Calibri 11) in px. */
const DEFAULT_COL_PX = 64
/** Excel's default row height in pt. */
const DEFAULT_ROW_PT = 15
/** Auto-fit row height relative to font size (Calibri 11 → 15 pt). */
const AUTO_ROW_HEIGHT_PER_FONT_PT = 15 / 11
/** Empty rows / columns shown past the used range so there's room to work. */
const PAD_ROWS = 8
const PAD_COLS = 2
const MIN_ROWS = 30
const MIN_COLS = 10
const MAX_ROWS = 500
const MAX_COLS = 80

export type CellRange = { top: number; left: number; bottom: number; right: number }
export type Rect = { x: number; y: number; w: number; h: number }

export type XlsxSheet = {
  name: string
  worksheet: Worksheet
  colWidths: number[]
  rowHeights: number[]
  /** Prefix sums: colX[i] is the left edge of column i + 1 (colX[0] = 0). */
  colX: number[]
  rowY: number[]
  widthPx: number
  heightPx: number
  merges: CellRange[]
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function isXlsxFile(f: File) {
  return f.name.toLowerCase().endsWith('.xlsx') || f.type === XLSX_MIME
}

function charsToPx(w: number) {
  return Math.trunc(((256 * w + Math.trunc(128 / 7)) / 256) * 7)
}

function prefixSums(sizes: number[]) {
  const out = [0]
  for (const s of sizes) out.push(out[out.length - 1]! + s)
  return out
}

function readMerges(ws: Worksheet): CellRange[] {
  const out: CellRange[] = []
  for (const range of ws.model.merges ?? []) {
    const [a, b] = range.split(':')
    const tl = a ? decodeCellRef(a) : null
    const br = b ? decodeCellRef(b) : tl
    if (tl && br) out.push({ top: tl.row, left: tl.col, bottom: br.row, right: br.col })
  }
  return out
}

/** Rows without a stored height grow to fit their largest font, as Excel does. */
function autoRowHeightPt(row: Row, defRowPt: number) {
  let maxFontPt = 0
  row.eachCell((cell) => {
    maxFontPt = Math.max(maxFontPt, (cell.font?.size as number | undefined) ?? 0)
  })
  return Math.max(defRowPt, maxFontPt * AUTO_ROW_HEIGHT_PER_FONT_PT)
}

function layoutSheet(ws: Worksheet): XlsxSheet {
  const merges = readMerges(ws)
  const dims = ws.dimensions
  let lastRow = dims?.bottom ?? 0
  let lastCol = dims?.right ?? 0
  for (const m of merges) {
    lastRow = Math.max(lastRow, m.bottom)
    lastCol = Math.max(lastCol, m.right)
  }
  const rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, lastRow + PAD_ROWS))
  const cols = Math.min(MAX_COLS, Math.max(MIN_COLS, lastCol + PAD_COLS))

  const defColPx = ws.properties.defaultColWidth
    ? charsToPx(ws.properties.defaultColWidth)
    : DEFAULT_COL_PX
  const defRowPt = ws.properties.defaultRowHeight || DEFAULT_ROW_PT
  const colWidths: number[] = []
  for (let c = 1; c <= cols; c++) {
    const col = ws.getColumn(c)
    colWidths.push(col.hidden ? 0 : col.width ? charsToPx(col.width) : defColPx)
  }
  const rowHeights: number[] = []
  for (let r = 1; r <= rows; r++) {
    const row = ws.getRow(r)
    rowHeights.push(row.hidden ? 0 : ((row.height || autoRowHeightPt(row, defRowPt)) * 96) / 72)
  }
  const colX = prefixSums(colWidths)
  const rowY = prefixSums(rowHeights)
  return {
    name: ws.name,
    worksheet: ws,
    colWidths,
    rowHeights,
    colX,
    rowY,
    widthPx: colX[colX.length - 1]!,
    heightPx: rowY[rowY.length - 1]!,
    merges,
  }
}

/** Parse the workbook and lay out every visible worksheet. */
export async function loadXlsxSheets(bytes: ArrayBuffer): Promise<XlsxSheet[]> {
  const ExcelJS = (await import('exceljs')).default
  const wb: Workbook = new ExcelJS.Workbook()
  await wb.xlsx.load(bytes)
  return wb.worksheets
    .filter((ws) => !ws.state || ws.state === 'visible')
    .map(layoutSheet)
}

/** Merged range that contains the cell, if any. */
export function mergeContaining(sheet: XlsxSheet, row: number, col: number) {
  return sheet.merges.find((m) => row >= m.top && row <= m.bottom && col >= m.left && col <= m.right)
}

/** Index i (0-based) with edges[i] <= pos < edges[i + 1], clamped to the range. */
function indexAt(edges: number[], pos: number) {
  let lo = 0
  let hi = edges.length - 2
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (edges[mid]! <= pos) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Cell (1-based) under a point in sheet px; merged cells resolve to their top-left cell. */
export function cellAt(sheet: XlsxSheet, x: number, y: number) {
  if (x < 0 || y < 0 || x >= sheet.widthPx || y >= sheet.heightPx) return null
  const row = indexAt(sheet.rowY, y) + 1
  const col = indexAt(sheet.colX, x) + 1
  const m = mergeContaining(sheet, row, col)
  return m ? { row: m.top, col: m.left } : { row, col }
}

/** Area of a cell in sheet px, covering its whole merged range. */
export function cellRect(sheet: XlsxSheet, row: number, col: number): Rect {
  const m = mergeContaining(sheet, row, col)
  const top = m?.top ?? row
  const left = m?.left ?? col
  const bottom = Math.min(sheet.rowHeights.length, m?.bottom ?? row)
  const right = Math.min(sheet.colWidths.length, m?.right ?? col)
  return {
    x: sheet.colX[left - 1]!,
    y: sheet.rowY[top - 1]!,
    w: sheet.colX[right]! - sheet.colX[left - 1]!,
    h: sheet.rowY[bottom]! - sheet.rowY[top - 1]!,
  }
}

/** Drawing anchor for an unrotated box (sheet px) rotated about its centre. */
export function anchorForBox(
  sheet: XlsxSheet,
  box: { centerX: number; centerY: number; widthPx: number; heightPx: number; rotationDeg: number }
): CellAnchor {
  const left = Math.max(0, box.centerX - box.widthPx / 2)
  const top = Math.max(0, box.centerY - box.heightPx / 2)
  return {
    from: cellPoint(sheet, left, top),
    to: cellPoint(sheet, left + box.widthPx, top + box.heightPx),
    xEmu: left * EMU_PER_PX,
    yEmu: top * EMU_PER_PX,
    widthEmu: box.widthPx * EMU_PER_PX,
    heightEmu: box.heightPx * EMU_PER_PX,
    rotationDeg: box.rotationDeg,
  }
}

/** Sheet px → 0-based cell + offset inside it (EMU). */
function cellPoint(sheet: XlsxSheet, x: number, y: number): CellPoint {
  const col = indexAt(sheet.colX, x)
  const row = indexAt(sheet.rowY, y)
  return {
    col,
    colOffEmu: (x - sheet.colX[col]!) * EMU_PER_PX,
    row,
    rowOffEmu: (y - sheet.rowY[row]!) * EMU_PER_PX,
  }
}
