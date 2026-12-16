import type { CellInput } from '../cellInput'
import {
  childElements,
  createSibling,
  decodeCellRef,
  encodeCellRef,
  insertInSchemaOrder,
} from '../ooxml'
import type { XlsxPackage } from '../XlsxPackage'
import type { XlsxEdit } from './XlsxEdit'

/** Elements allowed after <sheetData> in a worksheet, used to place a missing one. */
const AFTER_SHEET_DATA = [
  'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter', 'sortState',
  'dataConsolidate', 'customSheetViews', 'mergeCells', 'phoneticPr', 'conditionalFormatting',
  'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter',
  'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags',
  'drawing', 'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls',
  'webPublishItems', 'tableParts', 'extLst',
]

/**
 * Writes a constant value into one cell, keeping its style. Strings are stored
 * inline so the shared-string table doesn't need rewriting.
 */
export class SetCellValue implements XlsxEdit {
  constructor(
    private readonly sheetName: string,
    private readonly row: number,
    private readonly col: number,
    private readonly input: CellInput
  ) {}

  async apply(pkg: XlsxPackage) {
    const doc = await pkg.xml(await pkg.sheetPath(this.sheetName))
    const root = doc.documentElement
    let sheetData = childElements(root, 'sheetData')[0]
    if (!sheetData) {
      sheetData = createSibling(root, 'sheetData')
      insertInSchemaOrder(root, sheetData, AFTER_SHEET_DATA)
    }
    const cell = this.findOrCreateCell(this.findOrCreateRow(sheetData))
    this.writeValue(cell)
    this.expandDimension(root)
  }

  /** Rows/cells may omit `r`; then their index follows the previous sibling. */
  private findOrCreateRow(sheetData: Element) {
    let index = 0
    for (const row of childElements(sheetData, 'row')) {
      index = Number(row.getAttribute('r')) || index + 1
      if (index === this.row) return row
      if (index > this.row) return this.insertNew(sheetData, 'row', row, { r: String(this.row) })
    }
    return this.insertNew(sheetData, 'row', null, { r: String(this.row) })
  }

  private findOrCreateCell(row: Element) {
    const ref = encodeCellRef(this.row, this.col)
    let index = 0
    for (const c of childElements(row, 'c')) {
      const r = c.getAttribute('r')
      index = (r && decodeCellRef(r)?.col) || index + 1
      if (index === this.col) return c
      if (index > this.col) return this.insertNew(row, 'c', c, { r: ref })
    }
    return this.insertNew(row, 'c', null, { r: ref })
  }

  private insertNew(parent: Element, name: string, before: Element | null, attrs: Record<string, string>) {
    const el = createSibling(parent, name)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    parent.insertBefore(el, before)
    return el
  }

  private writeValue(cell: Element) {
    for (const ch of Array.from(cell.children)) {
      if (['f', 'v', 'is'].includes(ch.localName)) cell.removeChild(ch)
    }
    cell.removeAttribute('t')
    if (this.input.kind === 'number') {
      const v = createSibling(cell, 'v')
      v.textContent = String(this.input.value)
      cell.appendChild(v)
    } else if (this.input.kind === 'text') {
      cell.setAttribute('t', 'inlineStr')
      const is = createSibling(cell, 'is')
      const t = createSibling(is, 't')
      t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
      t.textContent = this.input.value
      is.appendChild(t)
      cell.appendChild(is)
    }
  }

  /** Keep <dimension ref="A1:…"> covering the written cell. */
  private expandDimension(root: Element) {
    const dim = childElements(root, 'dimension')[0]
    const ref = dim?.getAttribute('ref')
    if (!dim || !ref) return
    const [a, b] = ref.split(':')
    const tl = a ? decodeCellRef(a) : null
    const br = b ? decodeCellRef(b) : tl
    if (!tl || !br) return
    const top = Math.min(tl.row, this.row)
    const left = Math.min(tl.col, this.col)
    const bottom = Math.max(br.row, this.row)
    const right = Math.max(br.col, this.col)
    dim.setAttribute('ref', `${encodeCellRef(top, left)}:${encodeCellRef(bottom, right)}`)
  }
}
