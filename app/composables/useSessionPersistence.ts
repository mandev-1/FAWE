/**
 * Remembers the user's work on this device: debounced saves of each session
 * part, a flush when the page is hidden or closed, and a single "forget" action.
 */
import type { SessionStore } from '~/utils/session/SessionStore'
import { requestPersistentStorage } from '~/utils/session/IndexedDbSessionStore'
import type {
  SavedDocument,
  SavedDocumentState,
  SavedImage,
  SavedSession,
} from '~/utils/session/types'

const SAVE_DELAY_MS = 400

export type SessionPersistenceDeps = {
  /** Called once if saving fails (storage full, disabled, private mode…). */
  onSaveError: (message: string) => void
}

export function useSessionPersistence(store: SessionStore, deps: SessionPersistenceDeps) {
  const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => Promise<void> }>()
  let reportedError = false
  let askedForPersistence = false

  async function guarded(task: () => Promise<void>) {
    try {
      await task()
      if (!askedForPersistence) {
        askedForPersistence = true
        void requestPersistentStorage()
      }
    } catch {
      if (reportedError) return
      reportedError = true
      deps.onSaveError(
        'Your work couldn’t be saved in this browser (storage may be full, disabled or in private mode).'
      )
    }
  }

  function schedule(key: string, run: () => Promise<void>) {
    const prev = pending.get(key)
    if (prev) clearTimeout(prev.timer)
    const timer = setTimeout(() => {
      pending.delete(key)
      void guarded(run)
    }, SAVE_DELAY_MS)
    pending.set(key, { timer, run })
  }

  function cancel(key: string) {
    const prev = pending.get(key)
    if (prev) clearTimeout(prev.timer)
    pending.delete(key)
  }

  /** Run all scheduled saves now (page is being hidden or closed). */
  function flush() {
    for (const [key, { timer, run }] of pending) {
      clearTimeout(timer)
      pending.delete(key)
      void guarded(run)
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') flush()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flush)
  })
  onUnmounted(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', flush)
    flush()
  })

  return {
    async load(): Promise<SavedSession | null> {
      try {
        return await store.load()
      } catch {
        return null
      }
    },

    scheduleImages(snapshot: () => Promise<SavedImage[]>) {
      schedule('images', async () => store.saveImages(await snapshot()))
    },

    /** `snapshot` may return null to skip (e.g. while a restore is in progress). */
    scheduleDocumentState(snapshot: () => SavedDocumentState | null) {
      schedule('documentState', async () => {
        const state = snapshot()
        if (state) await store.saveDocumentState(state)
      })
    },

    /** Save a newly opened document right away; any older document state is dropped. */
    saveDocument(doc: SavedDocument | null) {
      cancel('documentState')
      return guarded(() => store.saveDocument(doc))
    },

    /** Delete everything saved on this device. */
    async forget() {
      for (const key of [...pending.keys()]) cancel(key)
      await store.clear()
    },
  }
}
