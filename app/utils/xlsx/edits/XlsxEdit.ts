import { XlsxPackage } from '../XlsxPackage'

/**
 * One change to an .xlsx package. New kinds of edits implement this interface;
 * `applyXlsxEdits` doesn't need to know about them.
 */
export interface XlsxEdit {
  apply(pkg: XlsxPackage): Promise<void>
}

/** Apply edits in order to a copy of `original` and return the new file. */
export async function applyXlsxEdits(original: ArrayBuffer, edits: readonly XlsxEdit[]) {
  const pkg = await XlsxPackage.load(original.slice(0))
  for (const edit of edits) await edit.apply(pkg)
  return pkg.save()
}
