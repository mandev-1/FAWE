/** Shared Office Open XML constants and DOM helpers. */

export const NS = {
  main: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  rel: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  pkgRel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
  xdr: 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
} as const

export const REL_TYPE = {
  drawing: `${NS.rel}/drawing`,
  image: `${NS.rel}/image`,
} as const

export const CONTENT_TYPE = {
  drawing: 'application/vnd.openxmlformats-officedocument.drawing+xml',
  png: 'image/png',
} as const

export const EMU_PER_PX = 9525

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('Invalid XML in workbook')
  return doc
}

export function serializeXml(doc: Document): string {
  return XML_DECL + new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, '')
}

/** Direct children of `parent` with the given local name. */
export function childElements(parent: Element, localName: string): Element[] {
  return Array.from(parent.children).filter((ch) => ch.localName === localName)
}

/** Create an element in the same namespace and with the same prefix as `parent`. */
export function createSibling(parent: Element, localName: string): Element {
  const doc = parent.ownerDocument
  const ns = parent.namespaceURI
  return doc.createElementNS(ns, parent.prefix ? `${parent.prefix}:${localName}` : localName)
}

/**
 * Insert `el` before the first child whose local name is in `followers`
 * (the elements the schema requires after it), or append it.
 */
export function insertInSchemaOrder(parent: Element, el: Element, followers: readonly string[]) {
  const before = Array.from(parent.children).find((ch) => followers.includes(ch.localName))
  parent.insertBefore(el, before ?? null)
}

/** "B12" ↔ { row: 12, col: 2 } (1-based). */
export function decodeCellRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(ref.trim())
  if (!m) return null
  let col = 0
  for (const ch of m[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { row: Number(m[2]), col }
}

export function encodeCellRef(row: number, col: number): string {
  let letters = ''
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters
  }
  return `${letters}${row}`
}
