// The launcher and browser tests each serve an immutable build outside the synced checkout.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { build, preview } from 'vite'

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '4173' },
    open: { type: 'boolean', default: false },
    'launcher-version': { type: 'string' },
  },
})
const launcherVersion = values['launcher-version']
const port = Number(values.port)
const host = '127.0.0.1'
const origin = `http://${host}:${port}`
// A .html path outside the precache goes to the network even with an older worker.
const launchPath = '/__idle-growth-start__.html'
const launchUrl = origin + launchPath
const versionHeader = 'X-Idle-Growth-Launcher'
const outDir = mkdtempSync(join(tmpdir(), 'idle-growth-preview-'))
process.once('exit', () => rmSync(outDir, { recursive: true, force: true }))
process.once('SIGTERM', () => process.exit(0))
process.once('SIGINT', () => process.exit(0))

function probe(args) {
  try {
    return execFileSync('/usr/sbin/lsof', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim()
  } catch {
    return ''
  }
}

function listeningPid() {
  return Number(
    probe([
      '-nP',
      '-t',
      '-a',
      '-u',
      String(process.getuid()),
      `-i4TCP:${port}`,
      '-sTCP:LISTEN',
    ]),
  )
}

function isProjectPreview(pid) {
  if (
    !pid ||
    !probe(['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
      .split('\n')
      .includes('n' + process.cwd())
  )
    return false
  try {
    const command = execFileSync(
      '/bin/ps',
      ['-ww', '-p', String(pid), '-o', 'command='],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2000,
      },
    ).trim()
    const invocation = new RegExp(
      `(?:^|/)node scripts/local-preview\\.mjs --port ${port} --open(?: --launcher-version [0-9.-]+)?$`,
    )
    return invocation.test(command)
  } catch {
    return false
  }
}

async function reuseOrReplace() {
  const pid = listeningPid()
  if (!pid) return false
  if (!isProjectPreview(pid))
    throw new Error(`端口 ${port} 已被占用。请停止占用该端口的服务后重试。`)

  const options = { signal: globalThis.AbortSignal.timeout(2000) }
  const existing = await globalThis.fetch(launchUrl, options)
  const worker = await globalThis.fetch(origin + '/sw.js', options)
  const sameVersion = existing.headers.get(versionHeader) === launcherVersion
  const sameBuild =
    worker.ok &&
    (await worker.text()) === readFileSync(join(outDir, 'sw.js'), 'utf8')
  if (sameVersion && sameBuild) {
    process.stdout.write(`成长助手 ${launcherVersion} 已在运行。\n`)
    if (values.open && process.env.BROWSER !== 'none')
      execFileSync('/usr/bin/open', [launchUrl])
    return true
  }

  // The new build is complete before the previous same-checkout server is stopped.
  if (listeningPid() === pid && isProjectPreview(pid)) {
    process.stdout.write(`正在切换到成长助手 ${launcherVersion}。\n`)
    process.kill(pid, 'SIGTERM')
    for (let i = 0; i < 20 && listeningPid() === pid; i++) await delay(100)
  }
  return false
}

await build({ build: { outDir, emptyOutDir: false } })
if (launcherVersion && (await reuseOrReplace())) process.exit(0)

const launchHtml = readFileSync(join(outDir, 'index.html'), 'utf8').replace(
  '<head>',
  "<head><script>history.replaceState(history.state, '', '/')</script>",
)
await preview({
  build: { outDir },
  plugins: [
    {
      name: 'idle-growth-launch-entry',
      configurePreviewServer({ middlewares }) {
        middlewares.use(launchPath, (request, response, next) => {
          if (request.method !== 'GET') return next()
          response.setHeader('Content-Type', 'text/html; charset=utf-8')
          response.setHeader('Cache-Control', 'no-store')
          if (launcherVersion)
            response.setHeader(versionHeader, launcherVersion)
          response.end(launchHtml)
        })
      },
    },
  ],
  preview: {
    host,
    port,
    strictPort: true,
    open: values.open && (launcherVersion ? launchPath : true),
  },
})
