import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
const dependency = (path: string) =>
  readFileSync(new URL('./node_modules/' + path, import.meta.url))
const ocr = new Map([
  ['worker.min.js', dependency('tesseract.js/dist/worker.min.js')],
  ['tesseract-core-lstm.wasm.js', dependency('tesseract.js-core/tesseract-core-lstm.wasm.js')],
  [
    'tesseract-core-simd-lstm.wasm.js',
    dependency('tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
  ],
  [
    'chi_sim.traineddata',
    gunzipSync(dependency('@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz')),
  ],
])
const digest = createHash('sha256')
for (const [name, b] of ocr) digest.update(name).update(b)
const path = '/assets/ocr/' + digest.digest('hex').slice(0, 18)
const release = readFileSync('Start.command', 'utf8').match(/^launcher_version='([^']+)'/m)?.[1]
if (!release) throw Error('缺少启动器版本。')

function recognitionAssets(): Plugin {
  return {
    name: 'local-recognition-resources',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace('%VITE_RELEASE_VERSION%', release!)
      },
    },
    configureServer(server) {
      server.middlewares.use(path, (req, res, next) => {
        const key = req.url?.slice(1) ?? ''
        const data = ocr.get(key)
        if (!data) return next()
        res.setHeader(
          'Content-Type',
          key.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
        )
        res.end(data)
      })
    },
    generateBundle() {
      for (const [file, source] of ocr)
        this.emitFile({ type: 'asset', fileName: path.slice(1) + '/' + file, source })
    },
  }
}
export default defineConfig({
  plugins: [react(), tailwind(), recognitionAssets()],
  define: {
    'import.meta.env.VITE_OCR_ROOT': JSON.stringify(path),
    'import.meta.env.VITE_RELEASE_VERSION': JSON.stringify(release),
  },
  server: { port: 5184, host: '127.0.0.1', strictPort: true },
  preview: { port: 5185, host: '127.0.0.1', strictPort: true },
  build: {
    license: { fileName: 'THIRD-PARTY-LICENSES.md' },
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(echarts|zrender)\//.test(id)) return 'curves-engine'
        },
      },
    },
  },
})
