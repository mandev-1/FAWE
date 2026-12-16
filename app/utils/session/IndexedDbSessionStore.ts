/**
 * SessionStore backed by the browser's IndexedDB. The data lives in the
 * browser profile on the user's disk, is readable only by pages from this
 * site's origin, and never leaves the device.
 *
 * Every record is sealed at rest: AES-256-GCM under a key wrapped with a
 * post-quantum component (ML-KEM-768) + a device secret, see storageCrypto.ts.
 */
import type { SessionStore } from './SessionStore'
import { StorageSeal, StorageUnavailableError } from './storageCrypto'
import { validateDocument, validateDocumentState, validateImages } from './validate'
import type { SavedDocument, SavedDocumentState, SavedImage, SavedSession } from './types'

const DB_NAME = 'fawe-local'
const DB_VERSION = 1
const STORE = 'session'
/**
 * Bumped when the stored shape changes; records with another version are
 * migrated or ignored. 2 = records are sealed (encrypted), 1 was plaintext.
 */
const SCHEMA = 2

const KEY = {
  wrap: 'wrap',
  images: 'images',
  document: 'document',
  documentState: 'documentState',
} as const

type Envelope = { schema: number; savedAt: number; data: unknown }

/** What get() returns: the validated-shape-agnostic value plus its storage vintage. */
type RawRecord = { value: unknown; legacy: boolean }

export class IndexedDbSessionStore implements SessionStore {
  private db: Promise<IDBDatabase> | null = null
  private seal: StorageSeal

  constructor() {
    this.seal = new StorageSeal({
      get: (key) => this.rawGet(key),
      put: (key, value) => this.rawPut(key, value),
      delete: (key) => this.rawDelete(key),
    })
  }

  private open() {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('Local storage is blocked by another tab.'))
    }).catch((e) => {
      this.db = null
      throw e
    })
    return this.db
  }

  /** Run one transaction over the store; resolves when it has committed. */
  private async tx<T>(mode: IDBTransactionMode, body: (s: IDBObjectStore) => IDBRequest<T> | void) {
    const db = await this.open()
    return new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(STORE, mode)
      const req = body(t.objectStore(STORE))
      t.oncomplete = () => resolve(req ? req.result : undefined)
      t.onerror = () => reject(t.error)
      t.onabort = () => reject(t.error ?? new Error('Local storage write was aborted.'))
    })
  }

  private async rawGet(key: string): Promise<unknown | undefined> {
    return this.tx('readonly', (s) => s.get(key))
  }

  private rawPut(key: string, value: unknown) {
    return this.tx('readwrite', (s) => {
      s.put(value, key)
    }).then(() => undefined)
  }

  private rawDelete(key: string) {
    return this.tx('readwrite', (s) => {
      s.delete(key)
    }).then(() => undefined)
  }

  /** Read one record; legacy (schema 1, plaintext) records come back unsealed. */
  private async get(key: string): Promise<RawRecord | undefined> {
    const env = (await this.rawGet(key)) as Envelope | undefined
    if (!env || typeof env !== 'object') return undefined
    if (env.schema === 1) return { value: env.data, legacy: true }
    if (env.schema !== SCHEMA) return undefined
    return { value: await this.seal.open(env.data), legacy: false }
  }

  private async put(key: string, data: unknown) {
    const sealed = await this.seal.seal(data)
    const env: Envelope = { schema: SCHEMA, savedAt: Date.now(), data: sealed }
    await this.rawPut(key, env)
  }

  async load(): Promise<SavedSession> {
    try {
      const images = await this.get(KEY.images)
      const document = await this.get(KEY.document)
      const imageIds = new Set(
        validateImages(images?.value).map((i) => i.id),
      )
      const documentState = document
        ? validateDocumentState((await this.get(KEY.documentState))?.value, imageIds)
        : { overlays: [], cellEdits: [] }

      const session: SavedSession = {
        images: validateImages(images?.value),
        document: document ? validateDocument(document.value) : null,
        documentState,
      }

      // One-time migration: rewrite plaintext (schema 1) records as sealed ones.
      if (images?.legacy || document?.legacy) {
        await this.put(KEY.images, session.images)
        if (session.document) await this.put(KEY.document, session.document)
      }

      return session
    } catch (e) {
      if (e instanceof StorageUnavailableError) {
        // The device keys can no longer open this data (cleared keys DB, tampered
        // wrap…). The ciphertext is useless — erase it and start fresh.
        await this.wipeData()
        return { images: [], document: null, documentState: { overlays: [], cellEdits: [] } }
      }
      throw e
    }
  }

  async saveImages(images: readonly SavedImage[]) {
    await this.put(KEY.images, images)
  }

  async saveDocument(doc: SavedDocument | null) {
    // Document and its state change together, in one transaction.
    const sealedDoc = doc ? await this.seal.seal(doc) : null
    const sealedState = await this.seal.seal({ overlays: [], cellEdits: [] })
    const now = Date.now()
    await this.tx('readwrite', (s) => {
      if (sealedDoc) s.put({ schema: SCHEMA, savedAt: now, data: sealedDoc } satisfies Envelope, KEY.document)
      else s.delete(KEY.document)
      s.put({ schema: SCHEMA, savedAt: now, data: sealedState } satisfies Envelope, KEY.documentState)
    })
  }

  async saveDocumentState(state: SavedDocumentState) {
    await this.put(KEY.documentState, state)
  }

  /** Delete everything saved on this device, including the device keys. */
  async clear() {
    await this.seal.reset()
    await this.wipeData()
  }

  private async wipeData() {
    await this.rawDelete(KEY.wrap)
    await this.rawDelete(KEY.images)
    await this.rawDelete(KEY.document)
    await this.rawDelete(KEY.documentState)
  }
}

/** Ask the browser not to evict our data under storage pressure (best effort). */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return
    await navigator.storage?.persist?.()
  } catch {
    /* not supported — data is still stored, just evictable */
  }
}
