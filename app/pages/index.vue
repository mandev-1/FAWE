<script setup lang="ts">
import * as pdfjs from 'pdfjs-dist'
import { getPdfPageCount, stampPdfWithOverlays, type StampOverlayOp } from '~/utils/stampPdf'
import { savePdfFile } from '~/utils/savePdf'
import { displayRectToPdf } from '~/utils/stampLayout'
import {
  clearOverlayAppStorage,
  readOverlayFromApp,
  writeOverlayToApp,
  type OverlayPersistState,
  type OverlayPersistStateV2,
} from '~/utils/overlayStorage'

const RENDER_SCALE = 2

const ZOOM_MIN = 0.25
const ZOOM_MAX = 4

const pdfFile = ref<File | null>(null)
const pdfName = ref('')
const pdfBytes = ref<ArrayBuffer | null>(null)
const pageCount = ref(1)
const pageIndex = ref(1)

const MAX_QUICK_IMAGES = 2

type QuickImage = {
  id: string
  file: File
  name: string
  previewUrl: string
  w: number
  h: number
  rotationDeg: number
}

type OverlayInstance = {
  id: string
  pageIndex: number
  imageId: string
  centerX: number
  centerY: number
  widthPx: number
  heightPx: number
  rotationDeg: number
}

const quickImages = ref<QuickImage[]>([])
/** Which thumbnail is highlighted for the next PDF placement. */
const selectedQuickImageId = ref<string | null>(null)
const overlays = ref<OverlayInstance[]>([])
const activeOverlayId = ref<string | null>(null)
const imagePickMode = ref<'primary' | 'second'>('primary')

function newId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function quickById(id: string) {
  return quickImages.value.find((q) => q.id === id)
}

function aspectForInstance(inst: OverlayInstance) {
  const q = quickById(inst.imageId)
  return q && q.h > 0 ? q.w / q.h : 1
}

function overlaysOnPage(pageNum: number) {
  return overlays.value.filter((o) => o.pageIndex === pageNum)
}

function previewUrlFor(inst: OverlayInstance) {
  return quickById(inst.imageId)?.previewUrl ?? ''
}

const imagePlacedOnCanvas = computed(() => overlays.value.length > 0)

const busy = ref(false)
const error = ref('')
const successPath = ref('')

/** Floating pen (quill) tool — future drawing / edit behaviour. */
const penEditMode = ref(false)
const penEditToast = ref('')
let penEditToastTimer: ReturnType<typeof setTimeout> | null = null

function togglePenEditMode() {
  penEditMode.value = !penEditMode.value
  penEditToast.value = 'Toggle edit mode'
  if (penEditToastTimer) clearTimeout(penEditToastTimer)
  penEditToastTimer = setTimeout(() => {
    penEditToast.value = ''
    penEditToastTimer = null
  }, 2200)
}

/** Scroll the PDF by dragging (hand tool). Off = select / default arrow. */
const canvasPanMode = ref(false)
const canvasPanning = ref(false)
let canvasPanSession: { pointerId: number; startX: number; startY: number } | null = null

/** Smoothed pointer velocity (px per event) for release inertia. */
let panVelX = 0
let panVelY = 0
const PAN_VEL_BLEND = 0.42
/** Scales release velocity into coast distance (trackpad-like). */
const PAN_INERTIA_BOOST = 2.35
const PAN_INERTIA_FRICTION = 0.965
const PAN_INERTIA_MIN = 0.42
let canvasPanInertiaRaf: number | null = null

function stopCanvasPanInertia() {
  if (canvasPanInertiaRaf !== null) {
    cancelAnimationFrame(canvasPanInertiaRaf)
    canvasPanInertiaRaf = null
  }
}

function startCanvasPanInertia(vx: number, vy: number) {
  stopCanvasPanInertia()
  let curX = vx * PAN_INERTIA_BOOST
  let curY = vy * PAN_INERTIA_BOOST

  function tick() {
    const el = canvasRegionRef.value
    if (!el) {
      canvasPanInertiaRaf = null
      return
    }
    el.scrollLeft -= curX
    el.scrollTop -= curY
    curX *= PAN_INERTIA_FRICTION
    curY *= PAN_INERTIA_FRICTION
    if (Math.abs(curX) < PAN_INERTIA_MIN && Math.abs(curY) < PAN_INERTIA_MIN) {
      canvasPanInertiaRaf = null
      return
    }
    canvasPanInertiaRaf = requestAnimationFrame(tick)
  }

  canvasPanInertiaRaf = requestAnimationFrame(tick)
}

function endCanvasPanListeners() {
  window.removeEventListener('pointermove', onCanvasPanPointerMove)
  window.removeEventListener('pointerup', onCanvasPanPointerUp)
  window.removeEventListener('pointercancel', onCanvasPanPointerUp)
}

function cleanupCanvasPanSession(releasePointerId?: number) {
  stopCanvasPanInertia()
  if (!canvasPanSession) return
  const el = canvasRegionRef.value
  const pid = releasePointerId ?? canvasPanSession.pointerId
  try {
    el?.releasePointerCapture(pid)
  } catch {
    /* ignore */
  }
  endCanvasPanListeners()
  canvasPanSession = null
  canvasPanning.value = false
  panVelX = 0
  panVelY = 0
}

function onCanvasPanPointerMove(e: PointerEvent) {
  if (!canvasPanSession) return
  const el = canvasRegionRef.value
  if (!el) return
  const dx = e.clientX - canvasPanSession.startX
  const dy = e.clientY - canvasPanSession.startY
  if (!canvasPanning.value && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
    canvasPanning.value = true
    try {
      el.setPointerCapture(canvasPanSession.pointerId)
    } catch {
      /* ignore */
    }
  }
  if (canvasPanning.value) {
    el.scrollLeft -= e.movementX
    el.scrollTop -= e.movementY
    panVelX = panVelX * (1 - PAN_VEL_BLEND) + e.movementX * PAN_VEL_BLEND
    panVelY = panVelY * (1 - PAN_VEL_BLEND) + e.movementY * PAN_VEL_BLEND
    e.preventDefault()
  }
}

function onCanvasPanPointerUp(e: PointerEvent) {
  if (!canvasPanSession) return
  const didPan = canvasPanning.value
  const vx = panVelX
  const vy = panVelY
  cleanupCanvasPanSession(e.pointerId)
  if (didPan) {
    const block = (ev: Event) => {
      ev.preventDefault()
      ev.stopPropagation()
      window.removeEventListener('click', block, true)
    }
    window.addEventListener('click', block, { capture: true })
    setTimeout(() => window.removeEventListener('click', block, true), 400)
    if (
      Math.abs(vx) > PAN_INERTIA_MIN * 0.35 ||
      Math.abs(vy) > PAN_INERTIA_MIN * 0.35
    ) {
      startCanvasPanInertia(vx, vy)
    }
  }
}

function onCanvasPanPointerDownCapture(e: PointerEvent) {
  if (!canvasPanMode.value || !pdfBytes.value) return
  if (e.button !== 0) return
  if (awaitingClickToPlace.value) return
  const t = e.target as HTMLElement
  if (t.closest('.overlay-root')) return
  if (t.closest('.canvas-float-taskbar')) return
  if (!canvasRegionRef.value) return
  stopCanvasPanInertia()
  panVelX = 0
  panVelY = 0
  canvasPanSession = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
  }
  canvasPanning.value = false
  window.addEventListener('pointermove', onCanvasPanPointerMove)
  window.addEventListener('pointerup', onCanvasPanPointerUp)
  window.addEventListener('pointercancel', onCanvasPanPointerUp)
}

function toggleCanvasPanMode() {
  canvasPanMode.value = !canvasPanMode.value
  if (!canvasPanMode.value) cleanupCanvasPanSession()
}

/** Preview zoom (CSS `zoom`); pinch / Ctrl+wheel adjust. */
const zoom = ref(1)
const zoomPercent = computed(() => Math.round(zoom.value * 100))

const isElectron = computed(
  () => typeof window !== 'undefined' && !!window.electronAPI?.isElectron
)

/** Avoid autosave while hydrating from disk. */
const hydratingFromStorage = ref(false)

let persistTimer: ReturnType<typeof setTimeout> | null = null

/** Undo/redo for canvas overlay instances only. */
const UNDO_MAX = 200
const undoStack = ref<OverlayInstance[][]>([])
const redoStack = ref<OverlayInstance[][]>([])
let historySuspended = false

function cloneOverlays(list: OverlayInstance[]): OverlayInstance[] {
  return list.map((o) => ({ ...o }))
}

function pushUndoSnapshot() {
  if (historySuspended) return
  undoStack.value.push(cloneOverlays(overlays.value))
  if (undoStack.value.length > UNDO_MAX) undoStack.value.shift()
  redoStack.value = []
}

function undoOverlays() {
  if (undoStack.value.length === 0) return
  historySuspended = true
  redoStack.value.push(cloneOverlays(overlays.value))
  overlays.value = undoStack.value.pop()!
  if (activeOverlayId.value && !overlays.value.some((o) => o.id === activeOverlayId.value)) {
    activeOverlayId.value = null
  }
  historySuspended = false
}

function redoOverlays() {
  if (redoStack.value.length === 0) return
  historySuspended = true
  undoStack.value.push(cloneOverlays(overlays.value))
  overlays.value = redoStack.value.pop()!
  historySuspended = false
}

function clearHistoryStacks() {
  undoStack.value = []
  redoStack.value = []
}

/** Save PDF confirmation (before native save dialog). */
const saveModalOpen = ref(false)
const saveSuggestedName = ref('document-signed.pdf')
const pendingSaveBytes = ref<Uint8Array | null>(null)

/** Right-click delete on canvas overlay. */
const canvasCtxMenuOpen = ref(false)
const canvasCtxMenuX = ref(0)
const canvasCtxMenuY = ref(0)
const canvasCtxOverlayId = ref<string | null>(null)

const canvasCtxMenuStyle = computed(() => {
  const pad = 8
  const mw = 200
  const mh = 48
  let x = canvasCtxMenuX.value
  let y = canvasCtxMenuY.value
  if (typeof window !== 'undefined') {
    x = Math.min(Math.max(pad, x), window.innerWidth - mw - pad)
    y = Math.min(Math.max(pad, y), window.innerHeight - mh - pad)
  }
  return { left: `${x}px`, top: `${y}px` }
})

/** True after the user highlights a thumbnail and arms insert; then wait for one PDF click. */
const awaitingClickToPlace = ref(false)

watch(awaitingClickToPlace, (armed) => {
  if (armed) cleanupCanvasPanSession()
})

/** Per-page PDF size in points (index 0 = page 1). */
const pageSizesPt = ref<{ w: number; h: number }[]>([])
/** Active page dimensions for stamping / overlay. */
const pageSizePt = ref({ w: 0, h: 0 })

const pageSheetRefs = ref<Record<number, HTMLElement | null>>({})
const pageCanvasRefs = ref<Record<number, HTMLCanvasElement | null>>({})

type DragMode = 'idle' | 'move' | 'rotate' | 'resize'
const dragMode = ref<DragMode>('idle')
const dragStart = ref({
  mx: 0,
  my: 0,
  cx: 0,
  cy: 0,
  w: 0,
  h: 0,
  rot: 0,
  dist: 0,
  angle: 0,
  resizeCorner: 'se' as 'nw' | 'ne' | 'sw' | 'se',
  overlayId: '',
  pageNum: 1,
})

let pdfDocProxy: import('pdfjs-dist').PDFDocumentProxy | null = null
let renderAbort = false


const pageNumbers = computed(() =>
  Array.from({ length: pageCount.value }, (_, i) => i + 1)
)

watch(pageCount, (n) => {
  if (pageIndex.value > n) pageIndex.value = n
  if (pageIndex.value < 1) pageIndex.value = 1
})


watchEffect((onCleanup) => {
  const el = pageSheetRefs.value[pageIndex.value]
  if (!el) return
  const ro = new ResizeObserver(() => {
    if (dragMode.value === 'idle') clampAllOverlays()
  })
  ro.observe(el)
  onCleanup(() => ro.disconnect())
})

let canvasRegionEl: HTMLElement | null = null

onUnmounted(() => {
  cleanupCanvasPanSession()
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  if (penEditToastTimer) {
    clearTimeout(penEditToastTimer)
    penEditToastTimer = null
  }
  if (canvasRegionEl) {
    canvasRegionEl.removeEventListener('wheel', onCanvasWheelZoom)
    canvasRegionEl.removeEventListener('touchstart', onPinchTouchStart)
    canvasRegionEl.removeEventListener('touchmove', onPinchTouchMove)
    canvasRegionEl.removeEventListener('touchend', onPinchTouchEnd)
    canvasRegionEl.removeEventListener('touchcancel', onPinchTouchEnd)
    canvasRegionEl = null
  }
  for (const q of quickImages.value) URL.revokeObjectURL(q.previewUrl)
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
  window.removeEventListener('keydown', onThumbCtxEscape)
  window.removeEventListener('keydown', onUndoRedoKeydown)
  renderAbort = true
  void pdfDocProxy?.destroy()
})

function activeCanvas(): HTMLCanvasElement | null {
  return pageCanvasRefs.value[pageIndex.value] ?? null
}

function activePageSheet(): HTMLElement | null {
  return pageSheetRefs.value[pageIndex.value] ?? null
}

function stageCoords(e: PointerEvent | { clientX: number; clientY: number }) {
  const el = activePageSheet()
  if (!el) return { x: 0, y: 0 }
  const r = el.getBoundingClientRect()
  const cw = el.clientWidth
  const ch = el.clientHeight
  if (r.width <= 0 || r.height <= 0 || cw <= 0 || ch <= 0) {
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  return {
    x: ((e.clientX - r.left) / r.width) * cw,
    y: ((e.clientY - r.top) / r.height) * ch,
  }
}

function stageCoordsForPage(
  pageNum: number,
  e: PointerEvent | { clientX: number; clientY: number }
) {
  const el = pageSheetRefs.value[pageNum]
  if (!el) return { x: 0, y: 0 }
  const r = el.getBoundingClientRect()
  const cw = el.clientWidth
  const ch = el.clientHeight
  if (r.width <= 0 || r.height <= 0 || cw <= 0 || ch <= 0) {
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  return {
    x: ((e.clientX - r.left) / r.width) * cw,
    y: ((e.clientY - r.top) / r.height) * ch,
  }
}

function setPageSheetRef(pageNum: number, el: Element | null) {
  if (el) pageSheetRefs.value[pageNum] = el as HTMLElement
  else delete pageSheetRefs.value[pageNum]
}

function setPageCanvasRef(pageNum: number, el: Element | null) {
  if (el) pageCanvasRefs.value[pageNum] = el as HTMLCanvasElement
  else delete pageCanvasRefs.value[pageNum]
}

function defaultSizeForQuickOnCanvas(q: QuickImage, canvas: HTMLCanvasElement) {
  const cw = canvas.clientWidth
  const ch = canvas.clientHeight
  if (cw <= 0 || ch <= 0 || q.w <= 0) return { w: 100, h: 100 }
  const a = q.w / q.h
  let w = cw * 0.35
  let h = w / a
  if (h > ch * 0.45) {
    h = ch * 0.45
    w = h * a
  }
  return { w, h }
}

function onTriggerImagePicker() {
  imagePickMode.value = 'primary'
  imageInputRef.value?.click()
}

function onTriggerSecondImagePicker() {
  if (quickImages.value.length >= MAX_QUICK_IMAGES) return
  imagePickMode.value = 'second'
  imageInputRef.value?.click()
}

/** Highlight thumbnail + arm one PDF click to place (or place again). */
function onQuickThumbPointerDown(id: string, e: PointerEvent) {
  if (e.button !== 0) return
  error.value = ''
  selectedQuickImageId.value = id
  if (!pdfBytes.value) {
    error.value = 'Open a PDF first.'
    return
  }
  awaitingClickToPlace.value = true
}

/** Empty drop zone / outer panel: open picker when no images. */
function onImagePanelDropClick() {
  if (quickImages.value.length === 0) {
    onTriggerImagePicker()
  }
}

function onPageSheetPlacementPointerDown(e: PointerEvent, pageNum: number) {
  if (!awaitingClickToPlace.value) return
  if (e.button !== 0) return
  const sid = selectedQuickImageId.value
  const q = sid ? quickById(sid) : null
  if (!q || q.w <= 0) {
    error.value = 'Click a thumbnail in the panel to highlight it, then click the PDF.'
    return
  }
  e.preventDefault()
  e.stopPropagation()
  pageIndex.value = pageNum
  void nextTick(() => {
    const canvas = pageCanvasRefs.value[pageNum]
    const sheet = pageSheetRefs.value[pageNum]
    if (!canvas || !sheet) return
    const r = sheet.getBoundingClientRect()
    const cw = canvas.clientWidth
    const ch = canvas.clientHeight
    if (r.width <= 0 || r.height <= 0 || cw <= 0 || ch <= 0) return
    const x = ((e.clientX - r.left) / r.width) * cw
    const y = ((e.clientY - r.top) / r.height) * ch
    const { w, h } = defaultSizeForQuickOnCanvas(q, canvas)
    const inst: OverlayInstance = {
      id: newId(),
      pageIndex: pageNum,
      imageId: q.id,
      centerX: x,
      centerY: y,
      widthPx: w,
      heightPx: h,
      rotationDeg: q.rotationDeg,
    }
    placeInstanceInBounds(inst, canvas)
    pushUndoSnapshot()
    overlays.value = [...overlays.value, inst]
    activeOverlayId.value = inst.id
    awaitingClickToPlace.value = false
  })
}

function clamp01(n: number) {
  return Math.min(1, Math.max(0, n))
}

function placeInstanceInBounds(inst: OverlayInstance, canvas: HTMLCanvasElement) {
  const cw = canvas.clientWidth
  const ch = canvas.clientHeight
  if (cw <= 0 || ch <= 0) return
  const hw = inst.widthPx / 2
  const hh = inst.heightPx / 2
  const r = (inst.rotationDeg * Math.PI) / 180
  const dx = Math.abs(hw * Math.cos(r)) + Math.abs(hh * Math.sin(r))
  const dy = Math.abs(hw * Math.sin(r)) + Math.abs(hh * Math.cos(r))
  inst.centerX = Math.min(Math.max(inst.centerX, dx), cw - dx)
  inst.centerY = Math.min(Math.max(inst.centerY, dy), ch - dy)
}

function clampAllOverlays() {
  for (const inst of overlays.value) {
    const canvas = pageCanvasRefs.value[inst.pageIndex]
    if (canvas) placeInstanceInBounds(inst, canvas)
  }
}

function schedulePersistOverlay() {
  if (hydratingFromStorage.value || !isElectron.value) return
  if (awaitingClickToPlace.value || !imagePlacedOnCanvas.value) return
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    persistTimer = null
    void persistOverlayToDisk()
  }, 450)
}

async function persistOverlayToDisk() {
  if (awaitingClickToPlace.value || overlays.value.length === 0) return
  if (!window.electronAPI?.writeOverlay || quickImages.value.length === 0) return
  const imagesPayload: Array<{ fileName: string; bytes: Uint8Array }> = []
  const stateImages: OverlayPersistStateV2['images'] = []
  for (const q of quickImages.value) {
    const ext = (q.name.match(/\.(\w+)$/i)?.[1] ?? 'png').toLowerCase()
    const fname = `overlay-${q.id}.${ext}`
    const buf = new Uint8Array(await q.file.arrayBuffer())
    imagesPayload.push({ fileName: fname, bytes: buf })
    stateImages.push({
      key: q.id,
      file: fname,
      imageName: q.name,
      imageExt: ext,
      mime: q.file.type || 'image/png',
      rotationDeg: q.rotationDeg,
    })
  }
  const instances: OverlayPersistStateV2['instances'] = []
  for (const inst of overlays.value) {
    const canvas = pageCanvasRefs.value[inst.pageIndex]
    if (!canvas) continue
    const cw = canvas.clientWidth
    const ch = canvas.clientHeight
    if (cw <= 0 || ch <= 0) continue
    instances.push({
      imageKey: inst.imageId,
      pageIndex: inst.pageIndex - 1,
      normCx: inst.centerX / cw,
      normCy: inst.centerY / ch,
      normW: inst.widthPx / cw,
      normH: inst.heightPx / ch,
      rotationDeg: inst.rotationDeg,
    })
  }
  const state: OverlayPersistStateV2 = {
    version: 2,
    images: stateImages,
    instances,
  }
  await writeOverlayToApp({ state, images: imagesPayload })
}

async function hydrateQuickImageFromBuffer(
  meta: OverlayPersistStateV2['images'][0],
  ab: ArrayBuffer
): Promise<QuickImage> {
  const file = new File([ab], meta.imageName, { type: meta.mime || 'image/png' })
  const previewUrl = URL.createObjectURL(file)
  const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => reject(new Error('bad image'))
    img.src = previewUrl
  })
  return {
    id: meta.key,
    file,
    name: meta.imageName,
    previewUrl,
    w: dims.w,
    h: dims.h,
    rotationDeg: meta.rotationDeg,
  }
}

async function loadOverlayFromAppStorage() {
  if (!window.electronAPI?.readOverlay) return
  awaitingClickToPlace.value = false
  overlays.value = []
  hydratingFromStorage.value = true
  try {
    const { image, state, imageBuffers } = await readOverlayFromApp()
    if (!state) return

    if (state.version === 2 && imageBuffers && Array.isArray(state.images)) {
      const list: QuickImage[] = []
      for (const meta of state.images) {
        const ab = imageBuffers[meta.file]
        if (!ab) continue
        try {
          list.push(await hydrateQuickImageFromBuffer(meta, ab))
        } catch {
          /* skip bad entry */
        }
      }
      if (list.length === 0) return
      quickImages.value = list
      selectedQuickImageId.value = list[0]!.id
      overlays.value = []
      clearHistoryStacks()
      return
    }

    if (state.version !== 1 || !image) return
    const st = state as OverlayPersistState
    const mime = st.mime || 'image/png'
    const file = new File([image], st.imageName || 'signature.png', { type: mime })
    const id = newId()
    const previewUrl = URL.createObjectURL(file)
    const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
      img.onerror = () => reject(new Error('bad image'))
      img.src = previewUrl
    })
    quickImages.value = [
      {
        id,
        file,
        name: file.name,
        previewUrl,
        w: dims.w,
        h: dims.h,
        rotationDeg: st.rotationDeg,
      },
    ]
    selectedQuickImageId.value = id
    overlays.value = []
    clearHistoryStacks()
  } finally {
    hydratingFromStorage.value = false
  }
}

async function clearOverlayImage() {
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  error.value = ''
  awaitingClickToPlace.value = false
  overlays.value = []
  activeOverlayId.value = null
  selectedQuickImageId.value = null
  for (const q of quickImages.value) URL.revokeObjectURL(q.previewUrl)
  quickImages.value = []
  clearHistoryStacks()
  await clearOverlayAppStorage()
}

function removeQuickImage(id: string) {
  const idx = quickImages.value.findIndex((q) => q.id === id)
  if (idx < 0) return
  const [removed] = quickImages.value.splice(idx, 1)
  URL.revokeObjectURL(removed.previewUrl)
  overlays.value = overlays.value.filter((o) => o.imageId !== id)
  if (selectedQuickImageId.value === id) {
    selectedQuickImageId.value = quickImages.value[0]?.id ?? null
  }
  awaitingClickToPlace.value = false
  if (quickImages.value.length === 0) activeOverlayId.value = null
}

async function onPdfPicked(files: FileList | null) {
  const f = files?.[0]
  error.value = ''
  successPath.value = ''
  if (!f) return
  if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
    error.value = 'Please choose a PDF file.'
    return
  }
  pdfFile.value = f
  pdfName.value = f.name
  const buf = await f.arrayBuffer()
  pdfBytes.value = buf
  try {
    const n = await getPdfPageCount(buf)
    pageCount.value = Math.max(1, n)
    pageIndex.value = 1
  } catch {
    error.value = 'Could not read that PDF.'
    pdfBytes.value = null
    pdfFile.value = null
    pdfName.value = ''
  }
}

function onPdfDrop(e: DragEvent) {
  e.preventDefault()
  onPdfPicked(e.dataTransfer?.files ?? null)
}

async function addQuickImageFromFile(f: File) {
  const id = newId()
  const previewUrl = URL.createObjectURL(f)
  const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => reject(new Error('bad image'))
    img.src = previewUrl
  })
  quickImages.value.push({
    id,
    file: f,
    name: f.name,
    previewUrl,
    w: dims.w,
    h: dims.h,
    rotationDeg: 0,
  })
  selectedQuickImageId.value = id
}

async function replaceQuickImageAt(id: string, f: File) {
  const idx = quickImages.value.findIndex((q) => q.id === id)
  if (idx < 0) return
  const old = quickImages.value[idx]!
  URL.revokeObjectURL(old.previewUrl)
  const previewUrl = URL.createObjectURL(f)
  const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => reject(new Error('bad image'))
    img.src = previewUrl
  })
  quickImages.value[idx] = {
    id: old.id,
    file: f,
    name: f.name,
    previewUrl,
    w: dims.w,
    h: dims.h,
    rotationDeg: old.rotationDeg,
  }
  overlays.value = overlays.value.filter((o) => o.imageId !== id)
}

async function onImagePicked(files: FileList | null) {
  const f = files?.[0]
  error.value = ''
  successPath.value = ''
  if (!f) return
  if (!f.type.startsWith('image/')) {
    error.value = 'Please choose an image (PNG with transparency works best).'
    return
  }
  awaitingClickToPlace.value = false
  if (imagePickMode.value === 'second') {
    if (quickImages.value.length >= MAX_QUICK_IMAGES) return
    await addQuickImageFromFile(f)
    imagePickMode.value = 'primary'
    return
  }
  if (quickImages.value.length === 0) {
    await addQuickImageFromFile(f)
    return
  }
  const sid = selectedQuickImageId.value ?? quickImages.value[0]!.id
  await replaceQuickImageAt(sid, f)
}

async function onImageDrop(e: DragEvent) {
  e.preventDefault()
  const f = e.dataTransfer?.files?.[0]
  if (!f || !f.type.startsWith('image/')) return
  error.value = ''
  successPath.value = ''
  imagePickMode.value = 'primary'
  awaitingClickToPlace.value = false
  if (quickImages.value.length === 0) {
    await addQuickImageFromFile(f)
  } else {
    const sid = selectedQuickImageId.value ?? quickImages.value[0]!.id
    await replaceQuickImageAt(sid, f)
  }
}

async function loadPdfDocument() {
  renderAbort = true
  void pdfDocProxy?.destroy()
  pdfDocProxy = null
  pageSizePt.value = { w: 0, h: 0 }
  pageSizesPt.value = []

  const buf = pdfBytes.value
  if (!buf) return

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) })
  pdfDocProxy = await loadingTask.promise
}

async function renderAllPdfPages() {
  if (!pdfDocProxy) return
  renderAbort = false
  const n = pageCount.value
  pageSizesPt.value = new Array(n)

  await nextTick()
  await nextTick()
  await new Promise<void>((r) => requestAnimationFrame(() => r()))

  for (let p = 1; p <= n; p++) {
    if (renderAbort) return
    let canvas = pageCanvasRefs.value[p]
    if (!canvas) {
      await nextTick()
      canvas = pageCanvasRefs.value[p]
    }
    if (!canvas) continue

    const page = await pdfDocProxy.getPage(p)
    const base = page.getViewport({ scale: 1 })
    pageSizesPt.value[p - 1] = { w: base.width, h: base.height }

    const viewport = page.getViewport({ scale: RENDER_SCALE })
    canvas.width = viewport.width
    canvas.height = viewport.height

    const ctx = canvas.getContext('2d')
    if (!ctx) continue

    const task = page.render({ canvasContext: ctx, viewport })
    await task.promise
  }

  syncActivePageSize()
  await nextTick()
  requestAnimationFrame(() => {
    if (awaitingClickToPlace.value) return
    clampAllOverlays()
  })
}

function syncActivePageSize() {
  const idx = pageIndex.value - 1
  const s = pageSizesPt.value[idx]
  if (s) pageSizePt.value = { ...s }
}

watch(pdfBytes, async (buf) => {
  if (!buf) {
    renderAbort = true
    void pdfDocProxy?.destroy()
    pdfDocProxy = null
    pageCanvasRefs.value = {}
    pageSheetRefs.value = {}
    zoom.value = 1
    awaitingClickToPlace.value = false
    overlays.value = []
    clearHistoryStacks()
    return
  }
  overlays.value = []
  clearHistoryStacks()
  awaitingClickToPlace.value = false
  zoom.value = 1
  await nextTick()
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
  try {
    await loadPdfDocument()
    await nextTick()
    await renderAllPdfPages()
  } catch {
    error.value = 'Could not render PDF preview.'
  }
})

watch(pageIndex, () => {
  syncActivePageSize()
  nextTick(() => {
    if (!awaitingClickToPlace.value) clampAllOverlays()
    const el = pageSheetRefs.value[pageIndex.value]
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
})

watch([pageSizePt, quickImages], () => {
  nextTick(() => {
    if (awaitingClickToPlace.value) return
    if (!imagePlacedOnCanvas.value) return
    clampAllOverlays()
  })
})

watch(
  [overlays, quickImages],
  () => {
    schedulePersistOverlay()
  },
  { deep: true }
)

function bindWindowDrag() {
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp, { once: true })
  window.addEventListener('pointercancel', onWindowPointerUp, { once: true })
}

function onWindowPointerMove(e: PointerEvent) {
  if (dragMode.value === 'idle') return
  const inst = overlays.value.find((o) => o.id === dragStart.value.overlayId)
  if (!inst) return
  const pageNum = dragStart.value.pageNum
  const p = stageCoordsForPage(pageNum, e)
  const canvas = pageCanvasRefs.value[pageNum]
  if (!canvas) return
  const cw = canvas.clientWidth
  const ch = canvas.clientHeight
  const rot = (inst.rotationDeg * Math.PI) / 180

  if (dragMode.value === 'move') {
    const dx = p.x - dragStart.value.mx
    const dy = p.y - dragStart.value.my
    let nx = dragStart.value.cx + dx
    let ny = dragStart.value.cy + dy
    const w = inst.widthPx
    const h = inst.heightPx
    const dxb = Math.abs((w / 2) * Math.cos(rot)) + Math.abs((h / 2) * Math.sin(rot))
    const dyb = Math.abs((w / 2) * Math.sin(rot)) + Math.abs((h / 2) * Math.cos(rot))
    nx = Math.min(Math.max(nx, dxb), cw - dxb)
    ny = Math.min(Math.max(ny, dyb), ch - dyb)
    inst.centerX = nx
    inst.centerY = ny
    return
  }

  if (dragMode.value === 'rotate') {
    const cx = inst.centerX
    const cy = inst.centerY
    const cur = Math.atan2(p.y - cy, p.x - cx)
    inst.rotationDeg =
      dragStart.value.rot + ((cur - dragStart.value.angle) * 180) / Math.PI
    placeInstanceInBounds(inst, canvas)
    return
  }

  if (dragMode.value === 'resize') {
    const cx = inst.centerX
    const cy = inst.centerY
    const d1 = Math.hypot(p.x - cx, p.y - cy)
    const scale = Math.max(0.06, Math.min(24, d1 / Math.max(dragStart.value.dist, 0.5)))
    const nw = Math.max(24, Math.min(cw * 2.5, dragStart.value.w * scale))
    const nh = nw / aspectForInstance(inst)
    inst.widthPx = nw
    inst.heightPx = nh
    placeInstanceInBounds(inst, canvas)
  }
}

function onWindowPointerUp() {
  releaseDragPointerCapture()
  dragMode.value = 'idle'
  window.removeEventListener('pointermove', onWindowPointerMove)
}

function onOverlayBodyPointerDown(e: PointerEvent, instId: string) {
  const inst = overlays.value.find((o) => o.id === instId)
  if (!inst) return
  e.preventDefault()
  e.stopPropagation()
  pushUndoSnapshot()
  takeDragPointerCapture(e)
  activeOverlayId.value = instId
  pageIndex.value = inst.pageIndex
  const p = stageCoordsForPage(inst.pageIndex, e)
  dragMode.value = 'move'
  dragStart.value = {
    ...dragStart.value,
    overlayId: instId,
    pageNum: inst.pageIndex,
    mx: p.x,
    my: p.y,
    cx: inst.centerX,
    cy: inst.centerY,
  }
  bindWindowDrag()
}

function onRotatePointerDown(e: PointerEvent, instId: string) {
  const inst = overlays.value.find((o) => o.id === instId)
  if (!inst) return
  e.preventDefault()
  e.stopPropagation()
  pushUndoSnapshot()
  takeDragPointerCapture(e)
  const p = stageCoordsForPage(inst.pageIndex, e)
  const cx = inst.centerX
  const cy = inst.centerY
  dragMode.value = 'rotate'
  dragStart.value = {
    ...dragStart.value,
    overlayId: instId,
    pageNum: inst.pageIndex,
    angle: Math.atan2(p.y - cy, p.x - cx),
    rot: inst.rotationDeg,
  }
  bindWindowDrag()
}

function onResizePointerDown(
  e: PointerEvent,
  instId: string,
  corner: 'nw' | 'ne' | 'sw' | 'se'
) {
  const inst = overlays.value.find((o) => o.id === instId)
  if (!inst) return
  e.preventDefault()
  e.stopPropagation()
  pushUndoSnapshot()
  takeDragPointerCapture(e)
  const p = stageCoordsForPage(inst.pageIndex, e)
  const cx = inst.centerX
  const cy = inst.centerY
  const d0 = Math.hypot(p.x - cx, p.y - cy)
  dragMode.value = 'resize'
  dragStart.value = {
    ...dragStart.value,
    overlayId: instId,
    pageNum: inst.pageIndex,
    dist: d0,
    w: inst.widthPx,
    h: inst.heightPx,
    resizeCorner: corner,
  }
  bindWindowDrag()
}

async function buildPdf() {
  error.value = ''
  successPath.value = ''
  if (!pdfBytes.value || quickImages.value.length === 0) {
    error.value = 'Add a PDF and an image first.'
    return
  }
  if (awaitingClickToPlace.value) {
    error.value = 'Click the PDF to finish placing the image, or click a thumbnail again to cancel arming.'
    return
  }
  if (overlays.value.length === 0) {
    error.value =
      'Highlight a thumbnail in the sidebar, then click the PDF to place the image.'
    return
  }
  busy.value = true
  try {
    const ops: StampOverlayOp[] = []
    for (const inst of overlays.value) {
      const q = quickById(inst.imageId)
      if (!q) continue
      const canvas = pageCanvasRefs.value[inst.pageIndex]
      const pw = pageSizesPt.value[inst.pageIndex - 1]?.w
      const ph = pageSizesPt.value[inst.pageIndex - 1]?.h
      if (!canvas || !pw || !ph || pw <= 0 || ph <= 0) continue
      const cw = canvas.clientWidth
      const ch = canvas.clientHeight
      const imgBuf = new Uint8Array(await q.file.arrayBuffer())
      const { cxPdf, cyPdfFromBottom, wPt, hPt } = displayRectToPdf(
        inst.centerX,
        inst.centerY,
        inst.widthPx,
        inst.heightPx,
        cw,
        ch,
        pw,
        ph
      )
      ops.push({
        imageId: inst.imageId,
        imageBytes: imgBuf,
        pageIndex: inst.pageIndex - 1,
        centerXPdf: cxPdf,
        centerYPdfFromBottom: cyPdfFromBottom,
        widthPt: wPt,
        heightPt: hPt,
        rotationDeg: inst.rotationDeg,
      })
    }
    if (ops.length === 0) {
      error.value = 'Preview is not ready.'
      return
    }
    const out = await stampPdfWithOverlays(pdfBytes.value, ops)
    const base = pdfName.value.replace(/\.pdf$/i, '') || 'document'
    pendingSaveBytes.value = new Uint8Array(out)
    saveSuggestedName.value = `${base}-signed.pdf`
    saveModalOpen.value = true
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Something went wrong.'
  } finally {
    busy.value = false
  }
}

function onSaveModalCancel() {
  saveModalOpen.value = false
  pendingSaveBytes.value = null
}

async function onSaveModalOk() {
  if (!pendingSaveBytes.value) return
  const bytes = pendingSaveBytes.value
  const name = saveSuggestedName.value.trim() || 'document-signed.pdf'
  saveModalOpen.value = false
  pendingSaveBytes.value = null
  try {
    const saved = await savePdfFile(bytes, name, { saveMode: 'ok' })
    successPath.value = typeof saved === 'string' ? saved : 'Saved.'
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Something went wrong.'
  }
}

async function onSaveModalRename() {
  if (!pendingSaveBytes.value) return
  const bytes = pendingSaveBytes.value
  const name = saveSuggestedName.value.trim() || 'document-signed.pdf'
  saveModalOpen.value = false
  pendingSaveBytes.value = null
  try {
    const saved = await savePdfFile(bytes, name, { saveMode: 'rename' })
    successPath.value = typeof saved === 'string' ? saved : 'Saved.'
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Something went wrong.'
  }
}

function onOverlayCanvasContextMenu(e: MouseEvent, instId: string) {
  e.preventDefault()
  e.stopPropagation()
  activeOverlayId.value = instId
  canvasCtxOverlayId.value = instId
  canvasCtxMenuX.value = e.clientX
  canvasCtxMenuY.value = e.clientY
  canvasCtxMenuOpen.value = true
}

function closeCanvasCtxMenu() {
  canvasCtxMenuOpen.value = false
  canvasCtxOverlayId.value = null
}

function deleteOverlayCanvasInstance() {
  const id = canvasCtxOverlayId.value
  if (!id) {
    closeCanvasCtxMenu()
    return
  }
  pushUndoSnapshot()
  overlays.value = overlays.value.filter((o) => o.id !== id)
  if (activeOverlayId.value === id) activeOverlayId.value = null
  closeCanvasCtxMenu()
}

function onUndoRedoKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (saveModalOpen.value) {
      e.preventDefault()
      onSaveModalCancel()
      return
    }
    if (canvasCtxMenuOpen.value) {
      e.preventDefault()
      closeCanvasCtxMenu()
      return
    }
  }
  const t = e.target as HTMLElement
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return
  if (saveModalOpen.value) return
  if (thumbCtxMenuOpen.value || canvasCtxMenuOpen.value) return
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
    e.preventDefault()
    undoOverlays()
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'z' && e.shiftKey) {
    e.preventDefault()
    redoOverlays()
  } else if (e.ctrlKey && e.key === 'y') {
    e.preventDefault()
    redoOverlays()
  } else if (e.metaKey && e.key === 'y') {
    e.preventDefault()
    redoOverlays()
  }
}

const pdfInputRef = ref<HTMLInputElement | null>(null)
const imageInputRef = ref<HTMLInputElement | null>(null)
const canvasRegionRef = ref<HTMLElement | null>(null)

/** Right-click menu on sidebar preview: rotate overlay by ±90°. */
const thumbCtxMenuOpen = ref(false)
const thumbCtxMenuX = ref(0)
const thumbCtxMenuY = ref(0)

const thumbCtxMenuStyle = computed(() => {
  const pad = 8
  const mw = 200
  const mh = 220
  let x = thumbCtxMenuX.value
  let y = thumbCtxMenuY.value
  if (typeof window !== 'undefined') {
    x = Math.min(Math.max(pad, x), window.innerWidth - mw - pad)
    y = Math.min(Math.max(pad, y), window.innerHeight - mh - pad)
  }
  return { left: `${x}px`, top: `${y}px` }
})

function onImagePanelContextMenu(e: MouseEvent) {
  if (quickImages.value.length === 0) return
  e.preventDefault()
  e.stopPropagation()
  thumbCtxMenuX.value = e.clientX
  thumbCtxMenuY.value = e.clientY
  thumbCtxMenuOpen.value = true
}

function closeThumbCtxMenu() {
  thumbCtxMenuOpen.value = false
}

function rotateOverlayBy(delta: number) {
  const id = selectedQuickImageId.value
  const q = id ? quickById(id) : null
  if (!q) return
  q.rotationDeg += delta
  closeThumbCtxMenu()
}

function onCtxAddSecondImage() {
  closeThumbCtxMenu()
  onTriggerSecondImagePicker()
}

function onCtxRemoveFromQuickPanel() {
  const id = selectedQuickImageId.value
  if (!id) {
    closeThumbCtxMenu()
    return
  }
  removeQuickImage(id)
  closeThumbCtxMenu()
}

function onThumbCtxEscape(e: KeyboardEvent) {
  if (e.key === 'Escape' && thumbCtxMenuOpen.value) closeThumbCtxMenu()
}

watch(thumbCtxMenuOpen, (open) => {
  if (typeof window === 'undefined') return
  if (open) window.addEventListener('keydown', onThumbCtxEscape)
  else window.removeEventListener('keydown', onThumbCtxEscape)
})

function zoomIn() {
  zoom.value = Math.min(ZOOM_MAX, zoom.value * 1.12)
}

function zoomOut() {
  zoom.value = Math.max(ZOOM_MIN, zoom.value / 1.12)
}

function zoomReset() {
  zoom.value = 1
}

function onCanvasWheelZoom(e: WheelEvent) {
  /* Trackpad pinch in Chromium uses wheel + ctrlKey (not metaKey). */
  if (!e.ctrlKey) return
  e.preventDefault()
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
  const factor = Math.exp(-dy * 0.01)
  zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom.value * factor))
}

function touchDistance(t: TouchList) {
  if (t.length < 2) return 0
  const a = t[0]
  const b = t[1]
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}

let pinchBaseDist = 0
let pinchBaseZoom = 1

/** Pointer capture target for overlay drag / resize / rotate (transparent PNG hit-testing). */
let dragPointerCapture: { el: HTMLElement; pointerId: number } | null = null

function takeDragPointerCapture(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement
  try {
    el.setPointerCapture(e.pointerId)
    dragPointerCapture = { el, pointerId: e.pointerId }
  } catch {
    dragPointerCapture = null
  }
}

function releaseDragPointerCapture() {
  if (!dragPointerCapture) return
  try {
    dragPointerCapture.el.releasePointerCapture(dragPointerCapture.pointerId)
  } catch {
    /* already released */
  }
  dragPointerCapture = null
}

function onPinchTouchStart(e: TouchEvent) {
  if (e.touches.length === 2) {
    pinchBaseDist = touchDistance(e.touches)
    pinchBaseZoom = zoom.value
  }
}

function onPinchTouchMove(e: TouchEvent) {
  if (e.touches.length !== 2 || pinchBaseDist <= 0) return
  e.preventDefault()
  const d = touchDistance(e.touches)
  if (d <= 0) return
  zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pinchBaseZoom * (d / pinchBaseDist)))
}

function onPinchTouchEnd(e: TouchEvent) {
  if (e.touches.length < 2) pinchBaseDist = 0
}

onMounted(() => {
  window.addEventListener('keydown', onUndoRedoKeydown)
  void loadOverlayFromAppStorage()
  void nextTick(() => {
    canvasRegionEl = canvasRegionRef.value
    if (!canvasRegionEl) return
    canvasRegionEl.addEventListener('wheel', onCanvasWheelZoom, { passive: false })
    canvasRegionEl.addEventListener('touchstart', onPinchTouchStart, { passive: true })
    canvasRegionEl.addEventListener('touchmove', onPinchTouchMove, { passive: false })
    canvasRegionEl.addEventListener('touchend', onPinchTouchEnd)
    canvasRegionEl.addEventListener('touchcancel', onPinchTouchEnd)
  })
})
</script>

<template>
  <div class="word-shell">
    <div class="main-work">
      <div class="main-column">
        <div
          ref="canvasRegionRef"
          class="canvas-region"
          :class="{
            'cursor-placement-mode': !!pdfBytes && awaitingClickToPlace,
            'cursor-pan-mode': canvasPanMode && !!pdfBytes && !awaitingClickToPlace,
            'cursor-pan-grabbing': canvasPanning && !!pdfBytes,
          }"
          @dragover.prevent
          @drop="onPdfDrop"
          @pointerdown.capture="onCanvasPanPointerDownCapture"
        >
          <div
            v-if="pdfBytes"
            class="canvas-float-taskbar"
            role="toolbar"
            aria-label="Canvas tools"
          >
            <button
              type="button"
              class="canvas-float-btn canvas-float-btn-quill"
              :class="{ 'canvas-float-btn--active': penEditMode }"
              :aria-pressed="penEditMode"
              :title="penEditMode ? 'Edit mode on' : 'Edit mode off'"
              @click="togglePenEditMode"
            >
              <span class="canvas-float-btn-ico" aria-hidden="true">
                <!-- Feather quill + nib (feather + pen metaphor) -->
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z" />
                  <line x1="16" y1="8" x2="2" y2="22" />
                  <line x1="17.5" y1="15" x2="9" y2="15" />
                  <path d="M2 22l3-3" />
                </svg>
              </span>
              <span class="visually-hidden">Pen (feather) edit mode</span>
            </button>
            <button
              type="button"
              class="canvas-float-btn canvas-float-btn-hand"
              :class="{ 'canvas-float-btn--active': canvasPanMode }"
              :aria-pressed="canvasPanMode"
              :title="canvasPanMode ? 'Pan mode: drag to scroll' : 'Select mode (click pages)'"
              @click="toggleCanvasPanMode"
            >
              <span class="canvas-float-btn-ico" aria-hidden="true">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
                  <path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2" />
                  <path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v8" />
                  <path
                    d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-2.2-4-5"
                  />
                </svg>
              </span>
              <span class="visually-hidden">Pan / scroll mode</span>
            </button>
          </div>

          <div
            v-if="!pdfBytes"
            class="empty-canvas"
            role="button"
            tabindex="0"
            aria-label="Open a PDF file"
            @click="pdfInputRef?.click()"
            @keydown.enter.prevent="pdfInputRef?.click()"
            @keydown.space.prevent="pdfInputRef?.click()"
          >
            <p class="empty-title">Open a PDF</p>
            <p class="empty-hint">Click or drop a file here, or use the tray below.</p>
          </div>

          <div v-else class="page-zoom-wrap" :style="{ zoom: zoom }">
            <div class="page-stack">
        <div
          v-for="p in pageNumbers"
          :key="p"
          class="page-sheet"
          :class="{ active: p === pageIndex }"
          :ref="(el) => setPageSheetRef(p, el)"
          @click="pageIndex = p"
          @pointerdown.capture="onPageSheetPlacementPointerDown($event, p)"
        >
          <canvas
            class="page-canvas"
            :ref="(el) => setPageCanvasRef(p, el)"
          />

          <div
            v-for="inst in overlaysOnPage(p)"
            v-show="pageSizesPt[p - 1]?.w > 0 && previewUrlFor(inst)"
            :key="inst.id"
            class="overlay-root"
            :class="{ 'overlay-root--active': activeOverlayId === inst.id }"
            :style="{
              left: `${inst.centerX}px`,
              top: `${inst.centerY}px`,
              transform: `translate(-50%, -50%) rotate(${inst.rotationDeg}deg)`,
            }"
            @click.stop
            @contextmenu.prevent.stop="onOverlayCanvasContextMenu($event, inst.id)"
          >
            <div
              class="overlay-box"
              :style="{ width: `${inst.widthPx}px`, height: `${inst.heightPx}px` }"
            >
              <div
                class="overlay-hit"
                aria-hidden="true"
                @pointerdown="onOverlayBodyPointerDown($event, inst.id)"
              />
              <img
                :src="previewUrlFor(inst)"
                alt=""
                class="overlay-img"
                draggable="false"
              >
              <div class="selection-frame" aria-hidden="true" />

              <button
                type="button"
                class="handle handle-nw"
                aria-label="Resize"
                @pointerdown.stop="onResizePointerDown($event, inst.id, 'nw')"
              />
              <button
                type="button"
                class="handle handle-ne"
                aria-label="Resize"
                @pointerdown.stop="onResizePointerDown($event, inst.id, 'ne')"
              />
              <button
                type="button"
                class="handle handle-se"
                aria-label="Resize"
                @pointerdown.stop="onResizePointerDown($event, inst.id, 'se')"
              />
              <button
                type="button"
                class="handle handle-sw"
                aria-label="Resize"
                @pointerdown.stop="onResizePointerDown($event, inst.id, 'sw')"
              />

              <button
                type="button"
                class="handle-rotate"
                aria-label="Rotate"
                @pointerdown.stop="onRotatePointerDown($event, inst.id)"
              />
            </div>
          </div>
            </div>
            </div>
          </div>
        </div>

        <aside class="tray" role="toolbar" aria-label="Quick actions">
      <div class="tray-cluster">
        <input
          ref="pdfInputRef"
          type="file"
          class="visually-hidden"
          accept="application/pdf,.pdf"
          @change="onPdfPicked(($event.target as HTMLInputElement).files)"
        >
        <button type="button" class="tray-btn" title="Open PDF" @click="pdfInputRef?.click()">
          <span class="tray-ico ico-doc" aria-hidden="true" />
          <span class="tray-label">PDF</span>
        </button>
      </div>

      <div v-if="pdfBytes" class="tray-cluster tray-zoom" aria-label="Zoom">
        <button type="button" class="tray-btn tray-btn-icon" title="Zoom out" @click="zoomOut">
          −
        </button>
        <span class="tray-muted tray-zoom-pct">{{ zoomPercent }}%</span>
        <button type="button" class="tray-btn tray-btn-icon" title="Zoom in" @click="zoomIn">
          +
        </button>
        <button type="button" class="tray-btn tray-btn-compact" title="Reset zoom" @click="zoomReset">
          100%
        </button>
      </div>

      <div class="tray-cluster tray-grow">
        <span v-if="pdfName" class="tray-filename" :title="pdfName">{{ pdfName }}</span>
      </div>

      <div class="tray-cluster tray-end">
        <button
          type="button"
          class="tray-btn tray-btn-primary"
          :disabled="busy || saveModalOpen || !pdfBytes || quickImages.length === 0 || awaitingClickToPlace || !imagePlacedOnCanvas"
          @click="buildPdf"
        >
          {{ busy ? 'Saving…' : 'Save PDF' }}
        </button>
      </div>
        </aside>
      </div>

      <aside
        class="image-panel"
        aria-label="Overlay image"
        @dragover.prevent
        @drop="onImageDrop"
      >
        <h3 class="image-panel-title">Overlay image</h3>
        <p v-if="isElectron" class="image-panel-hint">
          Stored in app data. Click a thumbnail to highlight it, then click the PDF to place. Right-click an
          overlay on the page to delete it. Undo / redo: Ctrl+Z, Ctrl+Y (⌘ on Mac).
        </p>
        <p v-else class="image-panel-hint">
          Choose a PNG, click a thumbnail to highlight it, then click the PDF to place it.
        </p>

        <input
          ref="imageInputRef"
          type="file"
          class="visually-hidden"
          accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
          @change="onImagePicked(($event.target as HTMLInputElement).files)"
        >
        <button type="button" class="image-panel-btn" @click="onTriggerImagePicker">
          {{ quickImages.length === 0 ? 'Choose image…' : 'Replace selected…' }}
        </button>

        <div
          class="image-panel-drop"
          :class="{
            'image-panel-drop--has-preview': quickImages.length > 0,
            'image-panel-drop--placement-active': awaitingClickToPlace,
          }"
          role="region"
          aria-label="Overlay thumbnails"
          @click="onImagePanelDropClick"
          @contextmenu="onImagePanelContextMenu"
        >
          <span v-if="quickImages.length === 0" class="image-panel-drop-muted">Drop image here</span>
          <div v-else class="image-panel-thumb-row">
            <button
              v-for="q in quickImages"
              :key="q.id"
              type="button"
              class="image-panel-thumb-slot"
              :class="{
                'image-panel-thumb-slot--selected': selectedQuickImageId === q.id,
                'image-panel-thumb-slot--armed': awaitingClickToPlace && selectedQuickImageId === q.id,
              }"
              :title="q.name"
              @click.stop
              @pointerdown="onQuickThumbPointerDown(q.id, $event)"
            >
              <span class="image-panel-thumb-wrap" :style="{ transform: `rotate(${q.rotationDeg}deg)` }">
                <img :src="q.previewUrl" alt="" class="image-panel-thumb">
              </span>
            </button>
          </div>
        </div>

        <div v-if="quickImages.length > 0" class="image-panel-meta">
          <span
            v-if="selectedQuickImageId"
            class="image-panel-filename"
            :title="quickImages.find((q) => q.id === selectedQuickImageId)?.name"
          >
            {{ quickImages.find((q) => q.id === selectedQuickImageId)?.name }}
          </span>
          <span v-if="selectedQuickImageId" class="image-panel-rot">
            {{
              Math.round(quickImages.find((q) => q.id === selectedQuickImageId)?.rotationDeg ?? 0)
            }}°
          </span>
        </div>

        <button
          v-if="quickImages.length > 0"
          type="button"
          class="image-panel-clear"
          @click="clearOverlayImage"
        >
          Clear all
        </button>
      </aside>
    </div>

    <p v-if="error" class="toast-err">{{ error }}</p>
    <p v-else-if="successPath" class="toast-ok">{{ successPath }}</p>
    <p v-else-if="penEditToast" class="toast-ok toast-pen-edit">{{ penEditToast }}</p>

    <p
      v-if="pdfBytes"
      class="page-toast"
      role="status"
      aria-live="polite"
    >
      Page {{ pageIndex }}<template v-if="pageCount > 1"> of {{ pageCount }}</template>
    </p>

    <Teleport to="body">
      <div
        v-if="thumbCtxMenuOpen"
        class="thumb-ctx-backdrop"
        aria-hidden="true"
        @click="closeThumbCtxMenu"
        @contextmenu.prevent="closeThumbCtxMenu"
      />
      <ul
        v-if="thumbCtxMenuOpen"
        class="thumb-ctx-menu"
        role="menu"
        aria-label="Overlay image options"
        :style="thumbCtxMenuStyle"
        @click.stop
      >
        <li role="none">
          <button
            type="button"
            class="thumb-ctx-item"
            role="menuitem"
            @click="rotateOverlayBy(-90)"
          >
            Rotate left 90°
          </button>
        </li>
        <li role="none">
          <button
            type="button"
            class="thumb-ctx-item"
            role="menuitem"
            @click="rotateOverlayBy(90)"
          >
            Rotate right 90°
          </button>
        </li>
        <li v-if="quickImages.length < MAX_QUICK_IMAGES" role="none">
          <button
            type="button"
            class="thumb-ctx-item"
            role="menuitem"
            @click="onCtxAddSecondImage"
          >
            Add second overlay image…
          </button>
        </li>
        <li role="none">
          <button
            type="button"
            class="thumb-ctx-item"
            role="menuitem"
            @click="onCtxRemoveFromQuickPanel"
          >
            Remove from quick panel
          </button>
        </li>
      </ul>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="canvasCtxMenuOpen"
        class="canvas-ctx-backdrop"
        aria-hidden="true"
        @click="closeCanvasCtxMenu"
        @contextmenu.prevent="closeCanvasCtxMenu"
      />
      <ul
        v-if="canvasCtxMenuOpen"
        class="canvas-ctx-menu"
        role="menu"
        aria-label="Overlay on canvas"
        :style="canvasCtxMenuStyle"
        @click.stop
      >
        <li role="none">
          <button
            type="button"
            class="canvas-ctx-delete"
            role="menuitem"
            @click="deleteOverlayCanvasInstance"
          >
            Delete
          </button>
        </li>
      </ul>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="saveModalOpen"
        class="save-modal-backdrop"
        @click.self="onSaveModalCancel"
      />
      <div
        v-if="saveModalOpen"
        class="save-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-modal-title"
      >
        <h2 id="save-modal-title" class="save-modal-title">Save signed PDF</h2>
        <p class="save-modal-prompt">Save as</p>
        <input
          v-model="saveSuggestedName"
          type="text"
          class="save-modal-input"
          autocomplete="off"
          spellcheck="false"
        >
        <div class="save-modal-actions">
          <button type="button" class="save-modal-btn save-modal-btn-cancel" @click="onSaveModalCancel">
            Cancel
          </button>
          <button type="button" class="save-modal-btn save-modal-btn-rename" @click="onSaveModalRename">
            Rename…
          </button>
          <button type="button" class="save-modal-btn save-modal-btn-ok" @click="onSaveModalOk">
            OK
          </button>
        </div>
        <p class="save-modal-hint">
          OK opens the save dialog with the default folder (Documents). Rename… uses Downloads as the
          starting folder so you can pick another location.
        </p>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.word-shell {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* Microsoft Word–style chrome gray */
  background: #e7e6e6;
}

.main-work {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: row;
  align-items: stretch;
}

.main-column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.image-panel {
  width: 260px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 14px;
  background: linear-gradient(180deg, #ececec 0%, #e2e2e2 100%);
  border-left: 1px solid #c8c6c4;
  box-shadow: inset 1px 0 0 rgba(255, 255, 255, 0.6);
  overflow: auto;
}

.image-panel-title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
  color: #323130;
}

.image-panel-hint {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.35;
  color: #605e5c;
}

.image-panel-btn {
  padding: 8px 12px;
  border: 1px solid #c8ccd4;
  border-radius: 8px;
  background: #fff;
  color: #1a1d26;
  font-size: 0.85rem;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.image-panel-btn:hover {
  background: #f4f6fa;
  border-color: #a8b0c0;
}

.image-panel-drop {
  min-height: 120px;
  border: 2px dashed #c8c6c4;
  border-radius: 8px;
  background: #f8f8f8;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  overflow: hidden;
}

.image-panel-drop:focus-visible {
  outline: 2px solid #0078d4;
  outline-offset: 2px;
}

.image-panel-drop-muted {
  font-size: 0.8rem;
  color: #8a8886;
  padding: 12px;
  text-align: center;
}

.image-panel-drop--has-preview {
  overflow: visible;
  padding: 12px;
  box-sizing: border-box;
}

.image-panel-drop--placement-active {
  border: 2px solid #0078d4;
  background: #f0f6fc;
  box-shadow: 0 0 0 1px rgba(0, 120, 212, 0.12);
}

.image-panel-thumb-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  width: 100%;
  justify-content: center;
  align-items: center;
}

.image-panel-thumb-slot {
  margin: 0;
  border: 2px solid transparent;
  border-radius: 8px;
  padding: 6px;
  background: #fff;
  cursor: pointer;
  font: inherit;
}

.image-panel-thumb-slot--selected {
  border-color: #0078d4;
  box-shadow: 0 0 0 1px rgba(0, 120, 212, 0.25);
}

.image-panel-thumb-slot--armed {
  background: #e8f4fc;
}

.overlay-root--active .selection-frame {
  border-color: #0078d4;
}

.image-panel-thumb-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  transform-origin: center center;
  max-width: 100%;
  max-height: 160px;
}

.image-panel-thumb {
  max-width: 100%;
  max-height: 160px;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
}

.image-panel-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.78rem;
}

.image-panel-filename {
  color: #3a4050;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.image-panel-rot {
  font-variant-numeric: tabular-nums;
  color: #0078d4;
  font-weight: 600;
}

.image-panel-clear {
  margin-top: auto;
  padding: 6px 10px;
  font-size: 0.78rem;
  border: 1px solid #c8c6c4;
  border-radius: 6px;
  background: #fff;
  color: #605e5c;
  cursor: pointer;
}

.image-panel-clear:hover {
  background: #fde8e8;
  border-color: #c05050;
  color: #a4262c;
}

.thumb-ctx-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10040;
  background: transparent;
}

.thumb-ctx-menu {
  position: fixed;
  z-index: 10041;
  margin: 0;
  padding: 4px 0;
  min-width: 188px;
  list-style: none;
  background: #fff;
  border: 1px solid #c8c6c4;
  border-radius: 8px;
  box-shadow:
    0 4px 16px rgba(0, 0, 0, 0.12),
    0 0 1px rgba(0, 0, 0, 0.08);
}

.thumb-ctx-item {
  display: block;
  width: 100%;
  margin: 0;
  padding: 8px 14px;
  border: none;
  background: transparent;
  text-align: left;
  font-size: 0.85rem;
  color: #323130;
  cursor: pointer;
}

.thumb-ctx-item:hover,
.thumb-ctx-item:focus-visible {
  background: #f3f2f1;
  outline: none;
}

.page-zoom-wrap {
  width: 100%;
  min-height: 0;
}

.canvas-region {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: auto;
  overflow-x: hidden;
  background: #e7e6e6;
  /* Subtle vertical stripe like Office canvas */
  background-image: linear-gradient(90deg, #e4e3e3 0%, #e7e6e6 12%, #e7e6e6 88%, #e4e3e3 100%);
}

.canvas-float-taskbar {
  position: fixed;
  left: max(14px, env(safe-area-inset-left, 0px));
  top: 50%;
  transform: translateY(-50%);
  z-index: 50;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid #d2d0ce;
  box-shadow:
    0 2px 8px rgba(0, 0, 0, 0.08),
    0 8px 24px rgba(0, 0, 0, 0.06);
  pointer-events: auto;
}

.canvas-float-btn {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin: 0;
  padding: 0;
  border: 1px solid #c8c6c4;
  border-radius: 10px;
  background: #faf9f8;
  color: #323130;
  cursor: pointer;
  transition: border-color 0.15s;
}

.canvas-float-btn:hover:not(.canvas-float-btn--active) {
  background: #f3f2f1;
  border-color: #a19f9d;
}

.canvas-float-btn:focus-visible {
  outline: 2px solid #0078d4;
  outline-offset: 2px;
}

.canvas-float-btn--active {
  border: 2px solid #2e7d32;
}

.canvas-float-btn-ico {
  display: flex;
  width: 26px;
  height: 26px;
}

.canvas-float-btn-ico svg {
  width: 100%;
  height: 100%;
}

.canvas-region.cursor-placement-mode {
  cursor:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'%3E%3Ccircle cx='14' cy='14' r='12' fill='none' stroke='%230078d4' stroke-width='2' opacity='0.35'/%3E%3Cpath stroke='%230078d4' stroke-width='2.5' stroke-linecap='round' d='M14 8v12M8 14h12'/%3E%3C/svg%3E")
      14 14,
    crosshair;
}

.canvas-region.cursor-pan-mode:not(.cursor-placement-mode) .page-sheet {
  cursor: grab;
}

.canvas-region.cursor-pan-grabbing:not(.cursor-placement-mode) .page-sheet {
  cursor: grabbing;
}

.page-stack {
  max-width: 880px;
  margin: 0 auto;
  padding: 32px 24px 80px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0;
}

.page-sheet {
  position: relative;
  line-height: 0;
  margin-bottom: 28px;
  cursor: default;
  border-radius: 2px;
  transition: box-shadow 0.15s ease;
}

.page-sheet:last-child {
  margin-bottom: 0;
}

.page-sheet.active {
  box-shadow: 0 0 0 2px #0078d4;
  border-radius: 2px;
}

.page-canvas {
  display: block;
  width: 100%;
  max-width: min(100%, 816px);
  height: auto;
  background: #fff;
  border: 1px solid #d0d0d0;
  box-shadow:
    0 1px 3px rgba(0, 0, 0, 0.08),
    0 8px 24px rgba(0, 0, 0, 0.06);
}

.empty-canvas {
  min-height: 280px;
  min-width: min(100%, 560px);
  margin: 32px auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #605e5c;
  border: 2px dashed #c8c6c4;
  border-radius: 4px;
  background: #f3f2f1;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.empty-canvas:hover {
  background: #ebeae8;
  border-color: #a19f9d;
}

.empty-canvas:focus-visible {
  outline: 2px solid #0078d4;
  outline-offset: 2px;
}

.empty-title {
  margin: 0 0 8px;
  font-size: 1.1rem;
  font-weight: 600;
  color: #323130;
}

.empty-hint {
  margin: 0;
  font-size: 0.9rem;
  color: #605e5c;
}

.overlay-root {
  position: absolute;
  pointer-events: none;
}

.overlay-root .overlay-box {
  pointer-events: auto;
  position: relative;
}

.overlay-hit {
  position: absolute;
  inset: 0;
  z-index: 0;
  cursor: move;
  touch-action: none;
}

.overlay-img {
  position: relative;
  z-index: 1;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
  user-select: none;
  pointer-events: none;
  touch-action: none;
}

.overlay-root .handle,
.overlay-root .handle-rotate {
  z-index: 2;
}

.selection-frame {
  position: absolute;
  inset: 0;
  border: 1px dashed #3b7ddd;
  pointer-events: none;
  box-sizing: border-box;
}

.handle {
  position: absolute;
  width: 8px;
  height: 8px;
  margin: -4px;
  padding: 0;
  border: 1px solid #3b7ddd;
  background: #fff;
  cursor: nwse-resize;
  pointer-events: auto;
  box-sizing: border-box;
}

.handle-nw {
  left: 0;
  top: 0;
  cursor: nwse-resize;
}

.handle-ne {
  right: 0;
  top: 0;
  cursor: nesw-resize;
}

.handle-se {
  right: 0;
  bottom: 0;
  cursor: nwse-resize;
}

.handle-sw {
  left: 0;
  bottom: 0;
  cursor: nesw-resize;
}

.handle-rotate {
  position: absolute;
  left: 50%;
  top: 0;
  width: 14px;
  height: 14px;
  margin: -28px 0 0 -7px;
  padding: 0;
  border: 1px solid #3b7ddd;
  border-radius: 50%;
  background: #fff;
  cursor: grab;
  pointer-events: auto;
}

.handle-rotate:active {
  cursor: grabbing;
}

.tray {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 10px 16px;
  background: linear-gradient(180deg, #e8eaef 0%, #dfe3eb 100%);
  border-top: 1px solid #c8ccd4;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.12);
}

.tray-cluster {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tray-grow {
  flex: 1;
  min-width: 0;
}

.tray-end {
  margin-left: auto;
}

.tray-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
  min-width: 64px;
  border: 1px solid #c8ccd4;
  border-radius: 8px;
  background: #fff;
  color: #1a1d26;
  cursor: pointer;
  font-size: 0.72rem;
  font-weight: 500;
  transition: background 0.15s, border-color 0.15s;
}

.tray-btn:hover:not(:disabled) {
  background: #f4f6fa;
  border-color: #a8b0c0;
}

.tray-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tray-btn-primary {
  flex-direction: row;
  min-width: auto;
  padding: 10px 20px;
  font-size: 0.9rem;
  font-weight: 600;
  background: linear-gradient(180deg, #4a8cff 0%, #2f6fe6 100%);
  border-color: #2566d8;
  color: #fff;
}

.tray-btn-primary:hover:not(:disabled) {
  background: linear-gradient(180deg, #5a9aff 0%, #3b7fff 100%);
}

.tray-ico {
  width: 22px;
  height: 22px;
  border-radius: 4px;
  background: linear-gradient(145deg, #5b8cff, #4a7ae8);
  opacity: 0.95;
}

.tray-ico.ico-img {
  background: linear-gradient(145deg, #7c5cff, #6a4ae8);
}

.tray-label {
  line-height: 1;
}

.tray-zoom {
  gap: 6px;
}

.tray-btn-icon {
  min-width: 36px;
  padding: 6px 10px;
  font-size: 1.1rem;
  line-height: 1;
}

.tray-btn-compact {
  min-width: auto;
  padding: 6px 10px;
  font-size: 0.75rem;
}

.tray-zoom-pct {
  min-width: 44px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.page-toast {
  position: fixed;
  bottom: max(72px, calc(env(safe-area-inset-bottom, 0px) + 56px));
  right: max(16px, env(safe-area-inset-right, 0px));
  margin: 0;
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 0.82rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  z-index: 40;
  pointer-events: none;
  background: rgba(40, 42, 48, 0.9);
  color: #f3f2f1;
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.2);
  letter-spacing: 0.01em;
}

.tray-muted {
  font-size: 0.8rem;
  color: #5a5f6b;
}

.tray-filename {
  font-size: 0.8rem;
  color: #3a4050;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toast-err,
.toast-ok {
  position: fixed;
  bottom: 88px;
  left: 50%;
  transform: translateX(-50%);
  margin: 0;
  padding: 10px 18px;
  border-radius: 8px;
  font-size: 0.88rem;
  z-index: 50;
  pointer-events: none;
  max-width: 90vw;
}

.toast-err {
  background: rgba(120, 30, 40, 0.95);
  color: #ffd0d8;
}

.toast-ok {
  background: rgba(30, 90, 50, 0.95);
  color: #d8ffe8;
}

.toast-pen-edit {
  background: rgba(27, 94, 32, 0.92);
  color: #e8f5e9;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}

.canvas-ctx-backdrop {
  position: fixed;
  inset: 0;
  z-index: 299;
}

.canvas-ctx-menu {
  position: fixed;
  z-index: 300;
  margin: 0;
  padding: 4px 0;
  list-style: none;
  background: #0a0a0a;
  border: 1px solid #2a2a2a;
  border-radius: 6px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4);
}

.canvas-ctx-delete {
  display: block;
  width: 100%;
  text-align: left;
  padding: 8px 18px;
  border: none;
  background: transparent;
  color: #ff3333;
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
}

.canvas-ctx-delete:hover {
  background: #1a0808;
}

.save-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 399;
  background: rgba(0, 0, 0, 0.45);
}

.save-modal {
  position: fixed;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 400;
  width: min(440px, calc(100vw - 32px));
  padding: 20px 22px;
  background: #f3f2f1;
  border-radius: 10px;
  border: 1px solid #c8c6c4;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.28);
}

.save-modal-title {
  margin: 0 0 12px;
  font-size: 1.05rem;
  font-weight: 600;
  color: #1a1d26;
}

.save-modal-prompt {
  margin: 0 0 6px;
  font-size: 0.82rem;
  color: #605e5c;
}

.save-modal-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  font-size: 0.9rem;
  border: 1px solid #c8c6c4;
  border-radius: 6px;
  margin-bottom: 14px;
}

.save-modal-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
  align-items: center;
}

.save-modal-btn {
  padding: 8px 14px;
  font-size: 0.85rem;
  border-radius: 6px;
  cursor: pointer;
  border: 1px solid #c8c6c4;
  background: #fff;
  color: #1a1d26;
}

.save-modal-btn-cancel {
  margin-right: auto;
}

.save-modal-btn-ok {
  background: #0078d4;
  border-color: #0078d4;
  color: #fff;
}

.save-modal-btn-ok:hover {
  background: #106ebe;
}

.save-modal-hint {
  margin: 14px 0 0;
  font-size: 0.72rem;
  line-height: 1.4;
  color: #605e5c;
}
</style>
