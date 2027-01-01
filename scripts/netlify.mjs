// Write a separate, allowlisted static deployment. Never walk the source tree
// or include browser profiles, fixtures or reports in a public upload.
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'

if (process.argv.length !== 3) throw Error('请指定一个尚不存在的输出目录。')
// Publish the exact bytes checked, even if dist is rebuilt concurrently.
const { build } = await import('./check-release.mjs')
const { files } = build
const folder = resolve(process.argv[2])
mkdirSync(folder)
function put(file, data) {
  const path = resolve(folder, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data, { flag: 'wx' })
}
for (const [path, data] of files) put(path.slice(1), data)
put('offline-entry.txt', files.get('/index.html'))
const routes = ['calculator', 'overview', 'records', 'forecast', 'guides', 'settings']
put('_redirects', routes.map((name) => '/' + name + ' /index.html 200\n').join(''))
put(
  '_headers',
  `/*
  Cache-Control: no-cache, no-transform
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Cross-Origin-Resource-Policy: same-origin
  Referrer-Policy: no-referrer
/assets/*
  Cache-Control: public, max-age=31536000, immutable, no-transform
/sw.js
  Service-Worker-Allowed: /
/offline-entry.txt
  Content-Type: text/plain; charset=utf-8
`,
)
