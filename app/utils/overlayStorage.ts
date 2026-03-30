/** Persisted overlay (signature) metadata; image bytes stored separately on disk. */
export interface OverlayPersistState {
  version: 1
  imageFile: string
  imageName: string
  imageExt: string
  mime: string
  rotationDeg: number
  normCx: number
  normCy: number
  normW: number
  normH: number
}

export interface OverlayPersistStateV2 {
  version: 2
  images: Array<{
    key: string
    file: string
    imageName: string
    imageExt: string
    mime: string
    rotationDeg: number
  }>
  instances: Array<{
    imageKey: string
    pageIndex: number
    normCx: number
    normCy: number
    normW: number
    normH: number
    rotationDeg: number
  }>
}

export type OverlayPersistPayload = {
  state: OverlayPersistState | OverlayPersistStateV2
  images: Array<{ fileName: string; bytes: Uint8Array }>
}

export async function readOverlayFromApp(): Promise<{
  state: OverlayPersistState | OverlayPersistStateV2 | null
  image: ArrayBuffer | null
  imageBuffers: Record<string, ArrayBuffer> | null
}> {
  if (typeof window !== 'undefined' && window.electronAPI?.readOverlay) {
    return window.electronAPI.readOverlay()
  }
  return { state: null, image: null, imageBuffers: null }
}

export async function writeOverlayToApp(payload: OverlayPersistPayload): Promise<void> {
  if (typeof window !== 'undefined' && window.electronAPI?.writeOverlay) {
    await window.electronAPI.writeOverlay(payload)
  }
}

export async function clearOverlayAppStorage(): Promise<void> {
  if (typeof window !== 'undefined' && window.electronAPI?.clearOverlay) {
    await window.electronAPI.clearOverlay()
  }
}
