import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function overlayDir() {
  return path.join(app.getPath('userData'), 'overlay')
}

const STATE_NAME = 'overlay-state.json'

async function ensureOverlayDir() {
  await fs.mkdir(overlayDir(), { recursive: true })
}

function indexPath() {
  const candidates = [
    // Development / unpackaged execution.
    path.join(__dirname, '..', '.output', 'public', 'index.html'),
    // Packaged (asar) execution.
    path.join(process.resourcesPath, 'app.asar', '.output', 'public', 'index.html'),
    // Packaged with unpacked resources.
    path.join(process.resourcesPath, 'app.asar.unpacked', '.output', 'public', 'index.html'),
    // Fallback if assets are copied directly under resources.
    path.join(process.resourcesPath, '.output', 'public', 'index.html'),
  ]
  const found = candidates.find((p) => fsSync.existsSync(p))
  return found || candidates[0]
}

/** Prefer the Vite dev server when running unpackaged unless ELECTRON_USE_FILE=1 (after `nuxt generate`). */
function shouldUseDevServer() {
  if (app.isPackaged) return false
  return process.env.ELECTRON_USE_FILE !== '1'
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 1000,
    minHeight: 560,
    backgroundColor: '#0a0b0e',
    show: false,
    /** macOS: first click on an unfocused window performs the action (e.g. drag), not only focus. */
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Sandboxed renderer can block or break some preload/Vite setups; keep preload secure via contextBridge.
      sandbox: false,
      // file:// + SPA: allow loading hashed chunks from disk (avoids blank screen after first paint).
      webSecurity: shouldUseDevServer(),
    },
  })

  win.once('ready-to-show', () => win.show())

  if (shouldUseDevServer()) {
    win.loadURL(process.env.ELECTRON_DEV_SERVER_URL || 'http://127.0.0.1:3000')
  } else {
    win.loadFile(indexPath())
  }
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('save-pdf', async (_event, bytes, suggestedName, options = {}) => {
  const name =
    typeof suggestedName === 'string' && suggestedName.trim()
      ? suggestedName.trim()
      : 'signed-document.pdf'
  const saveMode = options?.saveMode === 'rename' ? 'rename' : 'ok'
  const baseDir =
    saveMode === 'rename' ? app.getPath('downloads') : app.getPath('documents')
  const defaultPath = path.join(baseDir, name)
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Save PDF',
    defaultPath,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (canceled || !filePath) return null
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  await fs.writeFile(filePath, buf)
  return filePath
})

ipcMain.handle('overlay:read', async () => {
  await ensureOverlayDir()
  const dir = overlayDir()
  const statePath = path.join(dir, STATE_NAME)
  let state
  try {
    const raw = await fs.readFile(statePath, 'utf8')
    state = JSON.parse(raw)
  } catch {
    return { state: null, image: null, imageBuffers: null }
  }
  if (!state || typeof state !== 'object') {
    return { state: null, image: null, imageBuffers: null }
  }
  if (state.version === 2 && Array.isArray(state.images)) {
    const imageBuffers = {}
    try {
      for (const img of state.images) {
        if (!img?.file) continue
        const buf = await fs.readFile(path.join(dir, img.file))
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
        imageBuffers[img.file] = ab
      }
      return { state, image: null, imageBuffers }
    } catch {
      return { state: null, image: null, imageBuffers: null }
    }
  }
  if (typeof state.imageFile !== 'string' || !state.imageFile) {
    return { state: null, image: null, imageBuffers: null }
  }
  const imgPath = path.join(dir, state.imageFile)
  try {
    const buf = await fs.readFile(imgPath)
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    return { image: ab, state, imageBuffers: null }
  } catch {
    return { state: null, image: null, imageBuffers: null }
  }
})

ipcMain.handle('overlay:write', async (_event, payload) => {
  if (!payload || typeof payload !== 'object') return false
  const { state, images } = payload
  if (!state || typeof state !== 'object' || !Array.isArray(images)) return false
  await ensureOverlayDir()
  const dir = overlayDir()
  for (const entry of images) {
    if (!entry?.fileName || !entry.bytes) continue
    const buf = Buffer.from(entry.bytes)
    await fs.writeFile(path.join(dir, entry.fileName), buf)
  }
  await fs.writeFile(path.join(dir, STATE_NAME), JSON.stringify(state))
  return true
})

ipcMain.handle('overlay:clear', async () => {
  await ensureOverlayDir()
  const dir = overlayDir()
  try {
    const names = await fs.readdir(dir)
    await Promise.all(
      names.map((n) => fs.unlink(path.join(dir, n)).catch(() => {}))
    )
  } catch {
    /* ignore */
  }
  return true
})
