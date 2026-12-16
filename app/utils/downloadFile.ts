import { XLSX_MIME } from './xlsx/layout'

/** Hand the bytes to the browser as a download named `name`. */
export function downloadFile(bytes: Uint8Array, name: string) {
  const type = /\.xlsx$/i.test(name) ? XLSX_MIME : 'application/pdf'
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  // Revoke after the click has been handled, or some browsers cancel the download.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
