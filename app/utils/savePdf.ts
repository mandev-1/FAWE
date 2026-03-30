export type SavePdfFileOptions = { saveMode?: 'ok' | 'rename' }

export async function savePdfFile(
  bytes: Uint8Array,
  suggestedName = 'signed-document.pdf',
  options?: SavePdfFileOptions
) {
  if (typeof window !== 'undefined' && window.electronAPI) {
    return window.electronAPI.savePdf(bytes, suggestedName, options)
  }
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  a.click()
  URL.revokeObjectURL(url)
  return suggestedName
}
