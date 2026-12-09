import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

function offlineShell(): Plugin {
  const digest = (data: string | Uint8Array) =>
    createHash('sha256').update(data).digest('base64')
  return {
    name: 'idle-growth-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = new Map<string, string | Uint8Array>()
        for (const file of Object.values(bundle)) {
          if (!file.fileName.endsWith('.map'))
            files.set(
              file.fileName,
              file.type === 'chunk' ? file.code : file.source,
            )
        }
        for (const path of [
          'manifest.webmanifest',
          'icons/growth-192.png',
          'icons/growth-512.png',
        ])
          files.set(
            path,
            readFileSync(new URL('./public/' + path, import.meta.url)),
          )
        if (!files.has('index.html')) this.error('缺少离线入口 index.html')

        const entries = [...files.keys()]
          .sort()
          .map((name) => ['/' + name, 'sha256-' + digest(files.get(name)!)])
        const template = readFileSync(
          new URL('./pwa/worker.js', import.meta.url),
          'utf8',
        )
        const source = template.replace(
          '__PRECACHE_ENTRIES__',
          JSON.stringify(entries),
        )
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: source.replace('__REVISION__', digest(source)),
        })
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineShell()],
  // Treat compressed model bytes as an asset. A .gz URL can be decoded by
  // static servers before the service worker checks its content digest.
  build: {
    rolldownOptions: {
      output: {
        assetFileNames: (asset) =>
          asset.names.some((name) => name.endsWith('.traineddata.gz'))
            ? 'assets/ocr-[hash]/chi_sim.traineddata'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
})
