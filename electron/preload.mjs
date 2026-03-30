import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  savePdf: (bytes, suggestedName, options) =>
    ipcRenderer.invoke(
      'save-pdf',
      bytes,
      suggestedName ?? 'signed-document.pdf',
      options ?? {}
    ),
  readOverlay: () => ipcRenderer.invoke('overlay:read'),
  writeOverlay: (payload) => ipcRenderer.invoke('overlay:write', payload),
  clearOverlay: () => ipcRenderer.invoke('overlay:clear'),
})
