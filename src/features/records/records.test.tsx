// @vitest-environment jsdom
import { useState, useSyncExternalStore } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { apply, type Command } from '../../domain/actions'
import { blank, type Observation, type Snapshot } from '../../domain/model'
import { parseInstant } from '../../domain/time'
import { timeline } from '../../domain/timeline'
import { example } from '../../domain/workbook'
import { readFields } from '../../app/drafts'
import * as files from '../../app/files'
import Records from '../records'
import type { CaptureResult } from '../capture'

let snapshot: Snapshot
const updates = new Set<() => void>()
function subscribe(update: () => void) {
  updates.add(update)
  return () => {
    updates.delete(update)
  }
}
const now = parseInstant('2026-11-01T13:00:00').timestamp
const save = vi.fn(async (cmd: Command, expected: Snapshot, clear?: string) => {
  if (expected.revision !== snapshot.revision) throw Error('其他页面已修改本档记录。')
  const data = structuredClone(snapshot.data)
  const result = apply(data, cmd, now)
  if (clear) delete data.drafts[clear]
  snapshot = { ...snapshot, data, revision: snapshot.revision + 1 }
  updates.forEach((update) => update())
  return result
})
vi.mock('../../app/context', () => ({
  useApp: () => {
    useSyncExternalStore(subscribe, () => snapshot.revision)
    return {
      snapshot,
      data: snapshot.data,
      line: timeline(snapshot.data, now),
      asOf: now,
      slot: snapshot.slot,
      flash: vi.fn(),
      save,
      flush: async () => snapshot,
    }
  },
  readFields: (data: Snapshot['data'], key: string) => readFields(data, key),
  useFields(key: string) {
    const [, set] = useState(0)
    const fields = readFields(snapshot.data, key)
    const replace = (next: Record<string, string>) => {
      snapshot = {
        ...snapshot,
        data: {
          ...snapshot.data,
          drafts: { ...snapshot.data.drafts, [key]: JSON.stringify(next) },
        },
      }
      set((i) => i + 1)
    }
    const patch = (next: Record<string, string>) => replace({ ...fields, ...next })
    return {
      fields,
      replace,
      patch,
      set: (k: string, v: string) => patch({ [k]: v }),
      conflict: false,
      reload: vi.fn(),
    }
  },
}))
vi.mock('../overview/GrowthReport', () => ({ GrowthReport: () => null }))
vi.mock('../transfer', () => ({ default: () => null, ExportButtons: () => null }))
vi.mock('../ledger', () => ({ default: () => null, TransactionEvidence: () => null }))
vi.mock('../capture', () => ({
  Capture: ({ onAccept }: { onAccept: (value: CaptureResult) => void }) => (
    <button
      type="button"
      onClick={() =>
        onAccept({
          time: parseInstant('2026-11-01T11:00'),
          text: '照片原始文字',
          level: '3033',
          battle: { playerName: '玩家', playerId: '0009' },
          reading: { experiencePerMinute: '92.62', experienceUnit: 'M' },
        })
      }
    >
      模拟填入
    </button>
  ),
}))
function Path() {
  const value = useLocation()
  return <span data-testid="path">{value.pathname + value.search}</span>
}
function mount(url = '/records') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Records />
      <Path />
    </MemoryRouter>,
  )
}
function read(id: string, level: string, at = '10:00', sequence = 2): Observation {
  return { id, level, source: 'manual', sequence, time: parseInstant('2026-11-01T' + at) }
}
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name)
function enter(name: string, value: string) {
  fireEvent.change(field(name), { target: { value } })
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}
beforeEach(() => {
  snapshot = { slot: '1', revision: 1, generation: 0, data: blank() }
  vi.spyOn(Date, 'now').mockReturnValue(now)
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
test('在历史中改正 12 → 11，保留修订与另记草稿，删除先确认', async () => {
  snapshot.data.observations = [read('a', '10'), read('b', '12', '10:30')]
  mount()
  enter('等级', '900')
  const target = screen.getByRole('article', { name: /^12 级/ })
  fireEvent.click(within(target).getByRole('link', { name: '编辑' }))
  expect(field('等级').value).toBe('12')
  enter('等级', '11')
  click('保存修改')
  await waitFor(() => expect(snapshot.data.observations[1].level).toBe('11'))
  expect(timeline(snapshot.data, now).intervals[0]).toMatchObject({ delta: 331n, perHour: 662 })
  await waitFor(() => expect(field('等级').value).toBe('900'))
  const eleven = within(screen.getByRole('article', { name: /^11 级/ }))
  fireEvent.click(eleven.getByText(/详情与修订/))
  await eleven.findByText(/12 级/)
  fireEvent.click(eleven.getByRole('button', { name: '删除' }))
  expect(snapshot.data.observations).toHaveLength(2)
  fireEvent.click(eleven.getByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(snapshot.data.deletions[0]?.row?.revisions).toHaveLength(1))
  expect(snapshot.data.observations).toHaveLength(1)
})
test('短间隔确认绑定到提交的等级，改值后重新核对', async () => {
  snapshot.data.observations = [read('old', '10')]
  mount()
  enter('等级', '20')
  enter('记录时间', '2026-11-01T10:00:16')
  click('保存等级')
  await screen.findByText(/16 秒/)
  enter('等级', '19')
  expect(screen.queryByRole('button', { name: '仍然保存' })).toBeNull()
  expect(save).not.toHaveBeenCalled()
  click('保存等级')
  fireEvent.click(await screen.findByRole('button', { name: '仍然保存' }))
  await waitFor(() => expect(snapshot.data.observations[1]).toMatchObject({ level: '19' }))
  expect(save).toHaveBeenCalledTimes(1)
})
test('同刻下降只允许补记到两条之间，并保留两条原始等级', async () => {
  snapshot.data.observations = [read('x', '120'), read('y', '20', '10:00', 4)]
  mount()
  click('确实转生，补记 1 级')
  expect(field('等级').readOnly).toBe(true)
  const order = field('同一时刻的记录顺序')
  const right = order.value
  enter('同一时刻的记录顺序', 'last')
  click('保存等级')
  await screen.findByText(/下降记录之前/)
  expect(save).not.toHaveBeenCalled()
  enter('同一时刻的记录顺序', right)
  click('保存等级')
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(3))
  const line = timeline(snapshot.data, now)
  expect(line.mistakes).toHaveLength(0)
  expect(line.rounds[1].points.map((p) => p.level)).toEqual(['1', '20'])
})

function legacyDraft(values: Record<string, string>) {
  snapshot.data.workspace = Object.entries({
    kind: 'level',
    level: '1',
    instant: '2026-11-01T10:00',
    autoTime: '0',
    ...values,
  }).map(([key, value]) => ({ id: 'entry.' + key, value }))
}

test.each(['position', 'reset'])('旧档 %s 按同刻锚点补记，在下降前开启新轮', async (key) => {
  snapshot.data.observations = [read('high', '14289405'), read('obs-1', '14281142', '10:00', 4)]
  legacyDraft({ [key]: 'obs-1' })
  mount()
  expect(field('同一时刻的记录顺序').value).toBe('before:obs-1')
  expect(screen.getByText(/下降 8,263 级/)).toBeTruthy()
  expect(field('等级').readOnly).toBe(key === 'reset')
  enter('备注（选填）', '原时刻补记')
  click('保存等级')
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(3))
  const line = timeline(snapshot.data, now)
  expect(line.points.map((p) => p.level)).toEqual(['14289405', '1', '14281142'])
  expect(line.mistakes).toHaveLength(0)
})

test.each(['position', 'reset'])('旧档 %s 指向已删除的记录时不改为追加', async (key) => {
  snapshot.data.observations = [read('high', '120'), read('other', '20', '10:00', 4)]
  legacyDraft({ [key]: 'obs-1' })
  mount()
  click('保存等级')
  expect((await screen.findByRole('alert')).textContent).toMatch(/失效/)
  expect(save).not.toHaveBeenCalled()
})

test('旧档补记目标已改正时保留草稿并禁止提交', () => {
  snapshot.data.observations = [read('high', '120'), read('obs-1', '130', '10:00', 4)]
  legacyDraft({ reset: 'obs-1', note: '仍待核对' })
  mount()
  expect(field('备注（选填）').value).toBe('仍待核对')
  expect(field('等级').matches(':disabled')).toBe(true)
  expect(screen.getByRole('alert').textContent).toMatch(/失效/)
})

test.each(['position', 'reset'])(
  '旧档 %s 仍有同刻记录但来源修订号不符，需要再次核对',
  async (key) => {
    snapshot.data.observations = [read('high', '120'), read('obs-1', '20', '10:00', 4)]
    snapshot.data.historyRevision = 4
    legacyDraft({ [key]: 'obs-1', revision: '3' })
    mount()
    expect(field('等级').matches(':disabled')).toBe(true)
    click('已核对，沿用本页输入')
    expect(save).not.toHaveBeenCalled()
    click('保存等级')
    await waitFor(() => expect(timeline(snapshot.data, now).mistakes).toHaveLength(0))
  },
)

test('旧档补记原本填写了两次实测之间的时间，保持该时刻', async () => {
  snapshot.data.observations = [read('high', '120', '08:00'), read('obs-1', '20')]
  legacyDraft({ reset: 'obs-1', instant: '2026-11-01T09:30' })
  mount()
  expect(field('记录时间').value).toEqual('2026-11-01T09:30')
  click('保存等级')
  fireEvent.click(await screen.findByRole('button', { name: '跳过' }))
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(3))
  expect(timeline(snapshot.data, now).points[1].at).toBe(
    parseInstant('2026-11-01T09:30').timestamp,
  )
})

test('旧档同刻位置已改时，手动另选位置或时间才可提交', async () => {
  snapshot.data.observations = [read('high', '120'), read('obs-1', '140', '11:00')]
  legacyDraft({ position: 'obs-1', level: '122' })
  mount()
  click('保存等级')
  expect((await screen.findByRole('alert')).textContent).toMatch(/位置已失效/)
  expect(save).not.toHaveBeenCalled()
  enter('记录时间', '2026-11-01T10:30')
  enter('备注（选填）', '已核对时刻')
  click('保存等级')
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(3))
  expect(timeline(snapshot.data, now).points.map((p) => p.level)).toEqual(['120', '122', '140'])
})

test('旧档补记可改在两次实测之间，不能排在下降记录之后', async () => {
  snapshot.data.observations = [read('high', '120', '09:00'), read('obs-1', '20')]
  legacyDraft({ reset: 'obs-1', position: 'last' })
  mount()
  click('保存等级')
  await screen.findByText(/下降记录之前/)
  expect(save).not.toHaveBeenCalled()
  enter('记录时间', '2026-11-01T09:30')
  click('保存等级')
  fireEvent.click(await screen.findByRole('button', { name: '跳过' }))
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(3))
  expect(timeline(snapshot.data, now).mistakes).toHaveLength(0)
})

test('工作簿与非末笔实测不一致时提供受档位和版本约束的核对入口', async () => {
  const calculator = {
    ...example,
    level: '1200000',
    observedAt: '2026-11-01T10:00',
    rebirthAt: '2026-11-01T09:00',
  }
  snapshot.data.observations = [
    read('start', '1', '09:00'),
    { ...read('old +&', '1200001'), calculator },
    {
      ...read('same', '1200002', '10:30'),
      calculator: { ...calculator, level: '1,200,002', observedAt: '2026-11-01T10:30:00' },
    },
    {
      ...read('later', '1200003', '11:00'),
      calculator: { ...calculator, level: '1200003', rebirthAt: '2026-11-01T08:00' },
    },
  ]
  mount()
  const old = within(screen.getByRole('article', { name: /^1,200,001 级/ }))
  expect(old.getByText(/等级与快照不一致/)).toBeTruthy()
  expect(old.getByRole('link', { name: '重新核对实测' }).getAttribute('href')).toBe(
    '/calculator?review=old%20%2B%26&slot=1&revision=1&generation=0#observation',
  )
  const same = within(screen.getByRole('article', { name: /^1,200,002 级/ }))
  expect(same.queryByRole('link', { name: '重新核对实测' })).toBeNull()
  expect(same.queryByText(/每分钟经验 35.58 CC/)).toBeNull()
  fireEvent.click(same.getByText(/详情与修订/))
  expect(await same.findByText(/每分钟经验 35.58 CC/)).toBeTruthy()
  expect(screen.getByText(/观测时间、转生起点与快照不一致/)).toBeTruthy()
})

test('手动记录经对应导入后仍有原文凭据，修订与删除后可继续查看', async () => {
  snapshot.data.observations = [read('manual', '10')]
  snapshot.data.sources = [
    {
      id: 'a'.repeat(64),
      format: 'txt',
      fileName: '游戏记录.txt',
      timeZone: 'Asia/Shanghai',
      rawText: '2026.11.01\n10:00 10',
      matches: [{ line: 2, observationId: 'imported', recordId: 'manual' }],
    },
  ]
  apply(snapshot.data, { type: 'put', fact: read('manual', '12') }, now)
  mount()
  fireEvent.click(screen.getByText(/详情与修订/))
  await screen.findByText(/来源 · 手动记录/)
  await screen.findByText(/游戏记录.txt · 第 2 行/)
  const download = vi.spyOn(files, 'download').mockImplementation(() => {})
  fireEvent.click(screen.getByRole('button', { name: /下载原文/ }))
  expect(download).toHaveBeenCalledWith(
    '导入原文-TXT.txt',
    '2026.11.01\n10:00 10',
    'text/plain;charset=utf-8',
  )
  click('删除')
  click('确认删除')
  fireEvent.click(await screen.findByText(/已删除的记录/))
  await screen.findByText(/游戏记录.txt · 第 2 行/)
})
test('跨时转生需要显式跳过或输入，保存后返回原计划', async () => {
  snapshot.data.observations = [read('x', '120')]
  mount('/records?from=forecast&view=schedule&add=rebirth')
  click('保存等级')
  await screen.findByRole('dialog', { name: '转生前是多少级？' })
  expect(save).not.toHaveBeenCalled()
  click('跳过')
  await waitFor(() =>
    expect(snapshot.data.observations[1]).toMatchObject({
      level: '1',
      confirmedFinalLevel: null,
    }),
  )
  await waitFor(() =>
    expect(screen.getByTestId('path').textContent).toBe('/forecast?view=schedule'),
  )
})
test('外部修订不会覆盖编辑器里的变更，旧版禁止写入', async () => {
  snapshot.data.observations = [read('b', '12')]
  mount('/records?edit=b')
  enter('等级', '11')
  snapshot = { ...snapshot, revision: 2 }
  click('保存修改')
  await screen.findByText(/已更新|已修改|已更改/)
  expect(field('等级').value).toBe('11')
  expect(snapshot.data.observations[0].level).toBe('12')
})
test.each(['edit', 'repair'])(
  '恢复的 %s 草稿经核对才能继续，核对不会直接写历史',
  async (mode) => {
    snapshot.data.observations = [read('first', '200'), read('target', '120', '10:00', 4)]
    const key = 'record-' + mode + ':target'
    snapshot.data.drafts[key] = JSON.stringify({
      recordRevision: 'review:1',
      note: '上次输入',
      ...(mode === 'edit' ? { level: '220' } : {}),
    })
    mount('/records?' + mode + '=target')
    expect(field('等级').matches(':disabled')).toBe(true)
    click('已核对，沿用本页输入')
    expect(save).not.toHaveBeenCalled()
    expect(field('等级').matches(':disabled')).toBe(false)
    expect(field('备注（选填）').value).toEqual('上次输入')
    click(mode === 'edit' ? '保存修改' : '保存等级')
    await waitFor(() => expect(timeline(snapshot.data, now).mistakes).toHaveLength(0))
  },
)

test.each([
  'forecast',
  'forecast&view=query',
  'forecast&view=custom',
  'overview',
  'calculator',
])('从 %s 快记不沿用普通草稿的时间、玩家和识别原文', async (from) => {
  const other = JSON.stringify({
    level: '12',
    at: '2026-10-31T08:30',
    playerId: '0042',
    capture: '旧截图',
  })
  snapshot.data.drafts.record = other
  mount('/records?from=' + from)
  expect(field('等级').value).toBe('')
  expect(screen.getByText(/保存时取当前时间/)).toBeTruthy()
  enter('等级', '33')
  click('保存等级')
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(1))
  expect(snapshot.data.observations[0]).toMatchObject({
    level: '33',
    time: { timestamp: now },
    source: 'manual',
  })
  expect(snapshot.data.observations[0]).not.toHaveProperty('playerId')
  expect(snapshot.data.drafts.record).toBe(other)
  expect(snapshot.data.drafts).toEqual({ record: other })
  const destination = '/' + from.replace('&', '?')
  await waitFor(() => expect(screen.getByTestId('path').textContent).toContain(destination))
})
test('补录历史等级需要先填写具体时刻，并返回原查询', async () => {
  mount('/records?from=forecast&view=query&add=history#entry')
  expect(field('记录时间').value).toBe('')
  enter('等级', '230')
  click('保存等级')
  await screen.findByText(/请填写记录时间/)
  expect(save).not.toHaveBeenCalled()
  enter('记录时间', '2026-10-30T08:30')
  click('保存等级')
  await waitFor(() =>
    expect(screen.getByTestId('path').textContent).toEqual('/forecast?view=query'),
  )
  expect(snapshot.data.observations[0].time).toEqual(parseInstant('2026-10-30T08:30'))
})

test('上次快记仍有内容时可明确重新填写，不动普通草稿', async () => {
  snapshot.data.drafts.record = JSON.stringify({ level: '10' })
  snapshot.data.drafts['record-quick:forecast'] = JSON.stringify({
    level: '12',
    at: '2026-10-31T08:30',
    playerId: '0042',
  })
  mount('/records?from=forecast')
  expect(screen.getByText(/上次快记/)).toBeTruthy()
  click('清空这份草稿')
  expect(field('等级').value).toBe('')
  enter('等级', '44')
  click('保存等级')
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(1))
  expect(snapshot.data.observations[0]).not.toHaveProperty('playerId')
  expect(snapshot.data.observations[0].time.timestamp).toBe(now)
  expect(snapshot.data.drafts.record).toBe(JSON.stringify({ level: '10' }))
})
test('被删除或其他档位的编号不可误作新建', () => {
  snapshot.data.observations = [read('b', '12')]
  mount('/records?edit=b&slot=2')
  expect(screen.getByRole('alert').textContent).toMatch(/找不到/)
  expect(screen.queryByLabelText('等级')).toBeNull()
})

test('相同等级撞时先核对，调整顺序必须重新选择。独立 1 级只开预期的一轮', async () => {
  snapshot.data.observations = [read('start', '1'), read('higher', '500', '10:00', 4)]
  mount()
  enter('等级', '1')
  enter('记录时间', '2026-11-01T10:00')
  click('保存等级')
  await screen.findByRole('button', { name: '独立记录，保留两条' })
  enter('同一时刻的记录顺序', 'before:higher')
  expect(screen.queryByRole('button', { name: '独立记录，保留两条' })).toBeNull()
  click('保存等级')
  fireEvent.click(await screen.findByRole('button', { name: '独立记录，保留两条' }))
  fireEvent.click(await screen.findByRole('button', { name: '跳过' }))
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(3))
  const result = timeline(snapshot.data, now)
  expect(result.rounds).toHaveLength(2)
  expect(result.current?.points.map((point) => point.level)).toEqual(['1', '500'])
})

test('同刻改序需单独确认，确认前保留原序，改序记录可撤销', async () => {
  snapshot.data.observations = [read('a', '20'), read('b', '30', '10:00', 4)]
  mount()
  const second = within(screen.getByRole('article', { name: /^30 级/ }))
  fireEvent.click(second.getByRole('button', { name: '前移' }))
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(second.getByRole('button', { name: '确认前移' }))
  await waitFor(() =>
    expect(timeline(snapshot.data, now).points.map((p) => p.level)).toEqual(['30', '20']),
  )
  expect(snapshot.data.observations[1].revisions?.[0].row.sequence).toBe(4)
  fireEvent.click(second.getByText(/详情与修订/))
  fireEvent.click(await second.findByRole('button', { name: '撤销上次修改' }))
  fireEvent.click(second.getByRole('button', { name: '确认撤销修改' }))
  await waitFor(() =>
    expect(timeline(snapshot.data, now).points.map((p) => p.level)).toEqual(['20', '30']),
  )
  expect(snapshot.data.observations[1].revisions).toHaveLength(2)
})

test('来源丢失时旧档编辑只显示原输入，不改动记录或创建新行', () => {
  snapshot.data.workspace = [
    { id: 'entry.existing', value: '1' },
    { id: 'entry.level', value: '42' },
  ]
  mount()
  expect(field('等级').value).toBe('42')
  expect(field('等级').matches(':disabled')).toBe(true)
  expect(screen.getByRole('alert').textContent).toMatch(/仅供核对/)
  expect(save).not.toHaveBeenCalled()
})

test('筛选与分页按本档保留，搜索只在本次列表生效', async () => {
  snapshot.data.observations = Array.from({ length: 21 }, (_, i) => ({
    ...read('obs' + i, String(i + 1), '10:00', 2 * i + 2),
    playerName: '小猫',
    note: '挂机',
  }))
  mount('/records#history')
  expect(screen.getAllByRole('article')).toHaveLength(20)
  click('下一页')
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByRole('article').textContent).toContain('21 级')
  enter('搜索记录', '２１级 小猫 挂机')
  await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1))
  enter('按日期筛选', '2026-11-02')
  await screen.findByText('没有符合筛选条件的记录。')
  expect(snapshot.data.drafts.filter).not.toContain('小猫')
  cleanup()
  mount('/records?record=obs20&slot=1#history')
  expect(screen.getByRole('article').textContent).toContain('21 级')
  fireEvent.click(screen.getByRole('link', { name: '返回历史列表' }))
  expect(field('按日期筛选').value).toBe('2026-11-02')
  expect(field('搜索记录').value).toBe('')
  click('清除筛选')
  await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(20))
})

test('回拨的 01:30 未指定偏移前不写入，选择较晚时刻后保存真正的 UTC 时间', async () => {
  snapshot.data.settings.timeZone = 'America/New_York'
  mount()
  enter('等级', '123')
  enter('记录时间', '2026-11-01T01:30')
  click('保存等级')
  expect((await screen.findByRole('alert')).textContent).toContain('偏移')
  expect(save).not.toHaveBeenCalled()
  enter('UTC 偏移', '-05:00')
  click('保存等级')
  await waitFor(() =>
    expect(snapshot.data.observations[0]?.time.timestamp).toBe(Date.parse('2026-11-01T06:30Z')),
  )
})

test('只知道秘境变化的日期时不创建午夜事件，旧档修订仍保留日期精度', async () => {
  mount('/records?add=realm_change')
  enter('秘境', '遗忘次元')
  enter('遗忘次元阶段', '异能 IV')
  fireEvent.click(field('只确定日期'))
  enter('记录日期', '2026-10-19')
  click('保存事件')
  await waitFor(() =>
    expect(snapshot.data.events[0]).toMatchObject({
      type: 'realm_change',
      realmName: '遗忘次元 · 异能 IV',
      time: { date: '2026-10-19', precision: 'date' },
    }),
  )
  expect(snapshot.data.events[0].time).not.toHaveProperty('timestamp')
  const target = within(await screen.findByRole('article', { name: /异能 IV/ }))
  fireEvent.click(target.getByRole('link', { name: '编辑' }))
  enter('备注（选填）', '时间待核对')
  click('保存修改')
  await waitFor(() =>
    expect(snapshot.data.events[0].revisions?.[0].row.time.precision).toBe('date'),
  )
})

test('截图核对填入后仍需保存，手动修正保留原文、玩家编号和经验', async () => {
  mount('/records?capture=1')
  click('模拟填入')
  expect(save).not.toHaveBeenCalled()
  expect(field('玩家 ID').value).toBe('0009')
  expect(field('等级').value).toBe('3033')
  enter('等级', '3,034级')
  enter('玩家名', '更新')
  click('保存等级')
  await waitFor(() =>
    expect(snapshot.data.observations[0]).toMatchObject({
      source: 'screenshot',
      screenshotText: '照片原始文字',
      level: '3034',
      playerName: '更新',
      playerId: '0009',
      calculatorReading: { experiencePerMinute: '92.62', experienceUnit: 'M' },
    }),
  )
})
test('玩家 ID 冲突后可修正重试，失败不落库', async () => {
  snapshot.data.observations = [{ ...read('x', '110'), playerId: '009' }]
  mount()
  enter('等级', '150')
  fireEvent.click(screen.getByText('战斗信息与秘境（选填）'))
  enter('玩家 ID', '9')
  click('保存等级')
  await screen.findByText(/玩家 ID .*不一致/)
  expect(save).not.toHaveBeenCalled()
  expect(field('等级').value).toBe('150')
  enter('玩家 ID', '009')
  click('保存等级')
  await waitFor(() => expect(snapshot.data.observations).toHaveLength(2))
})
test('从手动时刻恢复自动，使用提交的整秒时间并去掉同刻位置', async () => {
  snapshot.data.observations = [read('x', '20')]
  mount()
  enter('等级', '30')
  enter('记录时间', '2026-11-01T10:00')
  enter('同一时刻的记录顺序', 'before:x')
  click('恢复自动时间')
  expect(screen.queryByLabelText('同一时刻的记录顺序')).toBeNull()
  vi.spyOn(Date, 'now').mockReturnValue(now + 12678)
  click('保存等级')
  await waitFor(() => expect(snapshot.data.observations[1]?.time.timestamp).toBe(now + 12000))
})

test('从日程补记终点实测时才展开面板与余额，普通另记草稿独立保留', async () => {
  snapshot.data.drafts.record = JSON.stringify({ level: '20' })
  mount('/records?from=forecast&view=schedule')
  enter('等级', '500')
  enter('攻击力原值', '123')
  enter('持有神力', '1.25')
  enter('持有神力单位', 'AA')
  click('保存等级')
  await waitFor(() =>
    expect(snapshot.data.observations[0]).toMatchObject({
      level: '500',
      observedPanel: { attack: '123' },
      observedBalanceRaw: '1250000000000000000',
    }),
  )
  await waitFor(() =>
    expect(screen.getByTestId('path').textContent).toBe('/forecast?view=schedule'),
  )
  expect(snapshot.data.drafts.record).toBe(JSON.stringify({ level: '20' }))
})

test('仅日期事件可集中核对，改为具体时刻不自动填入当前钟点', async () => {
  snapshot.data.observations = [read('later', '80')]
  snapshot.data.events = [
    {
      type: 'realm_change',
      realmName: '遗忘 IV',
      id: 'day',
      source: 'manual',
      sequence: 0,
      time: { date: '2026-10-19', precision: 'date', timeZone: 'Asia/Shanghai' },
    },
  ]
  mount('/records#history')
  enter('按类型筛选', 'date')
  expect(screen.queryByRole('article', { name: /80 级/ })).toBeNull()
  const row = within(screen.getByRole('article', { name: /遗忘 IV/ }))
  fireEvent.click(row.getByRole('link', { name: '编辑' }))
  fireEvent.click(field('只确定日期'))
  expect(field('记录时间').value).toBe('')
  click('保存修改')
  await screen.findByText(/请填写记录时间/)
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(field('只确定日期'))
  expect(field('记录日期').value).toBe('2026-10-19')
  fireEvent.click(field('只确定日期'))
  enter('记录时间', '2026-10-19T09:30')
  click('保存修改')
  await waitFor(() =>
    expect(snapshot.data.events[0].time).toMatchObject({
      timestamp: parseInstant('2026-10-19T09:30').timestamp,
    }),
  )
  expect(snapshot.data.events[0].revisions?.[0].row.time.precision).toBe('date')
  await screen.findByLabelText('搜索记录')
  expect(screen.queryByRole('article', { name: /遗忘 IV/ })).toBeNull()
})

test.each([true, false])('撤销确认列出待还原的余额，含到账修改 %s', async (receipt) => {
  const { data } = snapshot
  const event = {
    id: 'reset',
    type: 'rebirth' as const,
    sequence: 0,
    source: 'manual' as const,
    time: read('x', '1').time,
    actualSettledPowerRaw: '10',
  }
  const balance = {
    type: 'balance' as const,
    eventId: event.id,
    phase: 'afterSettlement' as const,
    powerRaw: '110',
  }
  apply(data, { type: 'put', fact: event }, now - 10)
  apply(data, balance, now - 10)
  if (receipt)
    apply(data, { type: 'put', fact: { ...event, actualSettledPowerRaw: '20' } }, now - 1)
  apply(data, { ...balance, powerRaw: '120' }, now - 1)
  mount()
  const reset = within(screen.getByRole('article', { name: /^转生/ }))
  fireEvent.click(reset.getByText(/详情与修订/))
  fireEvent.click(await reset.findByRole('button', { name: '撤销上次修改' }))
  expect(reset.getByText(/结算后余额.*110/)).toBeDefined()
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(reset.getByRole('button', { name: '确认撤销修改' }))
  await waitFor(() => expect(snapshot.data.balances[0].versions.at(-1)?.powerRaw).toBe('110'))
  expect(snapshot.data.events[0]).toMatchObject({ actualSettledPowerRaw: '10' })
})

test.each(['/records#import', '/records#ledger', '/records?transaction=upgrade#ledger'])(
  '专题页 %s 可直达全部历史，不重复挂载列表',
  (url) => {
    snapshot.data.observations = [read('a', '100')]
    mount(url)
    expect(screen.queryByRole('article')).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: '全部历史' }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
  },
)
test('常用页只列最近五笔，全部历史可筛选并显示条件', () => {
  snapshot.data.observations = Array.from({ length: 8 }, (_, i) =>
    read('row' + i, String(i + 10), '10:0' + i, i + 1),
  )
  mount()
  expect(screen.getAllByRole('article')).toHaveLength(5)
  expect(screen.getAllByRole('article')[0].textContent).toMatch(/^17 级/)
  expect(screen.queryByRole('article', { name: /^10 级/ })).toBeNull()
  expect(screen.queryByLabelText('搜索记录')).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '全部历史' }))
  expect(screen.getAllByRole('article')).toHaveLength(8)
  const toggle = screen.getByText('筛选')
  expect(toggle.closest('details')?.open).toBe(false)
  fireEvent.click(toggle)
  enter('按日期筛选', '2026-11-01')
  fireEvent.click(toggle)
  expect(toggle.textContent).toContain('2026-11-01')
})

test('删除确认遇到同修订号的新一代档案时失效', () => {
  snapshot.data.observations = [read('a', '10')]
  const tab = mount()
  click('删除')
  snapshot = { ...snapshot, generation: snapshot.generation + 1 }
  tab.rerender(
    <MemoryRouter initialEntries={['/records']}>
      <Records />
      <Path />
    </MemoryRouter>,
  )
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: '确认删除' })
  expect(confirm.disabled).toBe(true)
  expect(screen.getByText('本档已更新，请取消后重新核对。')).toBeTruthy()
  fireEvent.click(confirm)
  expect(save).not.toHaveBeenCalled()
})

test('全部历史独立显示，编辑返回保留搜索和快记草稿', async () => {
  snapshot.data.observations = [read('a', '10'), read('b', '12', '10:30')]
  mount()
  enter('等级', '250')
  fireEvent.click(screen.getByRole('link', { name: '全部历史' }))
  expect(screen.queryByLabelText('等级')).toBeNull()
  enter('搜索记录', '12级')
  await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1))
  fireEvent.click(screen.getByRole('link', { name: '编辑' }))
  expect(field('等级').value).toBe('12')
  click('取消编辑')
  expect(field('搜索记录').value).toBe('12级')
  fireEvent.click(screen.getByRole('link', { name: '记录等级' }))
  expect(field('等级').value).toBe('250')
})

test('从预测页进入历史再编辑，取消先回历史，再返回原预测页', () => {
  snapshot.data.observations = [read('a', '10')]
  mount('/records?from=forecast&view=custom#history')
  fireEvent.click(screen.getByRole('link', { name: '编辑' }))
  click('取消编辑')
  expect(screen.getByLabelText('搜索记录')).toBeTruthy()
  expect(screen.getByRole('link', { name: '返回预测' }).getAttribute('href')).toBe(
    '/forecast?view=custom',
  )
})

test('近期简表省去紧邻首行的上次等级，玩家与经验保留在详情和全部历史', async () => {
  snapshot.data.observations = [
    {
      ...read('a', '12'),
      playerName: '玩家甲',
      playerId: '007',
      calculatorReading: { experiencePerMinute: '12', experienceUnit: 'M' },
    },
  ]
  mount()
  const brief = within(screen.getByRole('article'))
  expect(screen.queryByText('上次记录 12 级')).toBeNull()
  expect(brief.queryByText(/玩家甲|每分钟经验/)).toBeNull()
  fireEvent.click(brief.getByText(/详情与修订/))
  expect(await brief.findByText(/玩家甲 · ID 007/)).toBeTruthy()
  expect(brief.getByText('每分钟经验 12 M')).toBeTruthy()
  fireEvent.click(brief.getByText(/详情与修订/))
  await waitFor(() => expect(brief.queryByText(/玩家甲/)).toBeNull())
  fireEvent.click(screen.getByRole('link', { name: '全部历史' }))
  expect(screen.getByText('玩家甲 · ID 007')).toBeTruthy()
  expect(screen.getByText('每分钟经验 12 M')).toBeTruthy()
})
