import { PDFDocument, degrees, type PDFImage } from 'pdf-lib'
import { computePdfBottomLeftFromCenter } from '~/utils/stampLayout'

export async function getPdfPageCount(pdfBytes: ArrayBuffer | Uint8Array): Promise<number> {
  const pdfDoc = await PDFDocument.load(pdfBytes)
  return pdfDoc.getPageCount()
}

export async function stampPdf(
  pdfBytes: ArrayBuffer | Uint8Array,
  imageBytes: Uint8Array,
  options: {
    pageIndex: number
    centerXPdf: number
    centerYPdfFromBottom: number
    widthPt: number
    heightPt: number
    rotationDeg: number
  }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes)
  const pages = pdfDoc.getPages()
  const page = pages[options.pageIndex]
  if (!page) {
    throw new Error('That page does not exist in this PDF.')
  }

  let embedded
  try {
    embedded = await pdfDoc.embedPng(imageBytes)
  } catch {
    try {
      embedded = await pdfDoc.embedJpg(imageBytes)
    } catch {
      throw new Error('Use a PNG (recommended for transparency) or JPEG image.')
    }
  }

  const { x, y } = computePdfBottomLeftFromCenter(
    options.centerXPdf,
    options.centerYPdfFromBottom,
    options.widthPt,
    options.heightPt,
    options.rotationDeg
  )

  page.drawImage(embedded, {
    x,
    y,
    width: options.widthPt,
    height: options.heightPt,
    rotate: degrees(-options.rotationDeg),
  })

  return pdfDoc.save()
}

export type StampOverlayOp = {
  /** Stable id so the same image bytes are embedded once. */
  imageId: string
  imageBytes: Uint8Array
  pageIndex: number
  centerXPdf: number
  centerYPdfFromBottom: number
  widthPt: number
  heightPt: number
  rotationDeg: number
}

/** Stamp multiple overlays in order (later draws appear on top). */
export async function stampPdfWithOverlays(
  pdfBytes: ArrayBuffer | Uint8Array,
  ops: StampOverlayOp[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes)
  const pages = pdfDoc.getPages()
  const embedded = new Map<string, PDFImage>()

  async function embedFor(id: string, imageBytes: Uint8Array) {
    if (embedded.has(id)) return embedded.get(id)!
    let emb
    try {
      emb = await pdfDoc.embedPng(imageBytes)
    } catch {
      try {
        emb = await pdfDoc.embedJpg(imageBytes)
      } catch {
        throw new Error('Use PNG (recommended for transparency) or JPEG images.')
      }
    }
    embedded.set(id, emb)
    return emb
  }

  for (const op of ops) {
    const page = pages[op.pageIndex]
    if (!page) {
      throw new Error('That page does not exist in this PDF.')
    }
    const embeddedImg = await embedFor(op.imageId, op.imageBytes)
    const { x, y } = computePdfBottomLeftFromCenter(
      op.centerXPdf,
      op.centerYPdfFromBottom,
      op.widthPt,
      op.heightPt,
      op.rotationDeg
    )
    page.drawImage(embeddedImg, {
      x,
      y,
      width: op.widthPt,
      height: op.heightPt,
      rotate: degrees(-op.rotationDeg),
    })
  }

  return pdfDoc.save()
}
