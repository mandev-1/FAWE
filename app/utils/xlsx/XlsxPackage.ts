/**
 * An opened .xlsx package (zip of XML parts) with the plumbing edits need:
 * cached XML documents, relationships, content types and media.
 *
 * Parts are parsed once and serialized on `save()`, so many edits to the same
 * sheet don't re-parse it. Parts no edit opens are written back byte-for-byte.
 */
import type JSZip from 'jszip'
import { CONTENT_TYPE, NS, parseXml, serializeXml } from './ooxml'

const WORKBOOK_PATH = 'xl/workbook.xml'
const CONTENT_TYPES_PATH = '[Content_Types].xml'

/** Resolve a relationship target against the folder of the part that owns it. */
function resolvePart(ownerPath: string, target: string) {
  if (target.startsWith('/')) return target.slice(1)
  const parts = ownerPath.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

/** Relative path from one part's folder to another part. */
function relativeTarget(fromPart: string, toPart: string) {
  const from = fromPart.split('/').slice(0, -1)
  const to = toPart.split('/')
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/')
}

function relsPathFor(partPath: string) {
  const i = partPath.lastIndexOf('/')
  return `${partPath.slice(0, i)}/_rels/${partPath.slice(i + 1)}.rels`
}

export class XlsxPackage {
  private readonly docs = new Map<string, Document>()
  private readonly media = new Map<string, string>()

  private constructor(private readonly zip: JSZip) {}

  static async load(bytes: ArrayBuffer): Promise<XlsxPackage> {
    const JSZipCtor = (await import('jszip')).default
    const zip = await JSZipCtor.loadAsync(bytes)
    if (!zip.file(WORKBOOK_PATH)) throw new Error('Not an Excel workbook')
    return new XlsxPackage(zip)
  }

  readonly workbookPath = WORKBOOK_PATH

  has(path: string) {
    return this.docs.has(path) || !!this.zip.file(path)
  }

  /** Parsed XML part (cached; changes are saved on `save()`). */
  async xml(path: string): Promise<Document> {
    const cached = this.docs.get(path)
    if (cached) return cached
    const text = await this.zip.file(path)?.async('string')
    if (text === undefined) throw new Error(`Missing part: ${path}`)
    const doc = parseXml(text)
    this.docs.set(path, doc)
    return doc
  }

  /** Like `xml`, but creates the part from `initialXml` when it doesn't exist. */
  async xmlOrCreate(path: string, initialXml: string): Promise<Document> {
    if (this.has(path)) return this.xml(path)
    const doc = parseXml(initialXml)
    this.docs.set(path, doc)
    return doc
  }

  /** First free path produced by `make(1)`, `make(2)`, … */
  uniquePath(make: (n: number) => string) {
    let n = 1
    while (this.has(make(n))) n++
    return make(n)
  }

  // --- Relationships -------------------------------------------------------

  private rels(ownerPath: string) {
    return this.xmlOrCreate(
      relsPathFor(ownerPath),
      `<Relationships xmlns="${NS.pkgRel}"></Relationships>`
    )
  }

  /** Part path a relationship of `ownerPath` points to. */
  async relTarget(ownerPath: string, id: string): Promise<string | null> {
    const rels = await this.rels(ownerPath)
    const target = Array.from(rels.getElementsByTagNameNS(NS.pkgRel, 'Relationship'))
      .find((r) => r.getAttribute('Id') === id)
      ?.getAttribute('Target')
    return target ? resolvePart(ownerPath, target) : null
  }

  /** Add a relationship from `ownerPath` to `targetPath`; reuses an identical one. */
  async addRel(ownerPath: string, type: string, targetPath: string): Promise<string> {
    const rels = await this.rels(ownerPath)
    const all = Array.from(rels.getElementsByTagNameNS(NS.pkgRel, 'Relationship'))
    const target = relativeTarget(ownerPath, targetPath)
    const same = all.find((r) => r.getAttribute('Type') === type && r.getAttribute('Target') === target)
    if (same) return same.getAttribute('Id')!
    const ids = new Set(all.map((r) => r.getAttribute('Id')))
    let n = ids.size + 1
    while (ids.has(`rId${n}`)) n++
    const el = rels.createElementNS(NS.pkgRel, 'Relationship')
    el.setAttribute('Id', `rId${n}`)
    el.setAttribute('Type', type)
    el.setAttribute('Target', target)
    rels.documentElement.appendChild(el)
    return `rId${n}`
  }

  // --- Content types -------------------------------------------------------

  async ensureDefaultContentType(extension: string, contentType: string) {
    const ct = await this.xml(CONTENT_TYPES_PATH)
    const exists = Array.from(ct.getElementsByTagNameNS(NS.ct, 'Default')).some(
      (d) => d.getAttribute('Extension')?.toLowerCase() === extension
    )
    if (exists) return
    const d = ct.createElementNS(NS.ct, 'Default')
    d.setAttribute('Extension', extension)
    d.setAttribute('ContentType', contentType)
    ct.documentElement.insertBefore(d, ct.documentElement.firstChild)
  }

  async addOverride(partPath: string, contentType: string) {
    const ct = await this.xml(CONTENT_TYPES_PATH)
    const o = ct.createElementNS(NS.ct, 'Override')
    o.setAttribute('PartName', `/${partPath}`)
    o.setAttribute('ContentType', contentType)
    ct.documentElement.appendChild(o)
  }

  // --- Workbook structure --------------------------------------------------

  /** Part path of the worksheet with this name. */
  async sheetPath(name: string): Promise<string> {
    const wb = await this.xml(WORKBOOK_PATH)
    const el = Array.from(wb.getElementsByTagNameNS(NS.main, 'sheet')).find(
      (s) => s.getAttribute('name') === name
    )
    const rid = el?.getAttributeNS(NS.rel, 'id')
    const path = rid ? await this.relTarget(WORKBOOK_PATH, rid) : null
    if (!path) throw new Error(`Worksheet not found: ${name}`)
    return path
  }

  /** Store a PNG under `xl/media/` once per `key`; returns its part path. */
  async addPngMedia(key: string, bytes: () => Promise<Uint8Array>): Promise<string> {
    const existing = this.media.get(key)
    if (existing) return existing
    await this.ensureDefaultContentType('png', CONTENT_TYPE.png)
    const path = this.uniquePath((n) => `xl/media/fawe-image${n}.png`)
    this.zip.file(path, await bytes())
    this.media.set(key, path)
    return path
  }

  async save(): Promise<Uint8Array> {
    for (const [path, doc] of this.docs) this.zip.file(path, serializeXml(doc))
    return this.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  }
}
