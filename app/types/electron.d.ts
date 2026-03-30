import type {
  OverlayPersistPayload,
  OverlayPersistState,
  OverlayPersistStateV2,
} from '../utils/overlayStorage'

export type SavePdfMode = 'ok' | 'rename'

export interface ElectronAPI {
  savePdf: (
    bytes: Uint8Array,
    suggestedName?: string,
    options?: { saveMode?: SavePdfMode }
  ) => Promise<string | null>
  readOverlay: () => Promise<{
    state: OverlayPersistState | OverlayPersistStateV2 | null
    image: ArrayBuffer | null
    imageBuffers: Record<string, ArrayBuffer> | null
  }>
  writeOverlay: (payload: OverlayPersistPayload) => Promise<boolean>
  clearOverlay: () => Promise<boolean>
  readonly isElectron: true
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI
  }
}

export {}
