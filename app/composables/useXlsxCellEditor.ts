/**
 * In-place cell editing for worksheets: which cell is being edited, the
 * pending changes, and turning them into package edits on export.
 */
import { editableText, isFormulaCell, setPreviewValue } from '~/utils/xlsx/cells'
import { parseCellInput, type CellInput } from '~/utils/xlsx/cellInput'
import { cellRect, mergeContaining, type Rect, type XlsxSheet } from '~/utils/xlsx/layout'
import { RecalculateOnOpen } from '~/utils/xlsx/edits/RecalculateOnOpen'
import { SetCellValue } from '~/utils/xlsx/edits/SetCellValue'
import type { XlsxEdit } from '~/utils/xlsx/edits/XlsxEdit'

export type CellMove = 'up' | 'down' | 'left' | 'right'

export type EditingCell = {
  sheetIndex: number
  row: number
  col: number
  /** Cell area in sheet px. */
  rect: Rect
  fontPt: number
  /** Cell wraps text, so the editor should too. */
  wrapText: boolean
  original: string
  draft: string
}

export type PendingCellEdit = { sheetIndex: number; row: number; col: number; input: CellInput }

export type XlsxCellEditorDeps = {
  sheet: (sheetIndex: number) => XlsxSheet | undefined
  /** Called after a committed change so the sheet preview can be redrawn. */
  onCellChanged: (sheetIndex: number) => void
  onError: (message: string) => void
}

export function useXlsxCellEditor(deps: XlsxCellEditorDeps) {
  const editing = ref<EditingCell | null>(null)
  const pending = ref<Record<string, PendingCellEdit>>({})
  const editCount = computed(() => Object.keys(pending.value).length)

  function begin(sheetIndex: number, row: number, col: number) {
    const sheet = deps.sheet(sheetIndex)
    if (!sheet) return
    const m = mergeContaining(sheet, row, col)
    const r = m?.top ?? row
    const c = m?.left ?? col
    const cell = sheet.worksheet.getRow(r).getCell(c)
    if (isFormulaCell(cell)) {
      deps.onError('This cell contains a formula, so it can’t be edited here.')
      editing.value = null
      return
    }
    const text = editableText(cell)
    editing.value = {
      sheetIndex,
      row: r,
      col: c,
      rect: cellRect(sheet, r, c),
      fontPt: (cell.font?.size as number | undefined) ?? 11,
      wrapText: !!cell.alignment?.wrapText,
      original: text,
      draft: text,
    }
  }

  /** Save the draft (if changed) and optionally move to a neighbouring cell. */
  function commit(move?: CellMove) {
    const cur = editing.value
    if (!cur) return
    editing.value = null
    if (cur.draft !== cur.original) {
      const sheet = deps.sheet(cur.sheetIndex)
      const input = parseCellInput(cur.draft)
      pending.value[`${cur.sheetIndex}:${cur.row}:${cur.col}`] = {
        sheetIndex: cur.sheetIndex,
        row: cur.row,
        col: cur.col,
        input,
      }
      if (sheet) setPreviewValue(sheet.worksheet, cur.row, cur.col, input)
      deps.onCellChanged(cur.sheetIndex)
    }
    if (move) moveFrom(cur, move)
  }

  function cancel() {
    editing.value = null
  }

  function moveFrom(cur: EditingCell, move: CellMove) {
    const sheet = deps.sheet(cur.sheetIndex)
    if (!sheet) return
    const m = mergeContaining(sheet, cur.row, cur.col)
    const bottom = m?.bottom ?? cur.row
    const right = m?.right ?? cur.col
    const target = {
      up: { row: cur.row - 1, col: cur.col },
      down: { row: bottom + 1, col: cur.col },
      left: { row: cur.row, col: cur.col - 1 },
      right: { row: cur.row, col: right + 1 },
    }[move]
    const inBounds =
      target.row >= 1 &&
      target.col >= 1 &&
      target.row <= sheet.rowHeights.length &&
      target.col <= sheet.colWidths.length
    if (inBounds) begin(cur.sheetIndex, target.row, target.col)
  }

  function reset() {
    editing.value = null
    pending.value = {}
  }

  /** Pending changes as plain data (no Vue proxies), e.g. to store them between visits. */
  function snapshot(): PendingCellEdit[] {
    return Object.values(pending.value).map((e) => ({
      sheetIndex: e.sheetIndex,
      row: e.row,
      col: e.col,
      input: { ...e.input },
    }))
  }

  /** Re-apply earlier changes (to the preview too) after the workbook is loaded. */
  function restore(edits: readonly PendingCellEdit[]) {
    for (const e of edits) {
      const sheet = deps.sheet(e.sheetIndex)
      if (!sheet) continue
      pending.value[`${e.sheetIndex}:${e.row}:${e.col}`] = { ...e }
      setPreviewValue(sheet.worksheet, e.row, e.col, e.input)
    }
  }

  /** Package edits for every pending change. */
  function toXlsxEdits(): XlsxEdit[] {
    const edits: XlsxEdit[] = []
    for (const e of Object.values(pending.value)) {
      const sheet = deps.sheet(e.sheetIndex)
      if (sheet) edits.push(new SetCellValue(sheet.name, e.row, e.col, e.input))
    }
    if (edits.length > 0) edits.push(new RecalculateOnOpen())
    return edits
  }

  return { editing, editCount, begin, commit, cancel, reset, snapshot, restore, toXlsxEdits }
}
