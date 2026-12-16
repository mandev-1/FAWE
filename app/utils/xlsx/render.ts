/** Approximate on-canvas preview of a worksheet (fills, gridlines, borders, text). */
import { displayText, isNumericCell } from './cells'
import { cellRect, type XlsxSheet } from './layout'

/** Keep preview canvases within browser limits (per side and total area). */
const MAX_CANVAS_SIDE = 16000
const MAX_CANVAS_AREA = 16_000_000
const CELL_PAD = 3

function argbToCss(argb: string | undefined, fallback: string) {
  if (!argb || !/^[0-9a-f]{8}$/i.test(argb)) return fallback
  return `#${argb.slice(2)}`
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const lines: string[] = []
  for (const para of text.split(/\r?\n/)) {
    let line = ''
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > maxW) {
        lines.push(line)
        line = word
      } else {
        line = next
      }
    }
    lines.push(line)
  }
  return lines
}

/** Preview scale for a sheet, kept within canvas size limits. */
export function sheetRenderScale(sheet: XlsxSheet, wanted: number) {
  const w = Math.max(1, sheet.widthPx)
  const h = Math.max(1, sheet.heightPx)
  return Math.min(wanted, MAX_CANVAS_SIDE / w, MAX_CANVAS_SIDE / h, Math.sqrt(MAX_CANVAS_AREA / (w * h)))
}

export function renderSheetToCanvas(canvas: HTMLCanvasElement, sheet: XlsxSheet, scale: number) {
  const ws = sheet.worksheet
  const rows = sheet.rowHeights.length
  const cols = sheet.colWidths.length
  canvas.width = Math.ceil(sheet.widthPx * scale)
  canvas.height = Math.ceil(sheet.heightPx * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, sheet.widthPx, sheet.heightPx)

  const masters = new Set<string>()
  const covered = new Set<string>()
  for (const m of sheet.merges) {
    masters.add(`${m.top}:${m.left}`)
    for (let r = m.top; r <= m.bottom; r++) {
      for (let c = m.left; c <= m.right; c++) {
        if (r !== m.top || c !== m.left) covered.add(`${r}:${c}`)
      }
    }
  }
  const visibleCells = function* () {
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) {
        if (!covered.has(`${r}:${c}`)) yield { r, c, cell: ws.getRow(r).getCell(c) }
      }
    }
  }
  const hasValue = (r: number, c: number) => {
    if (c > cols || covered.has(`${r}:${c}`)) return true
    const v = ws.getRow(r).getCell(c).value
    return v !== null && v !== undefined && v !== ''
  }

  // Fills.
  for (const { r, c, cell } of visibleCells()) {
    const fill = cell.fill
    if (fill?.type !== 'pattern' || fill.pattern !== 'solid') continue
    const css = argbToCss(fill.fgColor?.argb, '')
    if (!css) continue
    const rc = cellRect(sheet, r, c)
    ctx.fillStyle = css
    ctx.fillRect(rc.x, rc.y, rc.w, rc.h)
  }

  // Gridlines (skipped inside merged areas).
  ctx.strokeStyle = '#e1e1e1'
  ctx.lineWidth = 1 / scale
  ctx.beginPath()
  for (const { r, c } of visibleCells()) {
    const rc = cellRect(sheet, r, c)
    ctx.rect(rc.x, rc.y, rc.w, rc.h)
  }
  ctx.stroke()

  // Borders and text.
  for (const { r, c, cell } of visibleCells()) {
    const rc = cellRect(sheet, r, c)
    if (rc.w <= 0 || rc.h <= 0) continue

    const b = cell.border
    if (b) {
      const edges: Array<[typeof b.top, number, number, number, number]> = [
        [b.top, rc.x, rc.y, rc.x + rc.w, rc.y],
        [b.bottom, rc.x, rc.y + rc.h, rc.x + rc.w, rc.y + rc.h],
        [b.left, rc.x, rc.y, rc.x, rc.y + rc.h],
        [b.right, rc.x + rc.w, rc.y, rc.x + rc.w, rc.y + rc.h],
      ]
      for (const [edge, x1, y1, x2, y2] of edges) {
        if (!edge?.style) continue
        ctx.strokeStyle = argbToCss(edge.color?.argb, '#000000')
        ctx.lineWidth = /thick|double/.test(edge.style) ? 2 : edge.style === 'medium' ? 1.5 : 1
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
        ctx.stroke()
      }
    }

    const text = displayText(cell)
    if (!text) continue
    const font = cell.font ?? {}
    const sizePx = (((font.size as number | undefined) ?? 11) * 96) / 72
    ctx.font = `${font.italic ? 'italic ' : ''}${font.bold ? 'bold ' : ''}${sizePx}px ${
      font.name ? `"${font.name}", ` : ''
    }Calibri, Carlito, Arial, sans-serif`
    ctx.fillStyle = argbToCss(font.color?.argb, '#000000')
    const al = cell.alignment ?? {}
    const hAlign = al.horizontal ?? (isNumericCell(cell) ? 'right' : 'left')

    ctx.save()
    // Left-aligned text overflows into empty neighbours, like Excel.
    let clipW = rc.w
    if (!al.wrapText && hAlign === 'left' && !masters.has(`${r}:${c}`)) {
      for (let n = c + 1; n <= cols && !hasValue(r, n); n++) clipW += sheet.colWidths[n - 1]!
    }
    ctx.beginPath()
    ctx.rect(rc.x, rc.y, clipW, rc.h)
    ctx.clip()

    const lines = al.wrapText
      ? wrapLines(ctx, text, rc.w - CELL_PAD * 2)
      : [text.replace(/\r?\n/g, ' ')]
    const lineH = sizePx * 1.2
    const blockH = lineH * lines.length
    const vAlign = al.vertical ?? 'bottom'
    let y =
      vAlign === 'top'
        ? rc.y + CELL_PAD
        : vAlign === 'middle'
          ? rc.y + (rc.h - blockH) / 2
          : rc.y + rc.h - blockH - CELL_PAD / 2
    ctx.textBaseline = 'top'
    for (const line of lines) {
      let x = rc.x + CELL_PAD
      ctx.textAlign = 'left'
      if (hAlign === 'center' || hAlign === 'centerContinuous') {
        x = rc.x + rc.w / 2
        ctx.textAlign = 'center'
      } else if (hAlign === 'right') {
        x = rc.x + rc.w - CELL_PAD
        ctx.textAlign = 'right'
      }
      ctx.fillText(line, x, y + (lineH - sizePx) / 2)
      y += lineH
    }
    ctx.restore()
  }
}
