/**
 * An opened workbook shown as one "page" per visible worksheet: loading,
 * preview rendering, screen ↔ sheet coordinates and export.
 */
import { anchorForBox, cellAt, loadXlsxSheets, type Rect, type XlsxSheet } from '~/utils/xlsx/layout'
import { renderSheetToCanvas, sheetRenderScale } from '~/utils/xlsx/render'
import { PlaceImage, toPngBytes } from '~/utils/xlsx/edits/PlaceImage'
import { applyXlsxEdits, type XlsxEdit } from '~/utils/xlsx/edits/XlsxEdit'

/** An overlay as placed on screen (CSS px relative to the sheet canvas). */
export type ScreenPlacement = {
  sheetIndex: number
  imageKey: string
  image: Blob
  centerX: number
  centerY: number
  widthPx: number
  heightPx: number
  rotationDeg: number
}

export function useXlsxDocument() {
  // ExcelJS objects are large; keep them out of Vue's reactivity.
  let sheets: XlsxSheet[] = []
  const sheetNames = ref<string[]>([])

  /** Throws if the file can't be parsed; 'empty' when no worksheet is visible. */
  async function load(bytes: ArrayBuffer): Promise<'ok' | 'empty'> {
    const loaded = await loadXlsxSheets(bytes.slice(0))
    if (loaded.length === 0) return 'empty'
    sheets = loaded
    sheetNames.value = loaded.map((s) => s.name)
    return 'ok'
  }

  function reset() {
    sheets = []
    sheetNames.value = []
  }

  function sheet(sheetIndex: number): XlsxSheet | undefined {
    return sheets[sheetIndex]
  }

  function render(sheetIndex: number, canvas: HTMLCanvasElement, wantedScale: number) {
    const s = sheets[sheetIndex]
    if (!s) return null
    renderSheetToCanvas(canvas, s, sheetRenderScale(s, wantedScale))
    // 96 dpi px → pt, so text overlays size like they would in Excel.
    return { w: s.widthPx * 0.75, h: s.heightPx * 0.75 }
  }

  /** Sheet px per on-screen px (the canvas keeps the sheet's aspect ratio). */
  function sheetPxPerScreenPx(sheetIndex: number, canvas: HTMLCanvasElement) {
    const s = sheets[sheetIndex]
    return s && canvas.clientWidth > 0 ? s.widthPx / canvas.clientWidth : 0
  }

  function cellAtScreen(sheetIndex: number, canvas: HTMLCanvasElement, x: number, y: number) {
    const s = sheets[sheetIndex]
    const k = sheetPxPerScreenPx(sheetIndex, canvas)
    return s && k > 0 ? cellAt(s, x * k, y * k) : null
  }

  function sheetRectToScreen(sheetIndex: number, canvas: HTMLCanvasElement, rect: Rect): Rect {
    const k = sheetPxPerScreenPx(sheetIndex, canvas) || 1
    return { x: rect.x / k, y: rect.y / k, w: rect.w / k, h: rect.h / k }
  }

  function imageEdits(placements: readonly ScreenPlacement[], canvasFor: (sheetIndex: number) => HTMLCanvasElement | null) {
    const edits: XlsxEdit[] = []
    for (const p of placements) {
      const s = sheets[p.sheetIndex]
      const canvas = canvasFor(p.sheetIndex)
      const k = canvas ? sheetPxPerScreenPx(p.sheetIndex, canvas) : 0
      if (!s || k <= 0) continue
      const anchor = anchorForBox(s, {
        centerX: p.centerX * k,
        centerY: p.centerY * k,
        widthPx: p.widthPx * k,
        heightPx: p.heightPx * k,
        rotationDeg: p.rotationDeg,
      })
      edits.push(new PlaceImage(s.name, { key: p.imageKey, bytes: () => toPngBytes(p.image) }, anchor))
    }
    return edits
  }

  function exportWith(original: ArrayBuffer, edits: readonly XlsxEdit[]) {
    return applyXlsxEdits(original, edits)
  }

  return {
    sheetNames,
    load,
    reset,
    sheet,
    render,
    cellAtScreen,
    sheetRectToScreen,
    sheetPxPerScreenPx,
    imageEdits,
    exportWith,
  }
}
