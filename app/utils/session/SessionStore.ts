import type { SavedDocument, SavedDocumentState, SavedImage, SavedSession } from './types'

/**
 * Persistence for the user's session. The parts are saved separately so a
 * small change (moving a signature) never rewrites a large document.
 */
export interface SessionStore {
  /** Everything saved so far, already validated; empty parts if nothing is stored. */
  load(): Promise<SavedSession>
  saveImages(images: readonly SavedImage[]): Promise<void>
  /** Replaces the document and resets its state. `null` forgets the document. */
  saveDocument(doc: SavedDocument | null): Promise<void>
  saveDocumentState(state: SavedDocumentState): Promise<void>
  /** Permanently removes everything this store has saved. */
  clear(): Promise<void>
}
