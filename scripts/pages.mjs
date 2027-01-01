import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

if (!process.argv.includes('--pages')) throw Error('请运行 npm run build:pages。')
const { build } = await import('./check-release.mjs')
const entry = build.files.get('/index.html')
function write(path, bytes) {
  writeFileSync(join('dist-pages', path), bytes, { flag: 'wx' })
}
for (const route of ['calculator', 'overview', 'records', 'forecast', 'guides', 'settings']) {
  mkdirSync(join('dist-pages', route))
  write(route + '/index.html', entry)
}
write('offline-entry.txt', entry)
write('.nojekyll', '')
