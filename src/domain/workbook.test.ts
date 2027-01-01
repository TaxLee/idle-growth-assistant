import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import excelFile from '../../fixtures/workbook_excel_cases.json'
import known from '../../fixtures/power_regression.json'
import { attributes } from './model'
import { cube, formatPower } from './power'
import {
  budget,
  calculate,
  combat,
  dailyRate,
  example,
  experienceRate,
  linkedExperience,
  levelTiming,
  maximize,
  purchase,
  quote,
  recommendedExperience,
  requiredPayout,
  simpleExample,
  units,
  workbookBudget,
  workbookDays,
} from './workbook'

function relative(actual: number, expected: number) {
  expect(Math.abs(actual - expected) / Math.max(1, Math.abs(expected))).toBeLessThan(3e-14)
}

describe('Excel 的十份公开重算结果', () => {
  it.each(excelFile.cases)('$label', ({ input, excel }) => {
    const experienceUnit = units.find((unit) => unit === input.experienceUnit)
    if (!experienceUnit) throw Error('参考文件的经验单位没有对应倍率')
    const result = calculate({ ...input, experienceUnit })
    expect(workbookDays({ ...input, experienceUnit, observedAt: '', rebirthAt: '' })).toBe(
      result.days,
    )
    const series = [...attributes.map((key) => result.costs[key]!), result.cost]
    series.forEach((raw, i) => relative(Number(raw), Number(excel['A2:A7'][i]) * 1000))
    expect(series.map((raw) => formatPower(raw))).toEqual([
      excel.E17,
      excel.E18,
      excel.E19,
      excel.E20,
      excel.E21,
      excel.C23,
    ])
    expect(formatPower(result.power)).toEqual(excel.B11)
    expect(formatPower(result.goalPower)).toEqual(excel.C11)
    expect(result.budgetLevel).toBe(BigInt(Math.ceil(excel.C24)))
    expect(result.level).toBe(BigInt(Math.ceil(excel.D4)))
    relative(Number(result.targets.exp), excel.D17)
    relative(result.continuous, excel.C24)
    relative(result.physicalCurrent, excel.C22)
    relative(result.physicalTarget, excel.D22)
    expect(Math.abs(result.days - Math.max(excel.C8, 0))).toBeLessThan(1e-9)
    if (input.rebirthAt === input.observedAt) {
      expect(result.currentPerDay).toBeUndefined()
    } else {
      expect(dailyRate(result.currentPerDay!)).toBe(excel.C12 + '/天')
    }
    if (excel.C8 <= 0) {
      expect(result.reached).toBe(true)
      expect(result.futurePerDay).toBeUndefined()
      expect(result.averagePerDay).toBeUndefined()
    } else {
      expect(Math.abs(result.totalDays! - excel.B8)).toBeLessThan(1e-9)
      const excelEpoch = Date.parse('1899-12-30T00:00:00+08:00')
      expect(Math.abs(result.at - (excelEpoch + excel.D8 * 86_400_000))).toBeLessThan(2)
      expect(dailyRate(result.futurePerDay!)).toBe(excel.C13 + '/天')
      expect(dailyRate(result.averagePerDay!)).toBe(excel.C14 + '/天')
    }
  })
})

describe('计算器与两组独立示例', () => {
  it('试算示例和原表试算各自使用明确的观测时刻与目标', () => {
    const author = calculate(example)
    expect(author).toMatchObject({ cost: 3621136008660000000000n, level: 15356125n })
    expect(author.days.toFixed(3)).toBe('13.582')
    expect(new Date(author.at).toISOString().slice(0, 19)).toBe('2026-12-24T03:52:49')
    expect(calculate(simpleExample)).toMatchObject({
      cost: 6372896659440000000000n,
      level: 18540110n,
      costs: {
        exp: 3782237852640000000000n,
        attack: 694193601600000000000n,
        bonus: 694193601600000000000n,
        crit: 694193601600000000000n,
        other: 508078002000000000000n,
      },
    })
    const saved = calculate({
      ...simpleExample,
      observedAt: '2026-12-08T14:42:52',
      targets: ['18000', '18000', '18000', '14000'],
      experienceOverride: '20000',
    })
    expect(saved.cost).toBe(4465830115500000000000n)
    expect(saved.days.toFixed(3)).toBe('7.176')
    expect(saved.level).toBe(16467743n)
  })

  it('暴击联动精确到小数，单独设置经验、等级互不改写', () => {
    expect(linkedExperience('１７，８０１')).toBe('23141.3')
    expect(recommendedExperience({ attack: '17801', bonus: '17801', crit: '17801' })).toEqual([
      '22251.25',
      '26701.5',
    ])
    expect(recommendedExperience({ attack: '1', bonus: '1', crit: '2' })).toBeUndefined()
    const scenario = {
      ...simpleExample,
      levelOverride: '20,000,000级',
      experienceOverride: '22251.25',
      rebirthAt: '',
    }
    const result = calculate(scenario)
    expect(result.level).toBe(20000000n)
    expect(result.costs.exp).toBe(3095408374378007812500n)
    expect(result.goalPower).toBe(8000000000000000000000n)
    expect(result.budgetLevel).toBe(workbookBudget(scenario).level)
    expect(result.totalDays).toBeUndefined()
    expect(result.futurePerDay).toBeGreaterThan(0)
  })
  it('无观测时间时独立估计用时，手填等级可略过不完整面板', () => {
    const input = {
      ...example,
      level: '5252665',
      experiencePerMinute: '31.93',
      observedAt: '',
      rebirthAt: '',
    }
    expect(workbookDays(input).toFixed(3)).toBe('15.242')
    expect(workbookDays(input)).toBe(
      calculate({ ...input, observedAt: '2026-12-10T19:21' }).days,
    )
    const manual = { ...input, current: [], targets: [], levelOverride: '20,000,000' }
    expect(workbookDays(manual)).toBe(
      levelTiming({ ...input, observedAt: '2026-12-10T19:21' }, manual.levelOverride).days,
    )
    expect(workbookDays({ ...manual, levelOverride: '2', experiencePerMinute: '' })).toBe(0)
    expect(() => workbookDays({ ...input, experiencePerMinute: '0' })).toThrow(/收益为零/)
  })
  it('原始经验与神力单位分别换算，极低日均保持非零', () => {
    expect(experienceRate('1.2', 'K')).toBe(1200)
    expect(experienceRate('92.62', 'M')).toBe(92_620_000)
    expect(experienceRate('1', 'CC')).toBe(1e21)
    expect(dailyRate(200000)).toBe('200.000 千原始神力/天')
    expect(dailyRate(0.00001)).toBe('0.00001 原始神力/天')
  })
  it('真实历史截点核对已知精确值，无需补推过去的到达时刻', () => {
    const raw = readFileSync(
      new URL('../../fixtures/level_history_2026.txt', import.meta.url),
      'utf8',
    )
    for (const { level, powerRaw, observedAt } of known.cases) {
      if (!observedAt) continue
      const [date, time] = observedAt.split(' ')
      expect(raw.split(date)[1].split('2026.')[0]).toContain(time + ' ' + level)
      const result = calculate({
        ...simpleExample,
        observedAt: observedAt.replaceAll('.', '-'),
        rebirthAt: '',
        level,
        levelOverride: '1',
        experiencePerMinute: '0',
      })
      expect(result.power).toBe(BigInt(powerRaw))
      expect(result.days).toBe(0)
    }
  })
  it('阈值恰有一等级之差时不受浮点舍入影响', () => {
    const start = 9007199254740992n
    const s = {
      ...simpleExample,
      level: start.toString(),
      levelOverride: String(start + 1n),
      experiencePerMinute: '1000000000000000',
      experienceUnit: 'EE' as const,
    }
    // Independent evaluation at 60 significant decimal digits.
    expect(calculate(s).days).toBeCloseTo(0.4359408845272859, 13)
    expect(calculate({ ...s, level: String(start + 1n) })).toMatchObject({
      power: (start + 1n) ** 3n,
      reached: true,
      days: 0,
    })
  })
  it('手填等级无需面板，既已达到的目标也无需经验收益', () => {
    const s = {
      level: '12',
      observedAt: '2026-12-12T14:23',
      rebirthAt: '',
      experiencePerMinute: '',
      experienceUnit: '原始经验' as const,
    }
    expect(levelTiming(s, '11')).toMatchObject({
      days: 0,
      at: Date.parse('2026-12-12T06:23Z'),
      reached: true,
    })
    expect(() => levelTiming(s, '13')).toThrow(/经验/)
    expect(levelTiming({ ...s, experiencePerMinute: '1' }, '13').days).toBeGreaterThan(0)
  })
  it('远超显示年份限制给出解释，避免渲染失效时间', () => {
    expect(() =>
      calculate({ ...example, experiencePerMinute: '1', experienceUnit: '原始经验' }),
    ).toThrow(/年份/)
  })
  it.each([
    { level: '1.2' },
    { observedAt: '2026-03-00T00:00' },
    { rebirthAt: '2026-12-09T15:00' },
    { experiencePerMinute: '0' },
    { experiencePerMinute: 'Infinity' },
    { levelOverride: '0' },
    { experienceOverride: '22251.256' },
    { experienceOverride: '' },
    { experienceOverride: '10' },
    { current: [] },
    { current: ['1.2', '0', '0', '0', '0'] },
    { targets: ['2', '3', '4', '5'] },
  ])('错误输入须可定位并阻止试算 %o', (changes) => {
    expect(() => calculate({ ...simpleExample, ...changes })).toThrow(/[\u4e00-\u9fff]/)
  })
})

describe('购买范围、资金与精确门槛', () => {
  const base = { exp: '20500', attack: '17000', bonus: '17000', crit: '17000', other: '12190' }
  const goals = { exp: '23000', attack: '18000', bonus: '18000', crit: '18000', other: '14000' }

  it('同一份目标按五项、只升战斗三项和自定优先项分别报价', () => {
    const summary = budget(base, goals)
    const trio = budget(base, goals, combat)
    expect(summary).toMatchObject({ cost: 3621136008660000000000n, level: 15356125n })
    expect(trio).toMatchObject({ cost: 1378657503000000000000n, level: 11129752n })
    expect(budget(base, goals, ['exp', 'attack', 'exp']).cost).toBe(
      summary.costs.exp! + trio.costs.attack!,
    )
    expect(() => budget({ ...base, other: undefined }, goals)).toThrow(/生命/)
    expect(budget({ ...base, other: undefined }, goals, combat).cost).toBe(trio.cost)
    expect(budget({ attack: '3' }, { attack: '2' })).toMatchObject({
      level: 1n,
      cost: 0n,
      targets: { attack: '3' },
    })
    expect(() => quote('attack', '3', '2')).toThrow(/低于/)
    expect(quote('attack', '0', '2').percent).toBeUndefined()
    expect(quote('attack', '16200', '17800').percent).toBe('9.88')
    expect(quote('exp', '0', '0.01')).toMatchObject({ cost: 10150500n, delta: '0.01' })
    expect(quote('bonus', '90071992547409933', '180143985094819866').percent).toBe('100')
  })

  it('12 月 8 日的演示条件可由已知余额反求两轮的门槛', () => {
    const start = { attack: '16200', bonus: '16200', crit: '16200' }
    const target = { attack: '19000', bonus: '19000', crit: '19000' }
    const full = budget(start, target)
    expect(full).toMatchObject({ cost: 3911651528400000000000n, level: 15756269n })
    const first = purchase(start, target, cube(12904900n))
    const rest = budget(first.panel, target)
    const needed = requiredPayout(rest.cost, first.balance)
    expect(needed).toBe(1762515372095351000000n)
    expect(cube(12079370n)).toBeLessThan(needed)
    expect(cube(12079371n)).toBeGreaterThanOrEqual(needed)
    expect(requiredPayout(needed, needed + 1n)).toBe(0n)
  })

  it('经验以 0.01 点为步长，先经验、再生命、最后战斗最低项一起升', () => {
    const base = { attack: '0', bonus: '0', crit: '0', exp: '0', other: '0' }
    const targets = { attack: '1', bonus: '2', crit: '2', exp: '0.01', other: '1' }
    const cost = budget(base, targets).cost
    expect(purchase(base, targets, 10150499n)).toMatchObject({ panel: base, spent: 0n })
    expect(purchase(base, targets, 10150500n).panel).toEqual({ ...base, exp: '0.01' })
    expect(purchase(base, targets, 3010150500n).panel).toEqual({
      ...base,
      exp: '0.01',
      other: '1',
    })
    expect(purchase(base, targets, cost - 1n).panel).toEqual({
      ...targets,
      bonus: '1',
      crit: '1',
    })
    expect(purchase(base, targets, cost + 5n)).toEqual({
      panel: targets,
      spent: cost,
      balance: 5n,
    })
    expect(() => purchase(base, targets, -1n)).toThrow()
    expect(maximize(base, targets, cost + 9000000000n).panel).toEqual({
      ...targets,
      attack: '2',
    })
  })

  it('分次购买与整笔购买结果一致，既有高项保留，退还所有余款', () => {
    const before = { ...base, attack: '19000', bonus: '17881' }
    const total = budget(before, goals)
    for (let part = 0n; part <= 13n; part++) {
      const deposit = (total.cost * part) / 13n
      const first = purchase(before, goals, deposit)
      expect(first.spent + first.balance).toBe(deposit)
      expect(budget(before, first.panel).cost).toBe(first.spent)
      const second = purchase(first.panel, goals, total.cost - deposit + first.balance + 1n)
      expect(first.spent + second.spent).toBe(total.cost)
      expect(second.balance).toBe(1n)
      expect(second.panel).toEqual({ ...goals, attack: '19000' })
    }
  })
  it('资金与等级远超安全整数时也不逐点循环', () => {
    const cap = '98765432109876543210'
    const target = { attack: cap, crit: cap, bonus: cap }
    const total = budget(base, target)
    expect(cube(total.level - 1n)).toBeLessThan(total.cost)
    expect(cube(total.level)).toBeGreaterThanOrEqual(total.cost)
    expect(maximize(base, {}, total.cost - 1n).panel.attack).toBe(String(BigInt(cap) - 1n))
    expect(purchase(base, target, total.cost).panel.attack).toBe(cap)
  })
})

it('小面板穷举最低项逐点购买，二分反算在每个边界前后都与逐步购买一致', () => {
  function vectors(min: number) {
    return Array.from({ length: 27 }, (_, i) =>
      combat.map((_, column) => min + (Math.floor(i / 3 ** column) % 3)),
    )
  }
  const panel = (values: number[]) =>
    Object.fromEntries(combat.map((key, i) => [key, String(values[i])]))
  for (const initial of vectors(0))
    for (const target of vectors(1)) {
      let current = [...initial]
      const goals = panel(target)
      let spent = 0n
      while (current.some((value, i) => value < target[i])) {
        const low = Math.min(...current.filter((value, i) => value < target[i]))
        const next = current.map((v, i) => (v === low && v < target[i] ? v + 1 : v))
        const count = next.filter((v, i) => v !== current[i]).length
        const marginal = 1_500_000_000n * BigInt((low + 1) * (low + 2) * count)
        const short = purchase(panel(initial), goals, spent + marginal - 1n)
        expect(short).toEqual({ panel: panel(current), spent, balance: marginal - 1n })
        spent += marginal
        current = next
      }
      expect(purchase(panel(initial), goals, spent)).toEqual({
        panel: panel(current),
        spent,
        balance: 0n,
      })
    }
})

it('观测等级和预算都很大时仍能判断已达标，不泄漏无穷大的显示值', () => {
  const wide = '1' + '0'.repeat(110)
  const result = calculate({
    ...simpleExample,
    level: wide + '000000',
    current: ['0', '0', '0', '0', '0'],
    targets: [wide, wide, wide, wide],
  })
  expect(result.days).toBe(0)
  expect(Number.isFinite(result.continuous)).toBe(true)
  expect(Number.isFinite(result.physicalTarget)).toBe(true)
  expect(result.continuous).toBe(Number(result.budgetLevel))
})
