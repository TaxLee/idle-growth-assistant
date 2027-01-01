import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { appName, getPort, health, loadPublication, preview } from './preview.mjs'
const root = fileURLToPath(new URL('../dist/', import.meta.url))
function option(name) {
  const i = process.argv.indexOf(name)
  return i < 0 ? undefined : process.argv[i + 1]
}
async function launch() {
  const testPort =
    process.env.BROWSER === 'none' ? process.env.JOURNAL_LAUNCH_TEST_PORT : undefined
  const port = getPort(option('--port') ?? testPort)
  const origin = 'http://127.0.0.1:' + port
  const publication = loadPublication(root)
  const release = option('--release')
  if (
    release &&
    !publication.files
      .get('/index.html')
      .includes('name="launcher-version" content="' + release + '"')
  ) {
    throw Error('启动器与构建版本不符，请先执行 npm run build。')
  }
  const server = preview(root, port, publication)
  let reused = false
  try {
    server.listen({ port, host: '127.0.0.1', exclusive: true })
    await once(server, 'listening')
  } catch (e) {
    if (e.code !== 'EADDRINUSE' || process.argv.includes('--serve')) throw e
    let info
    try {
      const reply = await fetch(origin + health, {
        redirect: 'error',
        signal: AbortSignal.timeout(2500),
      })
      if (reply.ok && reply.headers.get('content-type') === 'application/json')
        info = await reply.json()
    } catch {
      /* A different process owns this port. */
    }
    if (
      info?.app !== appName ||
      info.tag !== publication.tag ||
      info.version !== publication.version
    )
      throw Error('端口 ' + port + ' 已有其他应用或其他副本。原有服务保持运行。', { cause: e })
    reused = true
  }
  const url = origin + '/calculator?launch=' + publication.version
  console.log(reused ? '已连接当前构建。' : '成长助手新版已在本机启动。关闭终端可停止预览。')
  console.log(url)
  if (
    !process.argv.includes('--serve') &&
    process.env.BROWSER !== 'none' &&
    process.platform === 'darwin'
  ) {
    const opener = spawn('/usr/bin/open', [url], { stdio: 'ignore' })
    opener.on('error', () => console.log('请在浏览器打开上方本机地址。'))
    opener.unref()
  }
}
launch().catch((error) => {
  console.error(
    '未能启动成长助手。',
    error.code === 'ENOENT'
      ? '缺少生产文件，请先执行 npm ci 和 npm run build。'
      : error.message,
  )
  process.exitCode = 1
})
