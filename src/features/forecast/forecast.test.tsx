// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { useState } from 'react'
import historyText from '../../../fixtures/level_history_2026.txt?raw'
import { growthProjection } from '../../domain/roundTrend'
import { parseText } from '../../domain/text'
import { fireEvent, cleanup, render, screen, within, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFields } from '../../app/drafts'
import { blank, type Entry, type Snapshot } from '../../domain/model'
import { parseInstant } from '../../domain/time'
import { confirmedRealm, timeline } from '../../domain/timeline'
import { checks } from '../../domain/checks'
import Forecast from '../forecast'
import { Projections } from '../overview/Projections'

let current: Snapshot
let asOf: number
let rejectSave: boolean

function useScenario(key: string) {
  const [fields, update] = useState(() => readFields(current.data, key))
  const patch = (values: Record<string, string>) =>
    update((previous) => ({ ...previous, ...values }))
  return {
    fields,
    patch,
    set: (name: string, value: string) => patch({ [name]: value }),
    conflict: false,
  }
}

async function record(entry: Entry, expected: Snapshot) {
  if (rejectSave || expected !== current) throw Error('存档已被修改，请重试。')
  const data = { ...current.data, entries: [...current.data.entries, entry] }
  current = { ...current, data, revision: current.revision + 1 }
}

vi.mock('../../app/context', () => ({
  useApp: () => ({
    data: current.data,
    snapshot: current,
    line: timeline(current.data, asOf),
    asOf,
    record,
    busy: false,
  }),
  useFields: useScenario,
}))

function add(at: string, level: string, playerId?: string) {
  const sequence = current.data.observations.length
  current.data.observations.push({
    sequence,
    id: 'p' + sequence,
    source: 'manual',
    time: parseInstant(at),
    level,
    playerId,
  })
}

const page = (route = '/forecast') => (
  <MemoryRouter initialEntries={[route]}>
    <Forecast />
  </MemoryRouter>
)
const results = () => screen.getByRole('region', { name: '历史预测结果' })
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name)
const change = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } })
const saveButton = /^保存 .* 的预测$/
const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>('button', { name })
const jump = (name: string) => fireEvent.click(screen.getByRole('link', { name }))
const now = (clock: string) => {
  asOf = parseInstant(clock).timestamp
  vi.setSystemTime(asOf)
}

beforeEach(() => {
  current = { generation: 1, revision: 0, slot: '1', data: blank() }
  rejectSave = false
  now('2026-12-11 03:00')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('空档可录入，同档目标手填覆盖和跟随计算器能互相切换', () => {
  current.data.drafts.calculator = '{"levelOverride":"2000000"}'
  render(page())
  expect(field('预测目标等级').value).toBe('2000000')
  change('预测目标等级', '2200000')
  expect(field('预测目标等级').value).toBe('2200000')
  fireEvent.click(button('跟随计算器'))
  expect(field('预测目标等级').value).toBe('2000000')
  expect(screen.getByRole('link', { name: '记录当前等级' }).getAttribute('href')).toContain(
    'from=forecast',
  )
  expect(results().textContent).toContain('观测不足')
  expect(screen.queryByText(saveButton)).toBeNull()
})

it('已达标与输入错误不抹去独立的次日结果，自填速度只在情景生效', () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  render(page())
  change('预测目标等级', '1600000')
  expect(results().textContent).toContain('记录时已达到')
  change('预测目标等级', '0')
  expect(results().textContent).toContain('输入待核对')
  expect(within(results()).getByText(/预计 2,450,603 级/)).toBeTruthy()
  change('预测目标等级', '2000000')
  jump('应用自定义取样')
  change('估算方式', 'MANUAL_SCENARIO')
  change('假设速率（AA/天）', '3.087')
  expect(results().textContent).toContain('约 24 小时')
  change('假设速率（AA/天）', '-1')
  expect(results().textContent).toContain('输入待核对')
  expect(results().textContent).not.toContain('约 24 小时')
  jump('本轮预测')
  expect(field('预测目标等级').value).toBe('2000000')
  expect(results().textContent).not.toContain('输入待核对')
})

it('自定义时长按实测起算，神力反查保留最低整数等级和原始立方值', () => {
  add('2026-12-11 02:00', '1000000')
  render(page('/forecast?view=custom'))
  change('估算方式', 'MANUAL_SCENARIO')
  change('假设速率（AA/天）', '7')
  change('预测类型', 'time')
  expect(results().textContent).toContain('预计 2,000,000 级')
  expect(results().textContent).toContain('8000000000000000000')
  change('时间输入方式', 'at')
  change('预计到（Asia/Shanghai）', '2026-12-11T01:00')
  expect(results().textContent).not.toContain('预计 2,000,000 级')
  change('预测类型', 'power')
  change('目标理论神力', '1.000000000000000001')
  expect(results().textContent).toContain('最低等级 1,000,001 级')
  expect(screen.queryByText(saveButton)).toBeNull()
})

it('刚转生时手填速度最后一位的变化会重新计算次日等级', () => {
  current.data.events.push({
    type: 'rebirth',
    id: 'r1',
    source: 'manual',
    sequence: 1,
    time: parseInstant('2026-12-11 02:00'),
  })
  render(page('/forecast?view=custom'))
  change('预测类型', 'time')
  change('估算方式', 'MANUAL_SCENARIO')
  change('假设速率（AA/天）', '1.000006000012000006')
  expect(results().textContent).toContain('预计 1,000,001 级')
  change('假设速率（AA/天）', '１．０００００６００００１２０００００７')
  expect(results().textContent).toContain('预计 1,000,002 级')
  expect(results().textContent).toContain('1000006000012000008')
  change('假设速率（AA/天）', '.999999999999999998')
  expect(results().textContent).toContain('预计 999,999 级')
  change('假设速率（AA/天）', '.999999999999999999')
  expect(results().textContent).toContain('预计 1,000,000 级')
})

it('已过时刻遇到等级下降优先核对原档记录，不重复给补记入口', () => {
  add('2026-12-01 00:00', '1')
  add('2026-12-01 10:00', '400')
  add('2026-12-01 20:00', '390')
  render(page('/forecast?view=query'))
  expect(results().textContent).toContain('下降 10 级')
  expect(screen.getByRole('link', { name: '核对等级下降' }).getAttribute('href')).toContain(
    'decline=p2',
  )
  expect(screen.getByRole('link', { name: '核对等级下降' }).getAttribute('href')).toBe(
    '/records?from=forecast&view=query&decline=p2&slot=1',
  )
  expect(screen.queryByText('记录当前等级')).toBeNull()
  expect(screen.queryByText('补记当前等级')).toBeNull()
})

it('混合档拒绝预测保存，保留记录核对入口', () => {
  add('2026-12-11 00:00', '1600000', '001')
  add('2026-12-11 02:00', '1700000', '1')
  render(page())
  expect(results().textContent).toContain('玩家 ID')
  expect(screen.queryByText(saveButton)).toBeNull()
})

it('保存失败可重试，点击时冻结显示的 24 小时目标；到时用末条实测对账', async () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  const view = render(page())
  rejectSave = true
  fireEvent.click(button(saveButton))
  expect((await screen.findByRole('alert')).textContent).toContain('重试')
  expect(current.data.entries).toHaveLength(0)
  rejectSave = false
  fireEvent.click(button(saveButton))
  await waitFor(() => expect(button('已保存预测').disabled).toBe(true))
  expect(checks(current.data, asOf)).toMatchObject([
    { level: '2450603', targetAt: parseInstant('2026-12-12 02:00').timestamp },
  ])
  add('2026-12-12 02:00', '2450603')
  add('2026-12-12 02:00', '2450620')
  now('2026-12-12 02:05')
  view.rerender(page())
  expect(screen.getByRole('region', { name: '预测对账' }).textContent).toContain(
    '实测比预测高 17 级',
  )
})

it('概览对账按查看分钟起算，已过目标时刻禁止晚存', async () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  now('2026-12-11 03:10:59')
  render(
    <MemoryRouter>
      <Projections
        projection={growthProjection(timeline(current.data, asOf))}
        hours={6}
        choose={vi.fn()}
      />
    </MemoryRouter>,
  )
  vi.setSystemTime(parseInstant('2026-12-12 03:10').timestamp)
  fireEvent.click(button(saveButton))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(current.data.entries).toHaveLength(0)
})

it('公开历史同时核对实测、定时等级、目标时间，后续记录不提前显示', async () => {
  vi.stubGlobal('crypto', webcrypto)
  now('2026-12-08 10:02')
  current.data.observations = (
    await parseText(historyText, 'txt', current.data.settings.timeZone)
  ).rows
  current.data.events = [confirmedRealm()]
  current.data.workspace = [{ id: 'prediction.level', value: '14000000' }]
  render(page())
  expect(field('预测目标等级').value).toBe('14000000')
  for (const value of [
    '12,904,900 级',
    '约 37.7 小时',
    '378.707 AA/天',
    '跨轮拟合',
    '预计 13,621,295 级',
    '2.527 BB',
    '届时距目标约 378,705 级',
  ]) {
    expect(results().textContent).toContain(value)
  }
  expect(results().textContent).not.toContain('14,281,142')
  jump('应用自定义取样')
  change('估算方式', 'RECENT')
  change('使用最近多少小时的记录', '1')
  expect(results().textContent).toContain('最近 1 小时')
  expect(results().textContent).not.toContain('约 37.7 小时')
  fireEvent.click(button('恢复默认设置'))
  expect(field('估算方式').value).toBe('RECENT')
  expect(results().textContent).not.toContain('最近 1 小时')
  change('估算方式', 'AUTO')
  expect(results().textContent).toContain('约 37.7 小时')
})

it('只在定时推算时标为初步估算，查询零时长保留实测精度', () => {
  add('2026-12-11 02:00', '5744758')
  render(page())
  expect(results().textContent).toContain('初步估算')
  expect(results().textContent).toContain('5,744,758 级')
  expect(results().textContent).toContain('预计约 645 万级')
  expect(results().textContent).not.toContain('6,450,133')
  change('预测类型', 'time')
  change('从上次记录起经过的小时数', '0')
  expect(results().textContent).not.toContain('初步估算')
  expect(results().textContent).toContain('实测 5,744,758 级')
  expect(results().textContent).not.toContain('预计神力增速')
})

it('已过目标与次日仅给一次补记，过去的条件估计不可保存', () => {
  add('2026-12-08 00:00', '1600000')
  add('2026-12-08 02:00', '1700000')
  current.data.workspace = [{ id: 'prediction.level', value: '1700001' }]
  render(page())
  expect(results().textContent).toContain('原预计时刻已过')
  expect(results().textContent).not.toContain('从现在起还需')
  expect(screen.getByRole('link', { name: '补记当前等级' }).getAttribute('href')).toBe(
    '/calculator?from=forecast&quick=1#observation',
  )
  expect(screen.queryByText('记录当前等级')).toBeNull()
  expect(screen.queryByRole('button', { name: saveButton })).toBeNull()
})

it('信息不足时的失败不清空精确门槛，输入不得突破神力精度', () => {
  add('2026-12-11 02:00', '1000000')
  render(page('/forecast?view=custom'))
  change('估算方式', 'SEGMENT_AVG')
  change('预测类型', 'power')
  change('目标理论神力', '1.000000000000000001')
  expect(results().textContent).toContain('最低等级 1,000,001 级')
  expect(screen.getByRole('region', { name: '预测结果' }).textContent).toContain('本段')
  expect(results().textContent).not.toContain('预计到达时间')
  change('目标理论神力', '1.0000000000000000001')
  expect(results().textContent).not.toContain('最低等级')
  expect(results().textContent).toContain('输入待核对')
})

it('概览跨分钟保存以页面展示为准，两种对账共存且能展开核对', async () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  now('2026-12-11 03:10:59')
  const view = render(
    <MemoryRouter>
      <Projections
        projection={growthProjection(timeline(current.data, asOf))}
        hours={6}
        choose={vi.fn()}
      />
    </MemoryRouter>,
  )
  vi.setSystemTime(asOf + 2000)
  fireEvent.click(button(saveButton))
  await waitFor(() => expect(button('已保存预测').disabled).toBe(true))
  view.unmount()
  now('2026-12-11 03:11:03')
  const main = render(page())
  fireEvent.click(button(saveButton))
  await waitFor(() => expect(button('已保存预测').disabled).toBe(true))
  expect(checks(current.data, asOf)).toMatchObject([
    { scope: 'forecast', targetAt: parseInstant('2026-12-12 02:00').timestamp },
    { scope: 'overview', targetAt: parseInstant('2026-12-12 03:10').timestamp },
  ])
  add('2026-12-12 01:00', '2450000')
  add('2026-12-12 03:10', '2600000')
  now('2026-12-12 04:00')
  main.rerender(page())
  fireEvent.click(button('查看全部 2 份对账'))
  const receipts = within(screen.getByRole('region', { name: '预测对账' })).getAllByRole(
    'article',
  )
  expect(receipts[0].textContent).toContain('插值比预测高')
  expect(receipts[1].textContent).toContain('实测比预测高')
  expect(receipts[1].textContent).toContain('2,600,000 级')
})

it('转生形成的预测起点在零时长回查中不能标作等级实测', () => {
  current.data.events.push({
    type: 'rebirth',
    id: 'r1',
    source: 'manual',
    sequence: 1,
    time: parseInstant('2026-12-11 02:00'),
  })
  render(page('/forecast?view=query'))
  change('从上次记录起经过的小时数', '0')
  const summary = screen.getByRole('region', { name: '预测结果' })
  expect(summary.textContent).toContain('转生起点')
  expect(summary.textContent).not.toContain('实测 1 级')
})

it('失败提示仅对应按下保存时的那次预测，新目标可独立重试', async () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  const overview = () => (
    <MemoryRouter>
      <Projections
        projection={growthProjection(timeline(current.data, asOf))}
        hours={24}
        choose={vi.fn()}
      />
    </MemoryRouter>
  )
  const view = render(overview())
  rejectSave = true
  fireEvent.click(button(saveButton))
  expect(await screen.findByRole('alert')).toBeTruthy()
  now('2026-12-11 03:01')
  view.rerender(overview())
  expect(screen.queryByRole('alert')).toBeNull()
  expect(button(saveButton).disabled).toBe(false)
})

it('本轮目标显示实测缺口，保留超过安全整数的等级差', () => {
  add('2026-12-11 02:00', '5')
  render(page())
  change('预测目标等级', '9007199254740998')
  expect(results().textContent).toContain('目标 9,007,199,254,740,998 级')
  expect(results().textContent).toContain('距目标还差 9,007,199,254,740,993 级')
  change('预测目标等级', '5')
  expect(results().textContent).not.toContain('距目标还差')
})

it('预测页可直达计算器目标字段，环境切换后不沿用旧速度', () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  current.data.events.push({
    type: 'realm_change',
    id: 'realm',
    source: 'manual',
    sequence: 2,
    time: parseInstant('2026-12-11 02:30'),
    realmName: '甲',
  })
  render(page())
  expect(screen.getByRole('link', { name: '核对计算器目标' }).getAttribute('href')).toBe(
    '/calculator#goal',
  )
  change('预测目标等级', '2000000')
  expect(results().textContent).toContain('上次记录后环境已变化')
  expect(results().textContent).not.toContain('预计到达时间')
  expect(screen.getAllByRole('link', { name: '记录当前等级' })).toHaveLength(1)
})

it('自定义情景只保存从实测起算的次日读数，核对时沿用当时的预测', async () => {
  add('2026-12-11 02:00:15', '1000000')
  const view = render(page('/forecast?view=custom'))
  change('估算方式', 'MANUAL_SCENARIO')
  change('假设速率（AA/天）', '7')
  change('预测目标等级', '2000000')
  expect(results().textContent).toContain('约 24 小时')
  expect(screen.queryByText(saveButton)).toBeNull()
  change('预测类型', 'time')
  expect(results().textContent).toContain('预计 2,000,000 级')
  fireEvent.click(button(saveButton))
  await waitFor(() => expect(button('已保存预测').disabled).toBe(true))
  view.rerender(page('/forecast?view=custom'))
  expect(checks(current.data, asOf)).toMatchObject([
    {
      scope: 'forecast',
      level: '2000000',
      model: 'manual_scenario_v1',
      originAt: parseInstant('2026-12-11 02:00:15').timestamp,
      targetAt: parseInstant('2026-12-12 02:00:15').timestamp,
    },
  ])
  const history = screen.getByRole('region', { name: '预测对账' })
  expect(history.textContent).toContain('预测 2,000,000 级')
  change('假设速率（AA/天）', '26')
  expect(results().textContent).toContain('预计 3,000,000 级')
  expect(button(saveButton).disabled).toBe(false)
  expect(history.textContent).toContain('预测 2,000,000 级')
  add('2026-12-12 02:00:15', '2000007')
  now('2026-12-12 02:00:15')
  view.rerender(page('/forecast?view=custom'))
  expect(history.textContent).toContain('实测比预测高 7 级')
})

it('指定日期时间只开放精确的 24 小时对账，跨页可回看，过期时只给一个补记入口', async () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00:15', '1700000')
  const view = render(page('/forecast?view=query'))
  change('时间输入方式', 'at')
  for (const second of ['14', '16']) {
    change('预计到（Asia/Shanghai）', '2026-12-12T02:00:' + second)
    expect(screen.queryByText(saveButton)).toBeNull()
  }
  change('预计到（Asia/Shanghai）', '2026-12-12T02:00:15')
  fireEvent.click(button(saveButton))
  await waitFor(() => expect(button('已保存预测').disabled).toBe(true))
  view.rerender(page('/forecast?view=query'))
  const history = () => screen.getByRole('region', { name: '预测对账' })
  expect(history().textContent).toContain('2026-12-12 02:00:15')
  jump('应用自定义取样')
  expect(history().textContent).toContain('等待目标时刻')
  change('预测类型', 'time')
  now('2026-12-12 02:00:15')
  view.rerender(page('/forecast?view=query'))
  expect(screen.queryByText('已保存预测')).toBeNull()
  expect(screen.queryByText(saveButton)).toBeNull()
  expect(screen.getByRole('link', { name: '补记当前等级' }).getAttribute('href')).toBe(
    '/calculator?from=forecast&view=custom&quick=1#observation',
  )
  expect(screen.queryByText('记录当前等级')).toBeNull()
  now('2026-12-12 02:00:16')
  view.rerender(page('/forecast?view=query'))
  expect(
    within(history()).getByRole('link', { name: '补录历史等级' }).getAttribute('href'),
  ).toBe('/records?from=forecast&view=custom&add=history#entry')
})

it('恢复估算范围保留手填速度、目标与模式，科学记数法不丢失最后一位', () => {
  add('2026-12-11 02:00', '1')
  render(page('/forecast?view=custom'))
  change('估算方式', 'MANUAL_SCENARIO')
  change('假设速率（AA/天）', '1000006000012000007e-18')
  change('预测类型', 'time')
  change('从上次记录起经过的小时数', '2.4E+1')
  change('多久没记等级就提醒（小时）', '2')
  fireEvent.click(button('恢复默认设置'))
  expect(field('多久没记等级就提醒（小时）').value).not.toBe('2')
  expect(field('估算方式').value).toBe('MANUAL_SCENARIO')
  expect(field('假设速率（AA/天）').value).toBe('1000006000012000007e-18')
  expect(field('从上次记录起经过的小时数').value).toBe('2.4E+1')
  expect(results().textContent).toContain('预计 1,000,002 级')
})

it('旧档中的未知估算方式保留原值，可主动改选，不误导为自动估算', () => {
  add('2026-12-11 02:00', '1000000')
  current.data.workspace = [{ id: 'prediction.mode', value: 'future_mode' }]
  render(page('/forecast?view=custom'))
  expect(field('估算方式').value).toBe('future_mode')
  expect(results().textContent).toContain('future_mode')
  expect(results().textContent).toContain('请选择有效的估算方式')
  change('估算方式', 'AUTO')
  expect(results().textContent).not.toContain('future_mode')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('自定义样本不足可记录并返回原视图，已达标或输入错误时不误导补记', () => {
  add('2026-12-11 02:00', '1000000')
  render(page('/forecast?view=custom'))
  change('预测目标等级', '2000000')
  for (const mode of ['SEGMENT_AVG', 'RECENT', 'UNIMODAL_TAIL', 'LATEST_ADJACENT']) {
    change('估算方式', mode)
    expect(screen.getByRole('link', { name: '记录当前等级' }).getAttribute('href')).toBe(
      '/records?from=forecast&view=custom',
    )
  }
  change('预测目标等级', '1000000')
  expect(screen.queryByText('记录当前等级')).toBeNull()
  change('预测目标等级', '0')
  expect(screen.queryByText('记录当前等级')).toBeNull()
  change('预测类型', 'time')
  change('时间输入方式', 'at')
  change('预计到（Asia/Shanghai）', '2026-12-11T01:00')
  expect(screen.queryByText('记录当前等级')).toBeNull()
})

it('最近一笔不足一分钟仍按查看时刻另报剩余时间', () => {
  add('2026-12-11 02:59:30', '1000000')
  render(page('/forecast?view=custom'))
  change('估算方式', 'MANUAL_SCENARIO')
  change('假设速率（AA/天）', '6720')
  change('预测目标等级', '2000000')
  expect(results().textContent).toContain('从实测到目标约 2 分钟')
  expect(results().textContent).toContain('从现在起还需 约 1 分钟')
})

it('旧档明确清空经验目标时指明需要核对的输入，手填目标可临时覆盖', () => {
  current.data.workspace = [
    { id: 'target.exp', value: '' },
    { id: 'target.attack', value: '1' },
  ]
  add('2026-12-11 02:00', '1000000')
  render(page())
  expect(field('预测目标等级').value).toBe('')
  expect(results().textContent).toContain('请填写经验目标或跟随暴击伤害目标')
  expect(screen.getByRole('link', { name: '核对计算器目标' }).getAttribute('href')).toBe(
    '/calculator#goal',
  )
  change('预测目标等级', '1200000')
  expect(results().textContent).not.toContain('请填写经验目标')
  fireEvent.click(button('跟随计算器'))
  expect(results().textContent).toContain('请填写经验目标')
})

it('普通查询保留旧档已选目标等级类型，可直接切换到时刻与神力', () => {
  current.data.workspace = [
    { id: 'prediction.kind', value: 'level' },
    { id: 'prediction.level', value: '1200000' },
  ]
  add('2026-12-11 02:00', '1000000')
  render(page('/forecast?view=query'))
  expect(field('预测类型').value).toBe('level')
  expect(field('预测目标等级').value).toBe('1200000')
  expect(results().textContent).toContain('预计到达时间')
  expect(screen.queryByText(saveButton)).toBeNull()
  change('预测类型', 'time')
  expect(button(saveButton)).toBeTruthy()
  change('预测类型', 'power')
  expect(field('目标神力单位').value).toBe('AA')
  change('预测类型', 'level')
  expect(field('预测目标等级').value).toBe('1200000')
})

it('尚未填写情景目标也能看出估算方式缺少实测，切换有效方式后提示消失', () => {
  add('2026-12-11 02:00', '1000000')
  render(page('/forecast?view=custom'))
  change('估算方式', 'SEGMENT_AVG')
  expect(results().textContent).toContain('本段需要两次不同时刻的实测')
  expect(screen.getByRole('link', { name: '记录当前等级' })).toBeTruthy()
  change('估算方式', 'AUTO')
  expect(screen.queryByText('记录当前等级')).toBeNull()
})

it('已过次日时刻保留原预计读数，不把当时的差距继续当作未来差距', () => {
  add('2026-12-09 00:00', '1600000')
  add('2026-12-09 02:00', '1700000')
  render(page())
  change('预测目标等级', '9000000')
  expect(results().textContent).toContain('实测后 24 小时已过，待实测')
  expect(results().textContent).toContain('原预计')
  expect(results().textContent).not.toContain('届时距目标')
  expect(screen.getByRole('link', { name: '补记当前等级' })).toBeTruthy()
})

it('自定义自动估算明确提示独立先验，调整最短间隔后不再使用短段', () => {
  now('2026-12-11 12:06')
  for (const [at, level] of [
    ['00:00', '1000000'],
    ['06:00', '1100000'],
    ['12:00', '1200000'],
    ['12:05', '1300000'],
  ])
    add('2026-12-11 ' + at, level)
  render(page('/forecast?view=custom'))
  change('预测类型', 'time')
  change('排除不超过几分钟的间隔', '60')
  expect(results().textContent).toContain('1,558,434 级')
  expect(results().textContent).not.toContain('5,158,508 级')
  expect(results().textContent).toContain('本档实测与作者先验')
  change('排除不超过几分钟的间隔', '800')
  expect(results().textContent).toContain('先验')
})

it('单轮下切换类型，只有主动应用自定义取样才排除短测；恢复默认不重置时长', () => {
  now('2026-12-11 12:06')
  for (const [at, level] of [
    ['00:00', '1000000'],
    ['06:00', '1100000'],
    ['12:00', '1200000'],
    ['12:05', '1300000'],
  ])
    add('2026-12-11 ' + at, level)
  render(page())
  const menu = screen.getByRole('navigation', { name: '预测与规划' })
  expect(within(menu).getAllByRole('link')).toHaveLength(4)
  change('预测类型', 'time')
  expect(results().textContent).toContain('5,158,508 级')
  expect(button('保存 2026-12-12 12:05 的预测')).toBeTruthy()
  jump('应用自定义取样')
  expect(results().textContent).toContain('1,558,434 级')
  expect(
    within(menu).getByRole('link', { name: '本轮预测' }).getAttribute('aria-current'),
  ).toBe('page')
  fireEvent.click(screen.getByText('调整估算范围'))
  expect(results().textContent).toContain('1,558,434 级')
  jump('恢复默认估算')
  expect(field('预测类型').value).toBe('time')
  expect(results().textContent).toContain('5,158,508 级')
})

it('手填速度不会被隐藏的无效采样参数阻塞，恢复自动仍能改正', () => {
  add('2026-12-11 02:00', '1000000')
  render(page('/forecast?view=custom'))
  change('预测类型', 'time')
  change('使用最近多少小时的记录', '0')
  expect(screen.getByRole('alert')).toBeTruthy()
  change('估算方式', 'MANUAL_SCENARIO')
  change('假设速率（AA/天）', '7')
  expect(screen.queryByLabelText('使用最近多少小时的记录')).toBeNull()
  expect(results().textContent).toContain('预计 2,000,000 级')
  change('估算方式', 'AUTO')
  expect(field('使用最近多少小时的记录').value).toBe('0')
  expect(screen.getByRole('alert')).toBeTruthy()
})

it('无等级目标时先读次日结果，展开取样后修正参数不会让表单突然消失', () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  render(page())
  expect(results().textContent).not.toContain('填入目标等级，查看预计到达时间')
  expect(results().textContent).toContain('预计 2,450,603 级')
  jump('应用自定义取样')
  fireEvent.click(screen.getByText('调整估算范围'))
  change('使用最近多少小时的记录', '')
  change('使用最近多少小时的记录', '4')
  expect(field('使用最近多少小时的记录').closest('details')?.open).toBe(true)
})

it('达标时间先于耗时和次日结果，按神力反查只显示一次最低等级', () => {
  add('2026-12-11 00:00', '1600000')
  add('2026-12-11 02:00', '1700000')
  render(page())
  change('预测目标等级', '2000000')
  const result = screen.getByRole('region', { name: '预测结果' })
  expect(result.textContent).toMatch(/预计到达时间.*从实测到目标.*实测后 24 小时/)
  change('预测类型', 'power')
  change('目标理论神力', '8')
  expect(result.textContent).toContain('最低等级 2,000,000 级')
  expect(result.textContent?.match(/2,000,000 级/g)).toHaveLength(1)
})

it('已过期的达标时间在主读数旁提示待实测，不把补记提示放在次日预测之后', () => {
  add('2026-12-08 00:00', '1600000')
  add('2026-12-08 02:00', '1700000')
  render(page())
  change('预测目标等级', '1700001')
  const result = screen.getByRole('region', { name: '预测结果' })
  expect(result.textContent).toMatch(/原预计到达时间.*原预计时刻已过，待实测。.*实测后 24 小时/)
  expect(within(result).getAllByRole('link', { name: '补记当前等级' })).toHaveLength(1)
})
