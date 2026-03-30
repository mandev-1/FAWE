import * as pdfjs from 'pdfjs-dist'
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

export default defineNuxtPlugin({
  name: 'pdfjs-worker',
  setup() {
    if (import.meta.server) return
    pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker
  },
})
