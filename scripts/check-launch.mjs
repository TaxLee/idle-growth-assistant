import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { loadPublication, getPort, health } from './preview.mjs'

// The two launches reuse one isolated Chromium profile. They never open
// the user's browser, even when this test runs next to a personal preview.
// The installed bundle may have no node_modules. Run Playwright from the
// development copy and verify the installation matches before starting it.
assert.ok(process.argv.length <= 3, '可额外指定一个已安装的新版目录。')
const install = resolve(process.argv[2] ?? '.')
if (install !== resolve('.')) {
  for (const file of [
    'Start.command',
    'scripts/launch.mjs',
    'scripts/preview.mjs',
    'dist/offline.json',
  ]) {
    assert.ok(
      readFileSync(file).equals(readFileSync(join(install, file))),
      '安装文件与待验版本不一致，已停止启动。' + file,
    )
  }
}
const publication = loadPublication(join(install, 'dist'))
const origin = 'http://127.0.0.1:' + getPort(process.env.JOURNAL_LAUNCH_TEST_PORT)
const expected = origin + '/calculator?launch=' + publication.version
const launch = process.platform === 'darwin' ? join(install, 'Start.command') : process.execPath
const args = process.platform === 'darwin' ? [] : ['scripts/launch.mjs']
const environment = { ...process.env, BROWSER: 'none' }
const profile = mkdtempSync(join(tmpdir(), 'journal-reopen-'))
const first = spawn(launch, args, {
  cwd: install,
  env: environment,
  stdio: ['ignore', 'pipe', 'pipe'],
})
let logs = ''
first.stdout.on('data', (chunk) => {
  logs += chunk
})
first.stderr.on('data', (chunk) => {
  logs += chunk
})
first.on('error', (error) => {
  logs += error.message
})
const browser = () =>
  chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  })
const versions = async (page) => {
  const id = await page.locator('meta[name=growth-release]').getAttribute('content')
  assert.equal(id, publication.version)
  const launcher = readFileSync(join(install, 'Start.command'), 'utf8').match(
    /^launcher_version='([^']+)'/m,
  )?.[1]
  assert.equal(
    await page.locator('meta[name=launcher-version]').getAttribute('content'),
    launcher,
  )
}
const errors = []
const counted = async (page, n) => {
  await page.waitForFunction(
    (count) => document.querySelector('.account')?.textContent.includes(count + ' 条记录'),
    n,
  )
}
const ready = async (page) => {
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.getByText('离线已就绪，可断网重开。', { exact: true }).waitFor()
  await page.getByText('截图识别可离线使用。', { exact: true }).waitFor()
}
let context
try {
  for (let i = 0; i < 100 && !logs.includes(expected) && !first.exitCode; i++) await delay(100)
  assert.ok(logs.includes(expected), '首次启动失败 ' + logs)
  const healthResponse = await fetch(origin + health, {
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  })
  const info = await healthResponse.json()
  assert.deepEqual(info, {
    version: publication.version,
    tag: publication.tag,
    app: 'idle-growth-assistant',
  })
  const worker = Buffer.from(await (await fetch(origin + '/sw.js')).arrayBuffer())
  assert.ok(worker.equals(publication.files.get('/sw.js')))
  context = await browser()
  context.on('weberror', (event) => errors.push(event.error().message))
  let page = context.pages()[0]
  await page.goto(expected)
  await counted(page, 0)
  await versions(page)
  await ready(page)
  await context.setOffline(true)
  await page.goto(origin + '/calculator')
  await page.getByLabel('目标等级', { exact: true }).fill('130')
  await page.getByLabel('观测等级', { exact: true }).fill('123')
  await page.getByLabel('观测时间（北京时间）', { exact: true }).fill('2026-12-09T18:00')
  await page.getByRole('button', { name: '保存本次记录', exact: true }).click()
  await counted(page, 1)
  await ready(page)
  await context.close()
  context = undefined
  const second = execFileSync(launch, args, {
    cwd: install,
    encoding: 'utf8',
    env: environment,
    timeout: 10000,
  })
  assert.ok(second.includes(expected) && second.includes('已连接当前构建'))
  context = await browser()
  context.on('weberror', (event) => errors.push(event.error().message))
  page = context.pages()[0]
  await page.goto(expected)
  await counted(page, 1)
  await versions(page)
  assert.equal(await page.getByLabel('目标等级', { exact: true }).inputValue(), '130')
  await ready(page)
  await context.setOffline(true)
  await page.reload()
  await counted(page, 1)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON 备份', exact: true }).click()
  const backup = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
  assert.deepEqual(
    backup.observations.map((row) => row.level),
    ['123'],
  )
  assert.equal(backup.observations[0].time.timestamp, Date.parse('2026-12-09T18:00+08:00'))
  assert.equal(backup.schemaVersion, 15)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      origin,
      release: info.version,
      launches: 2,
      activePreviewReused: logs.includes('已连接当前构建'),
      retained: backup.observations.length,
      goal: '130',
      offlineExport: true,
    }),
  )
} finally {
  await context?.close()
  if (first.exitCode === null && first.pid) first.kill('SIGTERM')
  rmSync(profile, { recursive: true, force: true })
}
