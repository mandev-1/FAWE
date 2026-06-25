import { PDFDocument, degrees, type PDFImage } from 'pdf-lib'
import { computePdfBottomLeftFromCenter } from '~/utils/stampLayout'

export async function getPdfPageCount(pdfBytes: ArrayBuffer | Uint8Array): Promise<number> {
  // `ignoreEncryption` lets us open owner/permission-protected PDFs, which pdf-lib
  // otherwise refuses to load.
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true })
  return pdfDoc.getPageCount()
}

/**
 * Page count plus whether the PDF is encrypted. pdf-lib can't decrypt content,
 * so encrypted PDFs must be flattened (rasterized) rather than edited in place —
 * see `buildRasterizedPdf`.
 */
export async function getPdfInfo(
  pdfBytes: ArrayBuffer | Uint8Array
): Promise<{ pageCount: number; isEncrypted: boolean }> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true })
  return { pageCount: pdfDoc.getPageCount(), isEncrypted: pdfDoc.isEncrypted }
}

/** Human-friendly explanation for a PDF that failed to load or render. */
export function describePdfError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? ''
  const msg = err instanceof Error ? err.message : String(err ?? '')
  const hay = `${name} ${msg}`.toLowerCase()

  if (name === 'PasswordException' || hay.includes('password')) {
    return 'This PDF needs a password to open. Remove the password (e.g. re-save or print it to a new PDF) and try again.'
  }
  if (hay.includes('encrypt')) {
    return 'This PDF is encrypted and could not be opened. Try printing it to a new PDF first, then open that.'
  }
  if (name === 'InvalidPDFException' || hay.includes('invalid pdf') || hay.includes('not a pdf')) {
    return 'This file looks damaged or is not a valid PDF.'
  }
  return msg
    ? `Could not read this PDF: ${msg}`
    : 'Could not read this PDF. It may be damaged or in an unsupported format.'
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
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true })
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
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true })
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

/** One source page rendered to a raster (JPEG) plus its size in PDF points. */
export type RasterPage = {
  jpegBytes: Uint8Array
  widthPt: number
  heightPt: number
}

/**
 * Build a brand-new, unencrypted PDF from page rasters and stamp overlays on top.
 * Used for encrypted/protected source PDFs that pdf-lib cannot edit in place: the
 * caller renders each page with pdf.js (which can decrypt) and passes the images
 * here. `ops` use the same coordinate convention as {@link stampPdfWithOverlays}
 * (pageIndex 0-based, centre in points measured from the bottom-left).
 */
export async function buildRasterizedPdf(
  pages: RasterPage[],
  ops: StampOverlayOp[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create()
  const pageRefs = pages.map((p) => pdfDoc.addPage([p.widthPt, p.heightPt]))

  for (let i = 0; i < pages.length; i++) {
    const bg = await pdfDoc.embedJpg(pages[i]!.jpegBytes)
    pageRefs[i]!.drawImage(bg, {
      x: 0,
      y: 0,
      width: pages[i]!.widthPt,
      height: pages[i]!.heightPt,
    })
  }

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
    const page = pageRefs[op.pageIndex]
    if (!page) continue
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
