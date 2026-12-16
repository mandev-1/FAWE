/** Reading and updating cell content in the in-memory (preview) workbook. */
import type { Cell, Worksheet } from 'exceljs'
import type { CellInput } from './cellInput'

function resultValue(cell: Cell): unknown {
  const v: unknown = cell.value
  return v && typeof v === 'object' && 'result' in v ? (v as { result: unknown }).result : v
}

function decimalsOf(fmt: string) {
  return /0\.(0+)/.exec(fmt)?.[1]?.length ?? 0
}

export function isFormulaCell(cell: Cell) {
  const v: unknown = cell.value
  return !!v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v)
}

export function isNumericCell(cell: Cell) {
  const v = resultValue(cell)
  return typeof v === 'number' || v instanceof Date
}

/** Approximation of the text Excel shows, for common number formats. */
export function displayText(cell: Cell): string {
  const v = resultValue(cell)
  if (v instanceof Date) return v.toLocaleDateString()
  if (typeof v === 'number') {
    const fmt = cell.numFmt || ''
    if (fmt.includes('%')) return `${(v * 100).toFixed(decimalsOf(fmt))}%`
    if (/[dmy]{1,4}/i.test(fmt) && !/0/.test(fmt)) {
      // Excel serial date (1900 system).
      return new Date(Math.round((v - 25569) * 86400000)).toLocaleDateString()
    }
    if (/0/.test(fmt)) {
      const d = decimalsOf(fmt)
      return fmt.includes(',')
        ? v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })
        : v.toFixed(d)
    }
    return String(Number(v.toPrecision(11)))
  }
  if (v && typeof v === 'object' && 'error' in v) return String((v as { error: string }).error)
  return cell.text ?? ''
}

/** Text to prefill the cell editor with (raw value, not the formatted one). */
export function editableText(cell: Cell): string {
  const v = resultValue(cell)
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return String(v)
  return cell.text ?? ''
}

/** Mirror an edit into the preview workbook so the canvas shows it. */
export function setPreviewValue(ws: Worksheet, row: number, col: number, input: CellInput) {
  ws.getRow(row).getCell(col).value = input.kind === 'empty' ? null : input.value
}
