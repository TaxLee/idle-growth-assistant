import { describe, expect, it } from 'vitest'
import { blank, type Observation } from './model'
import {
  legacyCheck,
  legacyPlan,
  legacyRun,
  remapLegacyRun,
  validateLegacy,
  type LegacyPlan,
} from './legacy'

const day = 86_400_000
const check = {
  id: '["observation",86400000,"obs",0,"2","segment_average_v1","10"]',
  basis: 'observation',
  originAt: 0,
  originId: 'obs',
  originLevel: '2',
  model: 'segment_average_v1',
  issuedAt: 98_000,
  savedAt: 99_001,
  targetAt: day,
  predictedLevel: '10',
}

describe('旧版手动对账', () => {
  it('按原观测或按概览的签发分钟核对次日读数，兼容未带原观测的独立对账', () => {
    const view = {
      ...check,
      basis: 'view',
      targetAt: day + 60_000,
      id: '["view",86460000,"obs",0,"2","segment_average_v1","10"]',
    }
    expect(legacyCheck(check)).toEqual(check)
    expect(legacyCheck(view)).toEqual(view)
    expect(() => validateLegacy({ ...blank(), forecastChecks: [check, view] })).not.toThrow()
  })
  it.each([
    { targetAt: day + 1 },
    { originId: 'another' },
    { id: 'changed' },
    { predictedLevel: 10 },
    { savedAt: day },
    { issuedAt: 100_000 },
  ])('拒绝损坏的对账记录 %j', (change) => {
    expect(() => legacyCheck({ ...check, ...change })).toThrow('预测对账')
  })
  it('单表编号不可重复', () => {
    expect(() => validateLegacy({ ...blank(), forecastChecks: [check, check] })).toThrow(
      '预测对账',
    )
  })
})

const start: Observation = {
  id: 'first',
  sequence: 2,
  source: 'manual',
  level: '11',
  firstKnownAt: 180,
  time: { timestamp: 100, precision: 'second', timeZone: 'Asia/Shanghai' },
}
const next: Observation = {
  ...start,
  id: 'second',
  level: '10',
  firstKnownAt: 240,
  time: { ...start.time, timestamp: 230 },
}
const nil = { M0: null, M1: null, M2: null, M3: null, M4: null }
function receipt() {
  return {
    at: 230,
    level: '10',
    origin: 'second',
    issued: 240,
    version: 'eta-1.0',
    id: 'eta-1.0:240:second',
    sequence: 2,
    cycle: 'cycle:first',
    policy: '无估速/2026-12-10.1',
    context: '[[],[],{},"second"]',
    reason: '有效测速不足',
    inputs: [
      ['second', 0, 240],
      ['first', 0, 180],
    ],
    goal: { source: '手填', level: '2000000' },
    goalStatus: '已记录',
    targets: [1, 2, 3].map((rank) => ({
      rank,
      player: rank === 2,
      level: String(rank * 1_000_000),
      eta: { ...nil },
    })),
    curves: { M0: null, M1: null, M2: null, timed: null, adjusted: false },
    edges: [],
    weights: { M3: 1, M4: 1 },
    calibration: { samples: [], factor: null, reason: '非转生首段' },
  }
}
const receipts = (run: unknown) => ({
  ...blank(),
  observations: [start, next],
  validationRuns: [run],
})
describe('旧版自动验证', () => {
  it('保留弃答、合并整百万重合目标，别名仅用于比较副本', () => {
    const run = receipt()
    expect(legacyRun(run)).toEqual(run)
    const remapped = remapLegacyRun(
      run,
      new Map([
        ['second', 'b'],
        ['first', 'a'],
      ]),
    )
    expect(remapped).toMatchObject({
      origin: 'b',
      id: 'eta-1.0:240:b',
      inputs: [
        ['b', 0, 240],
        ['a', 0, 180],
      ],
      cycle: 'cycle:a',
      context: '[[],[],{},"b"]',
    })
    expect(run).toEqual(receipt())
    expect(() => validateLegacy(receipts(run))).not.toThrow()
  })
  it.each([
    { id: 'bad' },
    { weights: { M3: 0, M4: 1 } },
    { curves: { ...receipt().curves, M0: { rateAaPerDay: 0 } } },
    { targets: receipt().targets.slice(0, 2) },
    { targets: receipt().targets.map((t) => ({ ...t, player: false })) },
    { inputs: [['first', 0, 180]] },
    {
      inputs: [
        ['second', 0, 240],
        ['first', 0, 180],
        ['first', 1, 180],
      ],
    },
    {
      inputs: [
        ['second', 0, 240],
        ['first', 1, 180],
      ],
    },
    {
      inputs: [
        ['second', 0, 240],
        ['first', 0, 181],
      ],
    },
  ])('拒绝损坏的自动验证 %j', (change) => {
    expect(() => validateLegacy(receipts({ ...receipt(), ...change }))).toThrow('预测验证')
  })
  it('可以追溯同一毫秒后写入的修订和删除，拒绝已早于签发时刻失效的输入', () => {
    const run = receipt()
    const data = receipts(run)
    const old = {
      ...start,
      level: '12',
      editedAt: 240,
      revisions: [{ until: 240, row: start }],
    }
    data.observations = [next]
    data.deletions = [
      { id: start.id, kind: 'observation', source: 'manual', deletedAt: 240, row: old },
    ]
    expect(() => validateLegacy(data)).not.toThrow()
    old.revisions[0].until = 239
    expect(() => validateLegacy(data)).toThrow('预测验证')
    run.inputs[1][1] = 1
    expect(() => validateLegacy(data)).not.toThrow()
    data.deletions[0].deletedAt = 239
    expect(() => validateLegacy(data)).toThrow('预测验证')
  })
})

const panel = { attack: '1', bonus: '1', crit: '1', exp: '1', other: '0' }
const anchor: Observation = {
  ...start,
  level: '10000000',
  firstKnownAt: 0,
  time: { ...start.time, timestamp: 0 },
  observedPanel: panel,
  observedBalanceRaw: '3',
}
function trial(): LegacyPlan {
  return {
    id: '规划-1-0',
    slot: '1',
    revision: 2,
    cutoff: 1,
    frozenAt: 3,
    anchor: 0,
    anchorId: 'first',
    level: '10000000',
    panel: { ...panel },
    balance: '3',
    context: '秘境未记',
    zone: 'Asia/Shanghai',
    horizon: day,
    overhead: 0,
    cost: 'workbook',
    payout: 'cube',
    priority: {},
    model: '日程留后验证 1',
    terminal: '截止前完成购买／首次购齐',
    candidates: [{ offsets: [day], complete: true, floor: '2' }],
    selected: 0,
    steps: [
      {
        offset: day,
        elapsed: day,
        start: '10000000',
        level: '10000000',
        settled: '1000000000000000000000',
        spent: '2',
        balance: '1000000000000000000001',
        before: { ...panel },
        after: { ...panel, attack: '2', crit: '2', bonus: '2' },
        basis: '自填恒定增量情景',
        ids: ['first'],
      },
    ],
    sources: [{ id: 'first', known: 0 }],
  }
}
const plans = (plan: LegacyPlan) => ({ ...blank(), observations: [anchor], planTrials: [plan] })
describe('旧版规划', () => {
  it('保持原始路径和超过浮点精度的支出，按来源核对删除前版本', () => {
    const p = trial()
    expect(legacyPlan(p)).toEqual(p)
    expect(() => validateLegacy(plans(p))).not.toThrow()
    expect(() =>
      validateLegacy({
        ...plans(p),
        observations: [],
        deletions: [
          { id: 'first', kind: 'observation', source: 'manual', deletedAt: 4, row: anchor },
        ],
      }),
    ).not.toThrow()
  })
  const edits: Record<string, (p: LegacyPlan) => void> = {
    一单位余额差: (p) => {
      p.steps[0].balance = '1000000000000000000000'
    },
    虚假账目: (p) => {
      p.steps[0].settled = '999999999999999999999'
      p.steps[0].spent = '1'
    },
    错误路径: (p) => {
      p.selected = 1
    },
    日程不符: (p) => {
      p.steps[0].offset--
    },
    错过时段: (p) => {
      p.daily = ['09:00', '10:00']
    },
    期末分数: (p) => {
      p.candidates[0].floor = '1'
    },
    来源版本: (p) => {
      p.sources[0].known = 1
    },
    缺少来源: (p) => {
      p.sources = []
    },
    非文本等级: (p) => {
      p.level = '1e7'
    },
    时间回拨: (p) => {
      p.frozenAt = 0
    },
  }
  it.each(Object.entries(edits))('拒绝%s', (_, mutate) => {
    const p = trial()
    mutate(p)
    expect(() => validateLegacy(plans(p))).toThrow('冻结规划')
  })
})

function learnedRun() {
  const at = 86_400_000
  const single = {
    rateAaPerDay: 7,
    modelId: 'last_positive_power_v1',
    intervalRate: { gainRaw: '7000000000000000000', elapsedMs: at },
  }
  return {
    ...receipt(),
    id: 'eta-1.0:86400000:second',
    issued: at,
    at,
    level: '2000000',
    policy: 'last_positive_power_v1/2026-12-10.1',
    reason: '',
    goal: { source: '未设置' },
    goalStatus: '未设置',
    context: '[[],[],{},"first"]',
    inputs: [
      ['first', 0, 0],
      ['second', 0, at],
    ],
    curves: { M0: single, M1: single, M2: single, timed: single, adjusted: false },
    targets: [1, 2, 3].map((rank) => {
      const million = rank + 2
      const eta = at + Math.ceil(((million ** 3 - 8) * at) / 7)
      return {
        rank,
        player: false,
        level: String(million * 1_000_000),
        eta: { M0: eta, M1: eta, M2: eta, M3: eta, M4: eta },
      }
    }),
  }
}
describe('旧版曲线一致性', () => {
  it('按精确区间复算签发毫秒，不修改原凭据', () => {
    const data = learnedRun()
    expect(legacyRun(data)).toEqual(data)
    data.targets[1].eta.M0++
    expect(() => legacyRun(data)).toThrow('预测验证')
  })
  it('拒绝未知字段、伪造曲线、伪造目标与权重', () => {
    const mock = learnedRun()
    for (const change of [
      { extra: '未知' },
      { policy: '替换' },
      { goalStatus: '已达标' },
      { curves: { ...mock.curves, M0: { ...mock.curves.M0, rateAaPerDay: 7.1 } } },
      { curves: { ...mock.curves, M0: { ...mock.curves.M0, modelId: 'foo' } } },
      { curves: { ...mock.curves, M1: { ...mock.curves.M1, extra: true } } },
      { calibration: { samples: [], factor: 2, reason: '首段校准' } },
      {
        edges: [
          {
            from: 'first',
            to: 'second',
            ms: day,
            predicted: [day, day, day],
            loss: [0, 0, 1],
            issued: 0,
          },
        ],
      },
    ])
      expect(() => legacyRun({ ...mock, ...change })).toThrow('预测验证')
  })
})

function intervalData() {
  const observations = ['first', 'second', 'third'].map((id, i) => ({
    ...start,
    id,
    time: { ...start.time, timestamp: i * day },
    firstKnownAt: i * day,
    level: String((i + 1) * 1_000_000),
  }))
  const old = learnedRun()
  const at = 2 * day
  const newRate = {
    rateAaPerDay: 19,
    modelId: 'last_positive_power_v1',
    intervalRate: { gainRaw: '19000000000000000000', elapsedMs: day },
  }
  const predicted = old.targets[0].eta.M0 - day
  const deviation = Math.abs(Math.log(predicted / day))
  const newer = {
    ...old,
    id: 'eta-1.0:' + at + ':third',
    origin: 'third',
    at,
    issued: at,
    level: '3000000',
    inputs: [...old.inputs, ['third', 0, at]],
    weights: { M3: 0.5, M4: 0.5 },
    edges: [
      {
        from: 'second',
        to: 'third',
        issued: day,
        ms: day,
        predicted: [predicted, predicted, predicted],
        loss: [deviation, deviation, deviation],
      },
    ],
    curves: { M0: newRate, M1: newRate, M2: newRate, timed: newRate, adjusted: false },
    targets: [1, 2, 3].map((rank) => {
      const million = rank + 3
      const eta = at + Math.ceil(((million ** 3 - 27) * day) / 19)
      return {
        rank,
        player: false,
        level: String(million * 1_000_000),
        eta: { M0: eta, M1: eta, M2: eta, M3: eta, M4: eta },
      }
    }),
  }
  return { ...blank(), observations, validationRuns: [newer, old] }
}
it('按原始签发记录复核后续权重，不依赖表内顺序', () => {
  const data = intervalData()
  expect(() => validateLegacy(data)).not.toThrow()
  data.validationRuns.pop()
  expect(() => validateLegacy(data)).toThrow('预测验证')
})
it('冻结曲线与当时实测逐笔核对，阻止修改旧版本值或追加未来实测', () => {
  const changed = intervalData()
  changed.observations[0].level = '1000001'
  expect(() => validateLegacy(changed)).toThrow('预测验证')
  const future = intervalData()
  future.observations[0].time.timestamp = day + 1
  expect(() => validateLegacy(future)).toThrow('预测验证')
})

it('拒绝旧版不能重新载入的未知对账和规划字段', () => {
  expect(() => legacyCheck({ ...check, opaque: 'x' })).toThrow('预测对账')
  const plan = trial()
  expect(() => legacyPlan({ ...plan, opaque: 'x' })).toThrow('冻结规划')
  expect(() => legacyPlan({ ...plan, steps: [{ ...plan.steps[0], opaque: 'x' }] })).toThrow(
    '冻结规划',
  )
})

it('别名替换后重排证据编号，保留名称中与编号相同的文字', () => {
  const run = receipt()
  run.inputs.push(['A', 0, 180], ['a', 0, 180])
  run.context = '[["A","a"],[],{"realmName":"A"},"second"]'
  const remapped = remapLegacyRun(run, new Map([['A', 'z']]))
  expect(remapped.context).toBe('[["a","z"],[],{"realmName":"A"},"second"]')
})

it('分段基准可以低于当前精确下限，复算仍按区间原值', () => {
  const run = learnedRun()
  const fit = {
    modelId: 'personal_abc_v1',
    rateAaPerDay: 7,
    personalRound: {
      reference: 'A',
      version: '2026-12-12.1',
      sampleIds: ['first', 'second'],
      updates: 1,
      timeScale: 1,
      selectionLogError: 0,
      lastErrorHours: 0,
      bands: [{ endLevel: 3_000_000, rateAaPerDay: 6 }],
      floor: run.curves.M0.intervalRate,
      tailRate: 7,
    },
  }
  const curves = { ...run.curves, M1: fit, M2: fit, timed: fit }
  expect(() =>
    legacyRun({ ...run, curves, policy: 'personal_abc_v1/2026-12-10.1/2026-12-12.1/A' }),
  ).not.toThrow()
})

it('第一条带秘境的实测另起校准段，不能沿用跨段速度', () => {
  const data = intervalData()
  data.observations[1] = { ...data.observations[1], observedRealm: '平原' }
  for (const run of data.validationRuns)
    run.context = '[["second"],[],{"realmName":"平原"},"first"]'
  expect(() => validateLegacy(data)).toThrow('预测验证')
})
it('拒绝虚构的异能信息及被清空的应有区间速率', () => {
  const data = intervalData()
  data.validationRuns[0].context = '[[],[],{"expBonusDisplay":"255%"},"first"]'
  expect(() => validateLegacy(data)).toThrow('预测验证')
  const declining = receipts(receipt())
  declining.observations[0] = { ...start, level: '8' }
  declining.validationRuns = [{ ...receipt(), context: '[[],[],{},"first"]' }]
  expect(() => validateLegacy(declining)).toThrow('预测验证')
})

it('余额版本是资金证据，不能冒充起点实测', () => {
  const p = trial()
  const id = 'balance:afterSettlement:reset'
  p.sources.push({ id, known: 0 })
  const data = plans(p)
  data.balances.push({
    id,
    eventId: 'reset',
    phase: 'afterSettlement',
    source: 'manual',
    versions: [{ knownAt: 0, powerRaw: '3', time: anchor.time }],
  })
  expect(() => validateLegacy(data)).not.toThrow()
  p.anchorId = id
  expect(() => validateLegacy(data)).toThrow('冻结规划')
})
it('冻结来源不得发生在知识截点之后', () => {
  const p = trial()
  const data = plans(p)
  data.observations.push({ ...next, firstKnownAt: 1 })
  p.sources.push({ id: next.id, known: 1 })
  expect(() => validateLegacy(data)).toThrow('冻结规划')
})
