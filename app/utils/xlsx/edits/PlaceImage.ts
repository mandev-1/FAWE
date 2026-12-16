import {
  CONTENT_TYPE,
  NS,
  REL_TYPE,
  childElements,
  createSibling,
  insertInSchemaOrder,
  parseXml,
} from '../ooxml'
import type { XlsxPackage } from '../XlsxPackage'
import type { XlsxEdit } from './XlsxEdit'

/** Elements that must come after <drawing> inside <worksheet> (schema order). */
const AFTER_DRAWING = [
  'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects',
  'controls', 'webPublishItems', 'tableParts', 'extLst',
]

/** A point on a sheet: 0-based cell plus offset inside it (EMU). */
export type CellPoint = { col: number; colOffEmu: number; row: number; rowOffEmu: number }

/** Where a picture sits: its unrotated box (corners + size in EMU) and rotation about the centre. */
export type CellAnchor = {
  from: CellPoint
  to: CellPoint
  /** Absolute top-left on the sheet; Excel stores it alongside the anchor. */
  xEmu: number
  yEmu: number
  widthEmu: number
  heightEmu: number
  rotationDeg: number
}

function pointXml(tag: 'from' | 'to', p: CellPoint) {
  return (
    `<xdr:${tag}><xdr:col>${p.col}</xdr:col><xdr:colOff>${Math.round(p.colOffEmu)}</xdr:colOff>` +
    `<xdr:row>${p.row}</xdr:row><xdr:rowOff>${Math.round(p.rowOffEmu)}</xdr:rowOff></xdr:${tag}>`
  )
}

export type PngSource = {
  /** Same key for repeated placements of one image, so it's stored once. */
  key: string
  bytes: () => Promise<Uint8Array>
}

/** Adds a picture floating over a worksheet, anchored to a cell. */
export class PlaceImage implements XlsxEdit {
  constructor(
    private readonly sheetName: string,
    private readonly image: PngSource,
    private readonly anchor: CellAnchor
  ) {}

  async apply(pkg: XlsxPackage) {
    const sheetPath = await pkg.sheetPath(this.sheetName)
    const drawingPath = await this.drawingFor(pkg, sheetPath)
    const drawing = await pkg.xml(drawingPath)
    const mediaPath = await pkg.addPngMedia(this.image.key, this.image.bytes)
    const rid = await pkg.addRel(drawingPath, REL_TYPE.image, mediaPath)
    const id = this.nextShapeId(drawing)
    const frag = parseXml(
      `<xdr:wsDr xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}" xmlns:r="${NS.rel}">${this.anchorXml(id, rid)}</xdr:wsDr>`
    )
    drawing.documentElement.appendChild(drawing.importNode(frag.documentElement.firstElementChild!, true))
  }

  /** The sheet's drawing part; created (and linked from the sheet) if it has none. */
  private async drawingFor(pkg: XlsxPackage, sheetPath: string) {
    const sheet = await pkg.xml(sheetPath)
    const root = sheet.documentElement
    const existing = childElements(root, 'drawing')[0]
    const rid = existing?.getAttributeNS(NS.rel, 'id')
    const existingPath = rid ? await pkg.relTarget(sheetPath, rid) : null
    if (existingPath) return existingPath

    const path = pkg.uniquePath((n) => `xl/drawings/drawing${n}.xml`)
    await pkg.xmlOrCreate(
      path,
      `<xdr:wsDr xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}" xmlns:r="${NS.rel}"></xdr:wsDr>`
    )
    await pkg.addOverride(path, CONTENT_TYPE.drawing)
    const newRid = await pkg.addRel(sheetPath, REL_TYPE.drawing, path)
    const el = createSibling(root, 'drawing')
    el.setAttributeNS(NS.rel, 'r:id', newRid)
    insertInSchemaOrder(root, el, AFTER_DRAWING)
    return path
  }

  private nextShapeId(drawing: Document) {
    const ids = Array.from(drawing.getElementsByTagNameNS(NS.xdr, 'cNvPr')).map(
      (e) => Number(e.getAttribute('id')) || 0
    )
    return Math.max(0, ...ids) + 1
  }

  private anchorXml(id: number, rid: string) {
    const a = this.anchor
    const cx = Math.round(a.widthEmu)
    const cy = Math.round(a.heightEmu)
    const rot = Math.round((((a.rotationDeg % 360) + 360) % 360) * 60000)
    // twoCellAnchor + editAs="oneCell" is what Excel itself writes for pictures
    // (moves with cells, doesn't resize) and what other readers handle best.
    return (
      `<xdr:twoCellAnchor editAs="oneCell">` +
      pointXml('from', a.from) +
      pointXml('to', a.to) +
      `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="Signature ${id}"/>` +
      `<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
      `<xdr:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
      `<xdr:spPr><a:xfrm${rot ? ` rot="${rot}"` : ''}><a:off x="${Math.round(a.xEmu)}" y="${Math.round(a.yEmu)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>` +
      `<xdr:clientData/></xdr:twoCellAnchor>`
    )
  }
}

/** PNG bytes of any browser-decodable image (Excel can't show WebP). */
export async function toPngBytes(blob: Blob): Promise<Uint8Array> {
  if (blob.type === 'image/png') return new Uint8Array(await blob.arrayBuffer())
  const bmp = await createImageBitmap(blob)
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  c.getContext('2d')!.drawImage(bmp, 0, 0)
  const png = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('Could not encode image')
  return new Uint8Array(await png.arrayBuffer())
}
