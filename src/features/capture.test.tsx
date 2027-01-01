// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { parseLocal, ZONE } from '../domain/time'
import type { Observation } from '../domain/model'
import { recognize, type Recognition } from '../recognition'
import { protect } from '../offline/client'
import { Capture, type CaptureResult } from './capture'

vi.mock('../recognition', async () => ({
  ...(await import('../recognition/photo')),
  recognize: vi.fn(),
}))
vi.mock('../offline/client', () => ({ protect: vi.fn() }))

const time = parseLocal('2026-12-11T11:00:00')
const photo = new File(['image'], '战斗.png', { type: 'image/png' })
const sample: Recognition = {
  level: '13282894',
  time,
  timeSource: 'embedded',
  battle: { playerId: '00088', playerName: '小米', stageFloor: '100' },
  reading: { experiencePerMinute: '0', experienceUnit: 'M' },
  text: '战斗.png\n2026-12-11T11:00:00\n角色等级 13282894',
  warnings: [],
}
const recognizeImage = vi.mocked(recognize)
const release = vi.fn()
const onAccept = vi.fn<(value: CaptureResult) => void>()
const onCancel = vi.fn()
const props = { kind: 'battle' as const, onAccept, onCancel }
const revoke = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(protect).mockReturnValue(release)
  recognizeImage.mockResolvedValue(sample)
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:local'
      }
      static revokeObjectURL = revoke
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
function picker() {
  return screen.getByLabelText(/选择(战斗|转生)截图/)
}
function choose(file = photo) {
  fireEvent.change(picker(), { target: { files: [file] } })
}
function button(name: string) {
  return screen.getByRole<HTMLButtonElement>('button', { name })
}
function confirmButton() {
  return screen.findByRole<HTMLButtonElement>('button', { name: '确认填入' })
}
function edit(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function row(id: string, seconds: number, level: string): Observation {
  return {
    id,
    time: { ...time, timestamp: time.timestamp + seconds * 1000 },
    level,
    source: 'manual',
    sequence: 1,
  }
}

test('主动选图后只在本机预览，核对后才回填，保留来源、玩家 ID 前导零及零收益', async () => {
  render(<Capture {...props} />)
  expect(recognizeImage).not.toHaveBeenCalled()
  choose()
  await confirmButton()
  expect(screen.getByText(/图片拍摄或创建时间/)).toBeTruthy()
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:local')
  expect(onAccept).not.toHaveBeenCalled()
  expect(release).not.toHaveBeenCalled()
  edit(/角色等级/, '13,282,895')
  edit(/玩家名/, '')
  fireEvent.click(button('确认填入'))
  expect(onAccept).toHaveBeenCalledExactlyOnceWith({
    level: '13282895',
    time,
    text: sample.text,
    reading: sample.reading,
    battle: {
      playerName: '',
      playerId: '00088',
      stageFloor: '100',
      observedRealm: '',
      experienceCorrectionPercent: '',
    },
  })
  expect(release).toHaveBeenCalledTimes(1)
  expect(revoke).toHaveBeenCalledWith('blob:local')
})

test('相邻实测只供参考，短间隔与更正时间均可直接填入', async () => {
  const neighbors = [
    row('late', 3600, '13600000'),
    row('near', 90, '13400000'),
    row('before', -16, '13227652'),
  ]
  const view = render(<Capture {...props} adjacent={neighbors} />)
  choose()
  await confirmButton()
  expect(screen.getByText(/上一条.*13,227,652 级.*相隔 16 秒/)).toBeTruthy()
  expect(screen.getByText(/下一条.*13,400,000 级.*相隔 1 分 30 秒/)).toBeTruthy()
  expect(screen.queryByLabelText('已核对截图时间')).toBeNull()
  expect(button('确认填入').disabled).toBe(false)
  view.rerender(<Capture {...props} adjacent={[row('near', 90, '13400001')]} />)
  edit(/截图时间（/, '2026-12-11T11:00:01')
  expect(button('确认填入').disabled).toBe(false)
  edit(/截图时间（/, '2026-12-11T11:01:30')
  expect(screen.getByText(/同刻不测速/)).toBeTruthy()
  expect(button('确认填入').disabled).toBe(false)
  edit(/截图时间（/, '2026-12-11T11:11:30')
  expect(button('确认填入').disabled).toBe(false)
})
test.each([
  ['modified', '文件修改时间'],
  ['imageModified', '图片修改时间'],
  ['selected', '选图时间'],
] as const)(
  '%s 替代时间直接可用，切换默认时区不改变本次截图，手改后原文仍在',
  async (timeSource, label) => {
    recognizeImage.mockResolvedValue({ ...sample, timeSource })
    const view = render(<Capture {...props} zone={ZONE} />)
    choose()
    view.rerender(<Capture {...props} zone="Asia/Tokyo" />)
    await confirmButton()
    expect(screen.getByText(new RegExp(label))).toBeTruthy()
    expect(button('确认填入').disabled).toBe(false)
    expect(screen.queryByLabelText('已核对截图时间')).toBeNull()
    edit(/截图时间（Asia\/Shanghai）/, '2026-12-11T13:01:02')
    expect(button('确认填入').disabled).toBe(false)
    fireEvent.click(button('确认填入'))
    expect(onAccept.mock.calls[0][0]).toMatchObject({
      time: parseLocal('2026-12-11T13:01:02'),
      text: sample.text,
    })
  },
)
test('重复的当地时刻保留原始偏移，修改时间后可以选择另一侧', async () => {
  const zone = 'America/New_York'
  const original = parseLocal('2026-11-01T01:45:00-05:00', zone)
  recognizeImage.mockResolvedValue({ ...sample, time: original })
  render(<Capture {...props} zone={zone} />)
  choose()
  await confirmButton()
  expect(screen.getByLabelText<HTMLSelectElement>(/UTC 偏移/).value).toBe('-05:00')
  edit(/截图时间（/, '2026-11-01T01:35:12')
  expect(button('确认填入').disabled).toBe(true)
  edit(/UTC 偏移/, '-04:00')
  fireEvent.click(button('确认填入'))
  expect(onAccept.mock.calls[0][0].time).toEqual(parseLocal('2026-11-01T01:35:12-04:00', zone))
})

test('手填修改优先，经验与单位一起保留，空白战斗字段显式清空', async () => {
  const original = {
    level: '78',
    battle: { playerName: '旧名', observedRealm: '旧秘境' },
    reading: { experiencePerMinute: '23', experienceUnit: 'M' as const },
  }
  const view = render(<Capture {...props} current={original} />)
  choose()
  view.rerender(
    <Capture
      {...props}
      current={{
        ...original,
        level: '79',
        battle: { ...original.battle, playerName: '新名' },
        reading: { ...original.reading, experienceUnit: 'B' },
      }}
    />,
  )
  await confirmButton()
  expect(screen.getByText(/保留.*手填/)).toBeTruthy()
  fireEvent.click(button('确认填入'))
  const data = onAccept.mock.calls[0][0]
  expect(data.level).toBeUndefined()
  expect(data.battle?.playerName).toBeUndefined()
  expect(data.battle?.observedRealm).toBe('')
  expect(data.reading).toBeUndefined()
})

test('未识别到新经验时不沿用旧金额，玩家编号与本档冲突时可更正后再填入', async () => {
  recognizeImage.mockResolvedValue({ ...sample, reading: undefined })
  const adjacent = [{ ...row('old', -3600, '100'), playerId: '88' }]
  render(
    <Capture
      {...props}
      adjacent={adjacent}
      current={{ reading: { experiencePerMinute: '22', experienceUnit: 'M' } }}
    />,
  )
  choose()
  await confirmButton()
  expect(button('确认填入').disabled).toBe(true)
  expect(screen.getByRole('alert').textContent).toMatch(/88.*00088/)
  edit(/玩家 ID/, '88')
  edit(/角色等级/, '0')
  expect(button('确认填入').disabled).toBe(true)
  edit(/角色等级/, '330')
  fireEvent.click(button('确认填入'))
  expect(onAccept.mock.calls[0][0].reading).toEqual({})
})

test('属性多图仅更新读出的原值。保留缺项与新手填，手动修正后不冒用旧凭据', async () => {
  const panel = { attack: '130', exp: '150', other: '500' }
  const evidence = {
    attack: { text: 'A', value: '130' },
    exp: { text: 'B', value: '150' },
    other: { text: 'C', value: '500' },
  }
  recognizeImage.mockResolvedValue({ panel, evidence, text: '两张转生图', warnings: [] })
  const current = { panel: { attack: '12', crit: '99' } }
  const view = render(<Capture {...props} kind="attributes" current={current} />)
  const files = [photo, new File(['image'], '02.jpg', { type: 'image/jpeg' })]
  fireEvent.drop(picker(), { dataTransfer: { files } })
  view.rerender(
    <Capture
      {...props}
      kind="attributes"
      current={{ panel: { ...current.panel, attack: '15' } }}
    />,
  )
  await confirmButton()
  expect(recognizeImage.mock.calls[0].slice(0, 2)).toEqual(['attributes', files])
  edit(/经验加成/, '155')
  fireEvent.click(button('确认填入'))
  expect(onAccept).toHaveBeenCalledExactlyOnceWith({
    panel: { exp: '155', other: '500' },
    evidence: { other: evidence.other },
    text: '两张转生图',
  })
})

test('取消或换档立即中止，旧任务迟到不能回填，也不会重开核对', async () => {
  let finish!: (value: Recognition) => void
  const pending = new Promise<Recognition>((resolve) => {
    finish = resolve
  })
  recognizeImage.mockReturnValue(pending)
  const view = render(<Capture key="slot1" {...props} />)
  fireEvent.paste(picker(), { clipboardData: { files: [photo] } })
  const first = recognizeImage.mock.calls[0][2]
  act(() => first?.onProgress?.(43, '正在读取角色'))
  expect(screen.getByRole<HTMLProgressElement>('progressbar').value).toBe(43)
  fireEvent.click(button('取消识别'))
  expect(first?.signal?.aborted).toBe(true)
  expect(onCancel).toHaveBeenCalledOnce()
  choose()
  view.rerender(<Capture key="slot2" {...props} />)
  expect(recognizeImage.mock.calls[1][2]?.signal?.aborted).toBe(true)
  await act(async () => finish(sample))
  expect(screen.queryByText('确认填入')).toBeNull()
  expect(onAccept).not.toHaveBeenCalled()
  expect(release).toHaveBeenCalledTimes(2)
})

test('拒绝非图文件，识别失败不困住表单，重新选择同一文件可恢复', async () => {
  recognizeImage.mockRejectedValueOnce(new Error('识别资源尚未就绪'))
  render(<Capture {...props} />)
  choose(new File(['text'], 'bad.txt', { type: 'text/plain' }))
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(recognizeImage).not.toHaveBeenCalled()
  choose()
  await screen.findByText(/识别资源尚未就绪/)
  expect(release).toHaveBeenCalledTimes(1)
  choose()
  await confirmButton()
  fireEvent.click(button('取消'))
  expect(onAccept).not.toHaveBeenCalled()
  expect(onCancel).toHaveBeenCalledOnce()
})

test('展开即能键盘粘贴，回车不提交外层表单，重新选图撤销本次临时数据', async () => {
  const pressed = vi.fn()
  render(
    <form onKeyDown={pressed}>
      <Capture {...props} />
    </form>,
  )
  expect(document.activeElement).toBe(picker())
  fireEvent.paste(picker(), { clipboardData: { files: [photo] } })
  await confirmButton()
  expect(fireEvent.keyDown(screen.getByLabelText(/角色等级/), { key: 'Enter' })).toBe(false)
  expect(pressed).not.toHaveBeenCalled()
  fireEvent.click(button('重新选图'))
  expect(onCancel).not.toHaveBeenCalled()
  expect(release).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(picker())
  expect(screen.queryByRole('img')).toBeNull()
  expect(fireEvent.keyDown(picker(), { key: 'Escape' })).toBe(false)
  expect(onCancel).toHaveBeenCalledOnce()
})

test('属性图缺项与空值无法清除原值，重复选图可复用同档缓存且仍可直接填入', async () => {
  const cache = {}
  const view = render(<Capture {...props} cache={cache} />)
  recognizeImage.mockResolvedValue({ ...sample, timeSource: 'modified' })
  choose()
  await confirmButton()
  expect(recognizeImage.mock.calls[0][2]?.cache).toBe(cache)
  expect(button('确认填入').disabled).toBe(false)
  fireEvent.click(button('重新选图'))
  choose()
  await confirmButton()
  expect(button('确认填入').disabled).toBe(false)
  view.rerender(
    <Capture {...props} kind="attributes" current={{ panel: { attack: '90', crit: '99' } }} />,
  )
  expect(release).toHaveBeenCalledTimes(2)
  recognizeImage.mockResolvedValue({
    text: 'A',
    panel: { attack: '130' },
    warnings: ['缺少部分属性'],
  })
  choose()
  await confirmButton()
  expect(screen.getByText('缺少部分属性')).toBeTruthy()
  expect(screen.getByLabelText<HTMLInputElement>(/暴击伤害/).disabled).toBe(true)
  edit(/攻击力/, '')
  expect(button('确认填入').disabled).toBe(true)
  edit(/攻击力/, '-42')
  expect(button('确认填入').disabled).toBe(true)
  edit(/攻击力/, '0')
  fireEvent.click(button('确认填入'))
  expect(onAccept).toHaveBeenCalledExactlyOnceWith({
    text: 'A',
    panel: { attack: '0' },
    evidence: {},
  })
})

test('识别期间可以继续手填，成功或失败都不抢走表单焦点', async () => {
  const manual = () => screen.getByLabelText('外部手填框')
  render(
    <>
      <input aria-label="外部手填框" />
      <Capture {...props} />
    </>,
  )
  recognizeImage.mockRejectedValueOnce(new Error('资源未备齐'))
  choose()
  manual().focus()
  await screen.findByText('资源未备齐')
  expect(document.activeElement).toBe(manual())
  choose()
  manual().focus()
  await confirmButton()
  expect(document.activeElement).toBe(manual())
})

test('重复时间仅手改偏移、经验只填半组时也保留最新输入', async () => {
  const zone = 'America/New_York'
  const observedAt = '2026-11-01T01:45:00'
  const original = parseLocal(observedAt + '-05:00', zone)
  recognizeImage.mockResolvedValue({ ...sample, time: original })
  const current = { observedAt, offset: '-05:00', reading: {} }
  const view = render(<Capture {...props} zone={zone} current={current} />)
  choose()
  await confirmButton()
  view.rerender(
    <Capture
      {...props}
      zone={zone}
      current={{ observedAt, offset: '-04:00', reading: { experiencePerMinute: '5' } }}
    />,
  )
  expect(screen.getByLabelText<HTMLInputElement>(/截图时间（/).disabled).toBe(true)
  expect(screen.getByLabelText<HTMLSelectElement>('经验单位').value).toBe('')
  fireEvent.click(button('确认填入'))
  const accepted = onAccept.mock.calls[0][0]
  expect(accepted.time).toBeUndefined()
  expect(accepted.reading).toBeUndefined()
})

test('识别完成前手改后恢复原值，确认时也不覆盖刚才手填的属性', async () => {
  recognizeImage.mockResolvedValue({
    panel: { attack: '100', exp: '50' },
    text: '属性图',
    warnings: [],
  })
  const review = (attack: string) => (
    <Capture {...props} kind="attributes" current={{ panel: { attack } }} />
  )
  const view = render(review('70'))
  choose()
  view.rerender(review('80'))
  view.rerender(review('70'))
  await confirmButton()
  expect(screen.getByLabelText<HTMLInputElement>(/攻击力/).disabled).toBe(true)
  fireEvent.click(button('确认填入'))
  expect(onAccept.mock.calls[0][0].panel).toEqual({ exp: '50' })
})

test('战斗截图核对中改回旧值后，等级、玩家、时间和整组经验仍以手填为准', async () => {
  const review = (changed: boolean) => (
    <Capture
      {...props}
      current={{
        level: changed ? '80' : '70',
        battle: { playerName: changed ? '新名' : '旧名' },
        observedAt: changed ? '2026-12-11T10:00:00' : '2026-12-11T09:00:00',
        reading: { experiencePerMinute: changed ? '5' : '1', experienceUnit: 'M' },
      }}
    />
  )
  const view = render(review(false))
  choose()
  await confirmButton()
  view.rerender(review(true))
  view.rerender(review(false))
  fireEvent.click(button('确认填入'))
  const result = onAccept.mock.calls[0][0]
  expect(result.level).toBeUndefined()
  expect(result.time).toBeUndefined()
  expect(result.battle?.playerName).toBeUndefined()
  expect(result.reading).toBeUndefined()
  expect(result.battle?.playerId).toBe('00088')
})
