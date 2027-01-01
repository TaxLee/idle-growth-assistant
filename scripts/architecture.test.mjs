import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname, resolve, sep } from 'node:path'
import ts from 'typescript'
const read = (path) => readFileSync(path, 'utf8')
const files = (path) =>
  readdirSync(path, { recursive: true })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => join(path, file))
test('业务函数只依赖领域模块和发布参数，时间由外部传入', () => {
  for (const path of files('src/domain')) {
    const source = read(path)
    const list = ts.preProcessFile(source, true, true).importedFiles
    for (const { fileName } of list) {
      assert.ok(fileName.startsWith('.'), path + ' 不允许引用 ' + fileName)
      const target = resolve(dirname(path), fileName)
      assert.ok(
        ['src/domain', 'src/model-data'].some((dir) => target.startsWith(resolve(dir) + sep)),
        path + ' 依赖越界 ' + fileName,
      )
    }
    assert.doesNotMatch(
      source,
      /\bDate\.now\s*\(|new Date\(\s*\)|\b(localStorage|indexedDB|sessionStorage|navigator|document)\.|import\.meta\.env|Math\.random\(/,
      path,
    )
  }
})
test('存档与两套预览地址独立，UI 不直接开启浏览器数据库', () => {
  assert.ok(read('src/storage/database.ts').includes('infinite-growth-journal-v2-slot-'))
  for (const file of readdirSync('src', { recursive: true }).filter(
    (file) =>
      /\.(ts|tsx)$/.test(file) && !file.includes('.test.') && !file.startsWith('storage' + sep),
  )) {
    assert.doesNotMatch(
      read(join('src', file)),
      /indexedDB\.(open|deleteDatabase)\(|from ['"]dexie['"]/,
      file,
    )
  }
  assert.doesNotMatch(
    read('scripts/service-worker.js'),
    /\bindexedDB\b|caches\.keys\(\).*(?:forEach|map)\(.*delete/,
  )
  assert.doesNotMatch(read('Start.command'), /5173|npm (ci|install)|\bkill\b/)
})
test('锁文件与依赖声明一致，不依赖本机目录和工作区链接', () => {
  const manifest = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json'))
  for (const kind of ['dependencies', 'devDependencies'])
    assert.deepEqual(manifest[kind], lock.packages[''][kind])
  for (const [name, pkg] of Object.entries(lock.packages)) {
    if (name === '') continue
    assert.ok(!pkg.link)
    if (pkg.resolved) assert.match(pkg.resolved, /^https:\/\/registry\.npmjs\.org\//)
  }
})
