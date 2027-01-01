import { defineConfig } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const port = Number(process.env.JOURNAL_E2E_PORT || 4287)
if (!Number.isInteger(port) || port < 1024 || port > 65535 || [5173, 5183].includes(port))
  throw Error('测试不能占用个人预览地址。')
const baseURL = 'http://127.0.0.1:' + port
const desktop = { viewport: { width: 1280, height: 900 } }
const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
export default defineConfig({
  testDir: './e2e',
  forbidOnly: true,
  workers: 3,
  fullyParallel: true,
  timeout: 45000,
  expect: { timeout: 8000 },
  reporter: 'list',
  preserveOutput: 'failures-only',
  outputDir:
    process.env.JOURNAL_REPORT || join(tmpdir(), 'idle-growth-assistant-tests-' + port),
  use: {
    baseURL,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 7500,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', ...desktop } },
    {
      name: 'mobile',
      use: { browserName: 'chromium', ...mobile, viewport: { width: 360, height: 800 } },
    },
    { name: 'webkit', use: { browserName: 'webkit', ...desktop } },
    { name: 'mobile-webkit', use: { browserName: 'webkit', ...mobile } },
  ],
  webServer: {
    command: 'node scripts/launch.mjs --serve --port ' + port,
    url: baseURL + '/_idle-growth-assistant',
    reuseExistingServer: false,
    timeout: 15000,
  },
})
