import { childElements, createSibling, insertInSchemaOrder } from '../ooxml'
import type { XlsxPackage } from '../XlsxPackage'
import type { XlsxEdit } from './XlsxEdit'

/** Elements allowed after <calcPr> in a workbook, used to place a missing one. */
const AFTER_CALC_PR = [
  'oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes',
  'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst',
]

/**
 * Asks Excel to recalculate all formulas when the file is opened, so results
 * that depend on edited cells aren't stale (the file stores cached results).
 */
export class RecalculateOnOpen implements XlsxEdit {
  async apply(pkg: XlsxPackage) {
    const doc = await pkg.xml(pkg.workbookPath)
    const root = doc.documentElement
    let calcPr = childElements(root, 'calcPr')[0]
    if (!calcPr) {
      calcPr = createSibling(root, 'calcPr')
      insertInSchemaOrder(root, calcPr, AFTER_CALC_PR)
    }
    calcPr.setAttribute('fullCalcOnLoad', '1')
  }
}
