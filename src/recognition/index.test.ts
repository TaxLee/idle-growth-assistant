import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { recognize, type RecognitionCache } from './index'

const state = vi.hoisted(() => ({
  release: vi.fn(),
  prepared: vi.fn(),
  close: vi.fn(),
  read: vi.fn(),
  stop: vi.fn(),
  engine: vi.fn(),
  decode: vi.fn(),
}))
vi.mock('../offline/client', () => ({
  offlineStatus: () => ({ engine: 'standard' }),
  protect: () => state.release,
  prepareOcr: state.prepared,
}))
vi.mock('./engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./engine')>()),
  openEngine: state.engine,
}))

type Crop = { name: string; image: number; text: string }
vi.mock('./regions', () => ({
  plan: (kind: string, width: number, height: number) => {
    if (width >= height) throw Error('请使用竖屏截图。')
    return kind === 'battle' ? [{ label: '角色' }, { label: '经验' }] : [{ label: '面板' }]
  },
  prepare: () => ({ toBlob: (send: (blob: Blob) => void) => send(new Blob(['sample'])) }),
  parse: (kind: string, results: Crop[]) => ({
    text: results.map((r) => r.text).join('\n'),
    warnings: [],
    ...(kind === 'battle'
      ? { level: '42', battle: { playerId: '007' } }
      : {
          evidence: results.map((r) => [r.image, r.name, r.text]),
        }),
  }),
}))

function photo(name = 'A.png', lastModified = 1234) {
  return new File(
    [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])],
    name,
    { type: 'image/png', lastModified },
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  state.prepared.mockResolvedValue(undefined)
  vi.stubGlobal(
    'createImageBitmap',
    state.decode.mockResolvedValue({ width: 540, height: 1200, close: state.close }),
  )
  state.engine.mockResolvedValue({ close: state.stop, read: state.read })
  state.read.mockResolvedValue({ text: '原始读数', confidence: 95 })
})
afterEach(() => vi.unstubAllGlobals())

it('选取相同内容时只复用原始读数，本次名称和时刻重新计算，时区或入口变化重新识别', async () => {
  const cache: RecognitionCache = {}
  const progress: number[] = []
  const first = await recognize('battle', [photo()], {
    cache,
    onProgress: (p) => progress.push(p),
  })
  expect(first.text).toContain('A.png')
  expect(first.time?.timestamp).toBe(1000)
  expect(first.text).toMatch(/^SHA-256 [a-f0-9]{64}\n/)
  expect(progress.at(-1)).toBe(100)
  expect(progress).toEqual([...progress].sort((a, b) => a - b))
  if (first.battle) first.battle.playerId = '手动改过'
  const second = await recognize('battle', [photo('B.png', 6999)], { cache })
  expect(second.text).toContain('B.png')
  expect(second.text).not.toContain('A.png')
  expect(second.battle?.playerId).toBe('007')
  expect(second.time?.timestamp).toBe(6000)
  expect(state.engine).toHaveBeenCalledTimes(1)
  await recognize('battle', [photo()], { cache, zone: 'UTC' })
  await recognize('battle', [photo()], { cache: {} })
  expect(state.engine).toHaveBeenCalledTimes(3)
  expect(state.close).toHaveBeenCalledTimes(3)
  expect(state.stop).toHaveBeenCalledTimes(3)
  expect(state.release).toHaveBeenCalledTimes(4)
})

it('两张属性图复用一个引擎并标明来源，逐张释放像素', async () => {
  const result = await recognize('attributes', [photo(), photo('B.png')])
  expect(result.evidence).toEqual([
    [0, 'A.png', '原始读数'],
    [1, 'B.png', '原始读数'],
  ])
  expect(state.engine).toHaveBeenCalledTimes(1)
  expect(state.close).toHaveBeenCalledTimes(2)
  expect(state.close.mock.invocationCallOrder[0]).toBeLessThan(
    state.decode.mock.invocationCallOrder[1],
  )
  expect(state.stop).toHaveBeenCalledTimes(1)
})

it('等待离线资源期间取消，准备迟到也不启动工作线程', async () => {
  const control = new AbortController()
  let complete = () => {}
  state.prepared.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve
        control.abort()
      }),
  )
  await expect(
    recognize('battle', [photo()], { signal: control.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  complete()
  await Promise.resolve()
  expect(state.engine).not.toHaveBeenCalled()
  expect(state.release).toHaveBeenCalledTimes(1)
})

it('识别中取消，已到部分结果不得回填或缓存', async () => {
  const cache: RecognitionCache = {}
  const control = new AbortController()
  state.read.mockImplementationOnce(() => {
    control.abort()
    return { text: '已失效', confidence: 98 }
  })
  await expect(
    recognize('battle', [photo()], { signal: control.signal, cache }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(state.read).toHaveBeenCalledTimes(1)
  expect(state.stop).toHaveBeenCalledTimes(1)
  expect(state.close).toHaveBeenCalledTimes(1)
  expect(state.release).toHaveBeenCalledTimes(1)
  expect(cache).toEqual({})
})

it('后续区域识别失败时保留前面成功的证据，同时提示手填并允许重试', async () => {
  state.read
    .mockResolvedValueOnce({ text: '等级 42', confidence: 98 })
    .mockRejectedValueOnce(new Error('识别失败'))
  const cache: RecognitionCache = {}
  const result = await recognize('battle', [photo()], { cache })
  expect(result.text).toContain('等级 42')
  expect(result.warnings.join('')).toMatch(/手填/)
  expect(cache).toEqual({})
  expect(state.stop).toHaveBeenCalledTimes(1)
})

it('断网缺包时可手填，不再另外启动识别或占用更新保护', async () => {
  state.prepared.mockRejectedValue(new Error('识别资源尚未就绪，请联网后重新选择截图。'))
  await expect(recognize('battle', [photo()])).rejects.toThrow(/联网/)
  expect(state.engine).not.toHaveBeenCalled()
  expect(state.release).toHaveBeenCalledTimes(1)
})

it('滚动截图中夹有横图时提示并保留其余竖图', async () => {
  state.decode.mockResolvedValueOnce({ width: 960, height: 440, close: state.close })
  const result = await recognize('attributes', [photo('横屏.png'), photo('正常.png')])
  expect(result.warnings.join('')).toContain('横屏.png')
  expect(result.evidence).toEqual([[1, '正常.png', '原始读数']])
  expect(state.stop).toHaveBeenCalledTimes(1)
  expect(state.close).toHaveBeenCalledTimes(2)
})

it('解码尚未完成就关闭，迟到的像素也须释放', async () => {
  const control = new AbortController()
  let complete = () => {}
  state.decode.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = () => resolve({ width: 540, height: 1200, close: state.close })
        control.abort()
      }),
  )
  await expect(
    recognize('battle', [photo()], { signal: control.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  complete()
  await Promise.resolve()
  expect(state.close).toHaveBeenCalledTimes(1)
  expect(state.read).not.toHaveBeenCalled()
  expect(state.stop).toHaveBeenCalledTimes(1)
})

it('中途改选同名同时间、不同内容的截图重新识别', async () => {
  const cache: RecognitionCache = {}
  await recognize('battle', [photo()], { cache })
  const changed = new File([photo(), 'changed'], 'A.png', {
    type: 'image/png',
    lastModified: 1234,
  })
  await recognize('battle', [changed], { cache })
  expect(state.engine).toHaveBeenCalledTimes(2)
})

it('最后一次进度通知触发取消也不能替换缓存', async () => {
  const cache: RecognitionCache = {}
  const controller = new AbortController()
  await expect(
    recognize('battle', [photo()], {
      cache,
      signal: controller.signal,
      onProgress: (percent) => {
        if (percent === 100) controller.abort()
      },
    }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(cache).toEqual({})
  expect(state.release).toHaveBeenCalledTimes(1)
})

it('图库还未完成本地下载或无读取权限时允许重选和手填', async () => {
  const file = photo()
  vi.spyOn(file, 'arrayBuffer').mockRejectedValueOnce(
    new DOMException('file inaccessible', 'NotReadableError'),
  )
  await expect(recognize('battle', [file])).rejects.toThrow(/手填/)
  expect(state.prepared).not.toHaveBeenCalled()
  expect(state.release).toHaveBeenCalledTimes(1)
})
