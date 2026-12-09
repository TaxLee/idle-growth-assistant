import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4173'

export default defineConfig({
  testDir: './e2e',
  reporter: 'list',
  use: { baseURL, browserName: 'chromium', trace: 'retain-on-failure' },
  projects: [
    {
      name: 'mobile-360',
      use: {
        viewport: { width: 360, height: 800 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop-1280',
      use: { viewport: { width: 1280, height: 800 } },
    },
    ...(process.env.PLAYWRIGHT_WEBKIT === '1'
      ? [
          {
            name: 'desktop-webkit',
            grepInvert: /@chromium/,
            use: {
              browserName: 'webkit' as const,
              viewport: { width: 1280, height: 800 },
            },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'npm run typecheck && node scripts/local-preview.mjs',
    url: baseURL,
  },
})
