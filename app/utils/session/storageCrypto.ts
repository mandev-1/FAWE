/**
 * At-rest encryption for the local session database, with a post-quantum
 * component.
 *
 * Model (deliberately device-only — there is no user passphrase):
 * - All session records are encrypted with a random data-encryption key (DEK)
 *   using AES-256-GCM (WebCrypto).
 * - The DEK is wrapped under a key derived from two independent device
 *   secrets: a random device secret and an ML-KEM-768 shared secret
 *   (FIPS 203, via @noble/post-quantum), combined with HKDF-SHA-256.
 * - The key material (device secret + ML-KEM keypair) lives in a SEPARATE
 *   IndexedDB database (`fawe-keys`) from the data (`fawe-local`). Copying or
 *   exfiltrating the data database alone reveals nothing, and stored ciphertext
 *   is useless without the wrapping key.
 * - Honest limit: whoever can read the whole browser profile gets both
 *   databases, so this protects against partial extraction and later cryptanalytic
 *   or quantum attacks on collected ciphertext — not against someone with full
 *   access to the unlocked user account. AES-256 is itself quantum-resistant
 *   (Grover only halves its margin); ML-KEM keeps the wrapping path
 *   quantum-safe end to end.
 */
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js'

const KEYS_DB = 'fawe-keys'
const KEYS_STORE = 'keys'
const KEY_DEVICE = 'deviceSecret'
const KEY_KEM = 'kemKeyPair'

const WRAP_KEY = 'wrap'
const HKDF_SALT = 'FAWE storage wrap v1'
const HKDF_INFO = 'FAWE session DEK'

/** Raised when sealed data exists but the device keys cannot open it anymore. */
export class StorageUnavailableError extends Error {}

type KemRecord = { pk: Uint8Array; sk: Uint8Array }
type WrapRecord = { v: 1; kemCt: Uint8Array; iv: Uint8Array; ct: Uint8Array }
type SealedPayload = { v: 1; iv: Uint8Array; ct: Uint8Array }

function asU8(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  throw new StorageUnavailableError('stored key material has an unexpected shape')
}

function openKeysDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(KEYS_DB, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(KEYS_STORE)) req.result.createObjectStore(KEYS_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('Local storage is blocked by another tab.'))
  })
}

function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(KEYS_STORE, 'readonly')
    const req = t.objectStore(KEYS_STORE).get(key)
    t.oncomplete = () => resolve(req.result as T | undefined)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error ?? new Error('Local storage read was aborted.'))
  })
}

function idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(KEYS_STORE, 'readwrite')
    t.objectStore(KEYS_STORE).put(value, key)
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error ?? new Error('Local storage write was aborted.'))
  })
}

function idbClear(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(KEYS_STORE, 'readwrite')
    t.objectStore(KEYS_STORE).clear()
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error ?? new Error('Local storage write was aborted.'))
  })
}

async function deriveWrapKey(deviceSecret: Uint8Array, kemSharedSecret: Uint8Array): Promise<CryptoKey> {
  const ikm = new Uint8Array(deviceSecret.length + kemSharedSecret.length)
  ikm.set(deviceSecret)
  ikm.set(kemSharedSecret, deviceSecret.length)
  const hkdfKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(HKDF_SALT),
      info: new TextEncoder().encode(HKDF_INFO),
    },
    hkdfKey,
    256,
  )
  return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

async function importDek(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

/** Reads and writes raw (unsealed) slots of the data database — used for the wrap record. */
export type RawSlotIo = {
  get(key: string): Promise<unknown | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

export class StorageSeal {
  private dek: CryptoKey | null = null

  constructor(private readonly io: RawSlotIo) {}

  /** Make sure the device keys exist and the DEK is unwrapped and ready. */
  async ensure(): Promise<void> {
    if (this.dek) return
    const keysDb = await openKeysDb()
    const wrap = (await this.io.get(WRAP_KEY)) as WrapRecord | undefined
    let device = await idbGet<Uint8Array>(keysDb, KEY_DEVICE)
    let kem = await idbGet<KemRecord>(keysDb, KEY_KEM)

    if (!wrap) {
      // Nothing sealed yet (or the wrap was lost): set up fresh keys. Any data
      // records left behind are unreadable and the store drops them on load.
      device = crypto.getRandomValues(new Uint8Array(32))
      const kp = ml_kem768.keygen()
      const { sharedSecret, cipherText } = ml_kem768.encapsulate(kp.publicKey)
      const wkey = await deriveWrapKey(device, sharedSecret)
      const dekRaw = crypto.getRandomValues(new Uint8Array(32))
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wkey, dekRaw))
      await idbPut(keysDb, KEY_DEVICE, device)
      await idbPut(keysDb, KEY_KEM, { pk: kp.publicKey, sk: kp.secretKey } satisfies KemRecord)
      await this.io.put(WRAP_KEY, { v: 1, kemCt: cipherText, iv, ct } satisfies WrapRecord)
      this.dek = await importDek(dekRaw)
      return
    }

    if (!device?.length || !kem) throw new StorageUnavailableError('device keys are gone')

    const sharedSecret = ml_kem768.decapsulate(asU8(wrap.kemCt), asU8(kem.sk))
    const wkey = await deriveWrapKey(asU8(device), sharedSecret)
    const dekRaw = await crypto.subtle
      .decrypt({ name: 'AES-GCM', iv: asU8(wrap.iv) }, wkey, asU8(wrap.ct))
      .catch(() => {
        throw new StorageUnavailableError('wrapped key failed to open')
      })
    this.dek = await importDek(new Uint8Array(dekRaw))
  }

  /** Serialize + encrypt a value for one record (fresh IV every time). */
  async seal(data: unknown): Promise<SealedPayload> {
    await this.ensure()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const bytes = new TextEncoder().encode(JSON.stringify(data))
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.dek!, bytes))
    return { v: 1, iv, ct }
  }

  /** Decrypt + parse one sealed record. Throws on tampering or wrong key. */
  async open(payload: unknown): Promise<unknown> {
    await this.ensure()
    const sealed = payload as SealedPayload
    if (sealed?.v !== 1 || !sealed.iv || !sealed.ct) throw new StorageUnavailableError('bad sealed record')
    const bytes = await crypto.subtle
      .decrypt({ name: 'AES-GCM', iv: asU8(sealed.iv) }, this.dek!, asU8(sealed.ct))
      .catch(() => {
        throw new StorageUnavailableError('sealed record failed to open')
      })
    return JSON.parse(new TextDecoder().decode(bytes))
  }

  /** Erase the device keys; the caller erases the wrapped key and data too. */
  async reset(): Promise<void> {
    this.dek = null
    const keysDb = await openKeysDb()
    await idbClear(keysDb)
    await this.io.delete(WRAP_KEY)
  }
}
