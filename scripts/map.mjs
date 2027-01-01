import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript'

const read = (name) => readFileSync(name, 'utf8')
const check = process.argv.includes('--check')
function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => posix.join(d.parentPath.replaceAll('\\', '/'), d.name))
}
const code = [...files('src'), ...files('styles'), ...files('scripts'), ...files('e2e')].filter(
  (file) => /\.(?:mjs|js|json|ts|tsx|css)$/.test(file),
)
code.push(
  'vite.config.ts',
  'vitest.config.ts',
  'playwright.config.ts',
  'Start.command',
  'index.html',
)
const targets = new Set(code)
const callers = new Map(code.map((name) => [name, new Set()]))
const tests = (file) => /\.(test|spec)\./.test(file)
const render = (name) => '[' + posix.basename(name) + '](../../' + name + ')'
const labels = (files) => files.sort().map(render).join('、') || '—'
for (const file of code) {
  const source = read(file)
  let imports = []
  if (/\.[cm]?[tj]sx?$/.test(file)) {
    imports = ts.preProcessFile(source, true, true).importedFiles.map((entry) => entry.fileName)
    for (const [, p] of source.matchAll(/new URL\(\s*['"](\.[^'"]+)['"]/g)) imports.push(p)
  }
  if (file === 'Start.command') imports = ['./scripts/launch.mjs']
  if (file === 'index.html') imports = ['./src/main.tsx']
  if (file === 'vite.config.ts') imports.push('./Start.command')
  if (file === 'scripts/offline.mjs') imports.push('./service-worker.js')
  if (file.startsWith('scripts/')) {
    for (const [, name] of source.matchAll(/importDomain\(['"]([^'"]+)['"]\)/g))
      imports.push(posix.relative(posix.dirname(file), 'src/domain/' + name))
  }
  for (const ref of imports) {
    if (!ref.startsWith('.')) continue
    const p = posix.normalize(posix.join(posix.dirname(file), ref.split('?')[0]))
    const match = [p, p + '.ts', p + '.tsx', p + '/index.ts', p + '/index.tsx'].find((x) =>
      targets.has(x),
    )
    if (match && match !== file) callers.get(match).add(file)
  }
}
const output = [
  '# 文件与直接调用者',
  '',
  '由 npm run update:map 生成。仅列出静态可定位的本地引用，行为回归与跨页路径见[影响索引](CONTEXT.md)。',
  '',
]
let previous
const ordered = code.sort().sort((a, b) => {
  const x = posix.dirname(a)
  const y = posix.dirname(b)
  return x === y ? 0 : x < y ? -1 : 1
})
for (const name of ordered) {
  if (tests(name)) continue
  const dir = posix.dirname(name)
  if (dir !== previous) {
    output.push(
      '',
      '## ' + (dir === '.' ? '入口与配置' : dir),
      '',
      '| 文件 | 直接使用方 | 直接测试 |',
      '| --- | --- | --- |',
    )
    previous = dir
  }
  const list = [...callers.get(name)]
  output.push(
    '| ' +
      render(name) +
      ' | ' +
      labels(list.filter((file) => !tests(file))) +
      ' | ' +
      labels(list.filter(tests)) +
      ' |',
  )
}
const path = 'docs/map/FILES.md'
const text = output.join('\n') + '\n'
if (check) {
  if (!existsSync(path) || read(path) !== text)
    throw Error('文件影响索引已改变，请执行 npm run update:map。')
  for (const file of [
    'AGENTS.md',
    'README.md',
    ...files('docs').filter((d) => d.endsWith('.md')),
  ]) {
    for (const [, link] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(?:https?:|#)/.test(link)) continue
      const location = posix.join(posix.dirname(file), link.split('#')[0])
      if (!existsSync(location)) throw Error(file + ' 引用了不存在的文件 ' + link)
    }
  }
} else {
  mkdirSync('docs/map', { recursive: true })
  writeFileSync(path, text)
}
console.log('变更影响索引已核对 ' + code.length + ' 个文件。')
