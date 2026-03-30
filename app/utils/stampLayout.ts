/** Shared layout math for preview + pdf-lib stamping (PDF points, origin bottom-left, y up). */

export function computeStampDimensions(
  pageWidthPt: number,
  pageHeightPt: number,
  imgWPt: number,
  imgHPt: number,
  maxWidthPercent: number
) {
  const maxW = pageWidthPt * (maxWidthPercent / 100)
  const scale = Math.min(maxW / imgWPt, 1)
  const scaledW = imgWPt * scale
  const scaledH = imgHPt * scale
  return { scaledW, scaledH, pageWidthPt, pageHeightPt }
}

/**
 * Bottom-left pivot (x, y) for pdf-lib drawImage, given the image center and size,
 * when rotation matches `rotate: degrees(-rotationDegCss)` (CSS clockwise positive).
 */
export function computePdfBottomLeftFromCenter(
  centerXPdf: number,
  centerYPdfFromBottom: number,
  widthPt: number,
  heightPt: number,
  rotationDegCss: number
) {
  const θ = (-rotationDegCss * Math.PI) / 180
  const hw = widthPt / 2
  const hh = heightPt / 2
  const v1 = hw * Math.cos(θ) - hh * Math.sin(θ)
  const v2 = hw * Math.sin(θ) + hh * Math.cos(θ)
  return {
    x: centerXPdf - v1,
    y: centerYPdfFromBottom - v2,
  }
}

/** Display px → PDF points (uniform scale from canvas fit). */
export function displayRectToPdf(
  centerXPx: number,
  centerYPxFromTop: number,
  widthPx: number,
  heightPx: number,
  canvasClientW: number,
  canvasClientH: number,
  pageWidthPt: number,
  pageHeightPt: number
) {
  const cxPdf = (centerXPx / canvasClientW) * pageWidthPt
  const cyPdfFromBottom = pageHeightPt - (centerYPxFromTop / canvasClientH) * pageHeightPt
  const wPt = (widthPx / canvasClientW) * pageWidthPt
  const hPt = (heightPx / canvasClientH) * pageHeightPt
  return { cxPdf, cyPdfFromBottom, wPt, hPt }
}
