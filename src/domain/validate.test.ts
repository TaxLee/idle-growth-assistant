import { describe, expect, it } from 'vitest'
import { freeze } from './validation/freeze'
import { check } from './checks'
import { timeline } from './timeline'
import {
  blank,
  type Observation,
  type GrowthEvent,
  type Instant,
  type Scenario,
  type Balance,
} from './model'
import {
  validateFact,
  validateJournal,
  validateArchive,
  playerIds,
  workspaceGroup,
  normalizeLegacyWorkspace,
} from './validate'

const time: Instant = {
  timestamp: Date.UTC(2026, 11, 1),
  timeZone: 'Asia/Shanghai',
  precision: 'minute',
}
const known = time.timestamp + 5
const original: Observation = {
  id: 'm',
  sequence: 2,
  time,
  source: 'manual',
  firstKnownAt: known,
  level: '9007199254740993',
  playerId: '007',
}
const edited: Observation = {
  ...original,
  level: '11',
  editedAt: known + 2,
  revisions: [{ until: known + 2, row: original }],
}
const reset: GrowthEvent = {
  id: 'r',
  source: 'manual',
  time,
  sequence: 3,
  type: 'rebirth',
  firstKnownAt: known,
  actualSettledPowerRaw: '123456789012345678901',
}
const purchase: GrowthEvent = {
  id: 'u',
  source: 'manual',
  time,
  sequence: 4,
  type: 'upgrade',
  upgradeName: '攻击',
  rebirthId: 'r',
  firstKnownAt: known + 1,
}
const calculator: Scenario = {
  level: '1,002',
  rebirthAt: '2026-11-30T11:20',
  observedAt: '2026-12-01T08:00',
  experiencePerMinute: '0',
  experienceUnit: 'CC',
  current: ['9', '008', '7', '6', '5'],
  targets: ['', '', '', ''],
}
const balance: Balance = {
  id: 'b',
  eventId: 'r',
  phase: 'afterSettlement',
  source: 'manual',
  versions: [{ knownAt: known, time, powerRaw: '0' }],
}

describe('独立核对每一版事实', () => {
  it('保留数字 ID、超大整数及同毫秒内的多次修订，混合旧档可读', () => {
    const edit2 = {
      ...edited,
      playerId: '7',
      revisions: [
        ...edited.revisions!,
        { until: known + 2, row: { ...edited, revisions: undefined } },
      ],
    }
    const journal = {
      ...blank(),
      observations: [edit2, { ...original, id: 'n' }, { ...original, id: 'x' }],
    }
    const before = structuredClone(journal)
    validateJournal(journal)
    expect(playerIds(journal)).toEqual(['7', '007'])
    expect(journal).toStrictEqual(before)
  })
  it.each([
    { level: 1 },
    { level: '0' },
    { level: '01' },
    { level: '＋1' },
    { level: '1'.repeat(257) },
    { level: '2 级' },
    { sequence: 0.5 },
    { sequence: -1 },
    { firstKnownAt: -1 },
    { firstKnownAt: 8640000000000001 },
    { editedAt: known - 1 },
    { source: 'confirmed_history' },
    { source: 'screenshot' },
    { source: 'txt_import' },
    { sourceLine: 1 },
    { screenshotText: '原文' },
    { confirmedFinalLevel: null },
    { playerId: 7 },
    { playerId: ' 007' },
    { playerId: '7.5' },
    { stageFloor: '-1' },
    { playerName: '换\n行' },
    { experienceCorrectionPercent: '7%' },
    { observedBalanceRaw: '00' },
    { observedPanel: { x: '1' } },
    { observedPanel: { exp: 1 } },
    { time: { ...time, timestamp: time.timestamp + 1000 } },
    { time: { ...time, timeZone: 'Invalid/Anywhere' } },
    { time: { ...time, precision: 'second', timestamp: time.timestamp + 0.5 } },
    { time: { date: '2026-10-19', precision: 'date', timeZone: 'UTC' } },
    { note: null },
    { extra: 1 },
    { type: 'upgrade', upgradeName: 'x' },
  ])('拒绝错误类型、非规范值和不相容的字段 %j', (patch) => {
    expect(() => validateFact({ ...original, ...patch })).toThrow(/[\u4e00-\u9fff]/)
  })
  it('日期事件不能补刻，等级与转生必须有准确时刻', () => {
    const day = { date: '2026-10-19', precision: 'date', timeZone: 'Asia/Shanghai' }
    const realm = {
      id: 'f',
      source: 'confirmed_history',
      type: 'realm_change',
      realmName: '遗忘 IV',
      time: day,
      sequence: 0,
    }
    validateFact(realm)
    expect(() => validateFact({ ...realm, time: { ...day, date: '2026-02-29' } })).toThrow()
    expect(() => validateFact({ ...realm, time: { ...day, timestamp: 0 } })).toThrow()
    expect(() => validateFact({ ...reset, time: day })).toThrow()
    validateFact({ ...reset, confirmedFinalLevel: null })
    validateFact({ ...original, level: '1', confirmedFinalLevel: '999' })
  })
  it('旧版的来源、首次获知、类型和时间链不能另写', () => {
    for (const row of [
      { ...original, id: 'n' },
      { ...original, firstKnownAt: known - 1 },
      { ...original, source: 'screenshot', screenshotText: '证据' },
      { ...edited },
      reset,
    ]) {
      expect(() =>
        validateFact({ ...edited, revisions: [{ until: known + 2, row }] }),
      ).toThrow()
    }
    expect(() => validateFact({ ...edited, editedAt: known + 3 })).toThrow()
    expect(() =>
      validateFact({
        ...edited,
        revisions: [
          { until: known + 1, row: original },
          { until: known + 2, row: original },
        ],
      }),
    ).toThrow()
  })
  it('部分实测只保留配对的经验和单位，截图值逐项核对', () => {
    const evidence = { attack: { value: '8', text: '图一 · 攻击力 8.00%' } }
    validateFact({ ...original, calculator, attributeOcr: evidence })
    const partial = {
      ...original,
      calculatorReading: {},
      observedPanel: { attack: '8' },
      attributeOcr: evidence,
    }
    validateFact(partial)
    for (const patch of [
      { calculator },
      { calculatorReading: { experienceUnit: 'K' } },
      { calculatorReading: { experiencePerMinute: '1', experienceUnit: 'ZZ' } },
      { calculatorReading: { experiencePerMinute: '-1', experienceUnit: 'M' } },
      { calculatorReading: { rebirthAt: '2025-02-29T00:00' } },
      { observedPanel: { attack: '9' } },
      { attributeOcr: {} },
      { attributeOcr: { attack: { value: '8', text: 'x'.repeat(2049) } } },
      { calculatorReading: undefined },
    ])
      expect(() => validateFact({ ...partial, ...patch })).toThrow()
    for (const patch of [
      { current: ['1'] },
      { observedAt: '2026-11-30T11:19' },
      { targets: ['', 0] },
      { experiencePerMinute: 'NaN' },
    ]) {
      expect(() =>
        validateFact({ ...original, calculator: { ...calculator, ...patch } }),
      ).toThrow()
    }
  })
})

describe('引用必须能还原', () => {
  it('允许缺少旧版删除镜像，已有镜像则须与删除信息一致', () => {
    const legacy = { id: 'm', kind: 'observation', source: 'manual' }
    const deletion = { ...legacy, row: edited, deletedAt: known + 2 }
    for (const d of [legacy, deletion]) validateJournal({ ...blank(), deletions: [d] })
    for (const patch of [
      { id: 'another' },
      { kind: 'event' },
      { deletedAt: known },
      { deletedAt: undefined },
      { row: undefined },
    ]) {
      expect(() =>
        validateJournal({ ...blank(), deletions: [{ ...deletion, ...patch }] }),
      ).toThrow()
    }
    expect(() =>
      validateJournal({ ...blank(), observations: [original], deletions: [deletion] }),
    ).toThrow()
  })
  it('原文、行号、对应实测和跨设备编号不能冲突', () => {
    const source = {
      id: 'a'.repeat(64),
      format: 'txt',
      rawText: '日期\r\n第一行\r第二行',
      timeZone: 'UTC',
    }
    const imported = {
      ...original,
      id: 'i',
      source: 'txt_import',
      sourceFileId: source.id,
      sourceLine: 3,
    }
    const match = { line: 2, observationId: 'linked', recordId: 'm' }
    const file = { ...source, matches: [match] }
    const aliases = [{ id: 'other', recordId: 'm' }]
    const journal = {
      ...blank(),
      sources: [file],
      observations: [imported, { ...original, calculatorReading: {} }],
      aliases,
    }
    validateJournal(journal)
    for (const patch of [
      { sources: [] },
      { sources: [{ ...file, format: 'csv' }] },
      { sources: [{ ...file, rawText: '第一行' }] },
      { sources: [{ ...file, matches: [match, { ...match, line: 1, observationId: 'x' }] }] },
      { sources: [{ ...file, matches: [{ ...match, observationId: 'i' }] }] },
      { sources: [{ ...file, matches: [{ ...match, recordId: 'missing' }] }] },
      { aliases: [{ id: 'i', recordId: 'm' }] },
      { aliases: [{ id: 'p', recordId: 'missing' }] },
      { aliases: [{ id: 'p', recordId: 'i' }] },
    ])
      expect(() => validateJournal({ ...journal, ...patch })).toThrow()
  })
  it('同刻购买排在所属转生之后，面板可查已删除的旧版本', () => {
    const before = { exp: '9', attack: '8', bonus: '7', crit: '6', other: '5' }
    const linked = {
      ...purchase,
      before,
      beforeMeasurement: { asOf: known, observationId: 'm' },
    }
    const deleted = {
      id: 'm',
      kind: 'observation',
      source: 'manual',
      row: { ...original, calculator },
      deletedAt: known + 4,
    }
    const journal = { ...blank(), events: [reset, linked], deletions: [deleted] }
    validateJournal(journal)
    for (const bad of [
      { sequence: 1 },
      { rebirthId: 'else' },
      { before: { ...before, exp: '8' } },
      { beforeMeasurement: { asOf: known - 1, observationId: 'm' } },
    ]) {
      expect(() =>
        validateJournal({ ...journal, events: [reset, { ...linked, ...bad }] }),
      ).toThrow()
    }
    expect(() =>
      validateJournal({
        ...journal,
        events: [linked],
        deletions: [
          deleted,
          { id: 'r', kind: 'event', source: 'manual', deletedAt: known + 3, row: reset },
        ],
      }),
    ).toThrow()
  })
  it('余额可在同毫秒修订，删除时必须撤回，原始余额不能丢', () => {
    const first = balance.versions[0]
    const revoked = { ...balance, versions: [first, { ...first, powerRaw: null }] }
    const removed = {
      ...blank(),
      deletions: [{ id: 'r', kind: 'event', source: 'manual', row: reset, deletedAt: known }],
    }
    validateJournal({ ...removed, balances: [revoked] })
    expect(() => validateJournal({ ...removed, balances: [balance] })).toThrow()
    const live = { ...blank(), events: [reset], balances: [balance] }
    validateJournal(live)
    expect(() =>
      validateJournal({ ...live, balances: [balance, { ...balance, id: 'b2' }] }),
    ).toThrow()
    for (const patch of [
      { eventId: 'z' },
      { phase: 'afterPurchase' },
      { versions: [] },
      { versions: [{ ...first, powerRaw: null }] },
      { versions: [{ ...first, knownAt: known - 1 }] },
      { versions: [first, { ...first, knownAt: known - 1 }] },
      { versions: [{ ...first, time: { ...time, timeZone: 'UTC' } }] },
    ])
      expect(() => validateJournal({ ...live, balances: [{ ...balance, ...patch }] })).toThrow()
  })
})

describe('独立草稿与旧工作区', () => {
  it('允许空白档和不完整手填，拒绝未知表、重复键、错误草稿或凭据', () => {
    const journal = blank()
    validateJournal(journal)
    const { drafts, entries, ...archive } = journal
    validateArchive(archive)
    expect(drafts).toEqual({})
    expect(entries).toEqual([])
    validateJournal({
      ...journal,
      drafts: { level: '12,' },
      workspace: [{ id: 'prediction.mode', value: 'future_mode' }],
    })
    const row = { id: 'level', value: '12,' }
    for (const patch of [
      { schemaVersion: 14 },
      { drafts: { x: 2 } },
      { drafts: [] },
      { entries: [{ id: 'x', createdAt: 0, kind: 'validation', payload: '{' }] },
      { workspace: [row, row] },
      { workspace: [{ id: 'unknown', value: '' }] },
      { workspace: [{ id: 'plan.policy', value: 'new' }] },
      { workspace: [{ id: 'ocr.exp', value: '[]' }] },
      { workspace: [{ id: 'entry.zone', value: 'nowhere' }] },
      { settings: { timeZone: 'UTC', future: true } },
      { aliases: null },
      { events: [original] },
      { observations: [reset] },
      { historyRevision: -1 },
    ])
      expect(() => validateJournal({ ...journal, ...patch })).toThrow()
    expect(workspaceGroup('current.exp')).toBe('forecast')
    expect(workspaceGroup('ocr.observation')).toBe('forecast')
    expect(workspaceGroup('entry.day')).toBe('entry')
    expect(normalizeLegacyWorkspace([{ id: 'prediction.mode', value: 3 }, row])).toEqual([
      { id: 'prediction.mode', value: '旧参数格式无效（3）' },
      row,
    ])
  })
})

describe('旧版草稿按原有字段独立核对', () => {
  function accept(id: string, value: unknown) {
    validateJournal({ ...blank(), workspace: [{ id, value: JSON.stringify(value) }] })
  }
  const magic = ['法术加成', '1,250.00', '魔法.jpg']
  const physical = ['物理加成', '1,249.99', '物理.jpg']
  const crit = ['法术暴击伤害', '100.00', '魔法.jpg']
  it('加成须能精确还原原值，暴击来源须与较高的加成对应', () => {
    accept('ocr.bonus', [magic, physical])
    accept('ocr.crit', [magic, physical, crit])
    accept('ocr.exp', [['经验加成', '800.00', '升级.jpg']])
    expect(() =>
      accept('ocr.bonus', [physical, ['法术加成', '1,249.99', '魔法.jpg']]),
    ).toThrow()
    expect(() =>
      accept('ocr.crit', [magic, physical, ['物理暴击伤害', '100.00', '物理.jpg']]),
    ).toThrow()
    expect(() => accept('ocr.crit', [magic, physical, magic])).toThrow()
    expect(() => accept('ocr.exp', [['攻击力', '800.00', '升级.jpg']])).toThrow()
    expect(() => accept('ocr.exp', [['经验加成', '800.00', '图\n.jpg']])).toThrow()
    expect(() => accept('ocr.other', [['生命值', '800.50', '图.jpg']])).toThrow()
  })
  it('战斗原文保留手填和未完成输入，限制额外字段与日期', () => {
    const proof = '图一.jpg\n图片修改时间 · 2026-02-19T09:30\n识别原文\n100级'
    accept('ocr.observation', ['2026-02-19T09:30', proof, { playerId: '001', stageFloor: '' }])
    accept('ocr.observation', ['002026-02-19T09:30', proof])
    expect(() => accept('ocr.observation', ['2026-02-30T12:00', proof])).toThrow()
    expect(() =>
      accept('ocr.observation', ['2026-02-19T09:30', proof, { playerId: 12 }]),
    ).toThrow()
    expect(() =>
      accept('ocr.observation', ['2026-02-19T09:30', proof, { name: '假字段' }]),
    ).toThrow()
  })
  it('字段和单位值可回读，估算与原始经验的单位表互相独立', () => {
    const workspace = [
      { id: 'settings.skin', value: 'ability-5' },
      { id: 'plan.policy', value: 'priority' },
      { id: 'overview.compareRounds', value: '["cycle:1"]' },
      { id: 'prediction.unit', value: 'ZZ' },
      { id: 'entry.zoneOverride', value: '' },
      { id: 'experienceUnit', value: 'EE' },
    ]
    validateJournal({ ...blank(), workspace })
    expect(() =>
      validateJournal({ ...blank(), workspace: [{ id: 'experienceUnit', value: 'ZZ' }] }),
    ).toThrow()
    expect(() =>
      validateJournal({
        ...blank(),
        workspace: [{ id: 'overview.compareRounds', value: '[1]' }],
      }),
    ).toThrow()
    expect(() =>
      validateJournal({
        ...blank(),
        workspace: [{ id: 'entry.revision', value: '9007199254740992' }],
      }),
    ).toThrow()
    expect(() =>
      validateJournal({ ...blank(), drafts: JSON.parse('{"__proto__":"value"}') }),
    ).toThrow()
  })
})

describe('历史引用按当时版本判断', () => {
  it('同毫秒的旧面板可作为证据，之后版本不可倒灌', () => {
    const changed = {
      ...original,
      calculator: { ...calculator, current: ['0', '0', '0', '0', '0'] },
      editedAt: known + 1,
      revisions: [{ until: known + 1, row: { ...original, calculator } }],
    }
    const before = { exp: '9', attack: '8', bonus: '7', crit: '6', other: '5' }
    const reference = { observationId: 'm', asOf: known + 1 }
    const linked = { ...purchase, before, beforeMeasurement: reference }
    validateJournal({ ...blank(), observations: [changed], events: [reset, linked] })
    const later = {
      ...linked,
      firstKnownAt: known + 2,
      beforeMeasurement: { ...reference, asOf: known + 2 },
    }
    expect(() =>
      validateJournal({ ...blank(), observations: [changed], events: [reset, later] }),
    ).toThrow(/面板/)
    const prior = {
      ...linked,
      beforeMeasurement: { ...reference, asOf: known },
      before: { exp: '0', attack: '0', crit: '0', bonus: '0', other: '0' },
    }
    expect(() =>
      validateJournal({ ...blank(), observations: [changed], events: [reset, prior] }),
    ).toThrow(/面板/)
  })
  it('旧余额可用原事件时刻，修时后必须补新版本', () => {
    const corrected = { ...time, timestamp: time.timestamp - 60000 }
    const revised = {
      ...reset,
      time: corrected,
      editedAt: known,
      revisions: [{ until: known, row: reset }],
    }
    const old = { ...blank(), events: [revised], balances: [balance] }
    expect(() => validateJournal(old)).toThrow(/余额/)
    const latest = { powerRaw: '0', time: corrected, knownAt: known }
    validateJournal({
      ...old,
      balances: [{ ...balance, versions: [...balance.versions, latest] }],
    })
    expect(() =>
      validateJournal({
        ...old,
        balances: [
          {
            ...balance,
            versions: [{ ...latest, time: { ...corrected, precision: 'second' } }, latest],
          },
        ],
      }),
    ).toThrow(/余额/)
  })
  it('解除关联再删除转生可以核验，早于购买删除则拒绝', () => {
    const unlinked = {
      ...purchase,
      rebirthId: undefined,
      editedAt: known + 3,
      revisions: [{ until: known + 3, row: purchase }],
    }
    const removed = {
      kind: 'event',
      id: 'r',
      source: 'manual',
      row: reset,
      deletedAt: known + 4,
    }
    validateJournal({ ...blank(), events: [unlinked], deletions: [removed] })
    expect(() =>
      validateJournal({
        ...blank(),
        events: [unlinked],
        deletions: [{ ...removed, deletedAt: known }],
      }),
    ).toThrow(/关联/)
  })
})

it('同一行不能一边独立导入一边又对应手填，同一来源也不能让第二行占用第一行', () => {
  const file = {
    id: 'b'.repeat(64),
    format: 'csv',
    rawText: 'observedAt,level\n2026-11-01T00:00,2\n2026-11-01T01:00,2',
    timeZone: 'UTC',
  }
  const saved = {
    ...original,
    id: 'i',
    source: 'csv_import',
    sourceFileId: file.id,
    sourceLine: 2,
  }
  const matched = { observationId: 'link', recordId: original.id, line: 3 }
  const journal = { ...blank(), observations: [saved, original], sources: [file] }
  validateJournal({ ...journal, sources: [{ ...file, matches: [matched] }] })
  expect(() =>
    validateJournal({ ...journal, sources: [{ ...file, matches: [{ ...matched, line: 2 }] }] }),
  ).toThrow()
  expect(() =>
    validateJournal({
      ...journal,
      sources: [{ ...file, matches: [{ ...matched, recordId: 'i' }] }],
    }),
  ).toThrow()
  expect(() =>
    validateJournal({ ...journal, observations: [saved, { ...saved, id: 'other' }] }),
  ).toThrow()
})

it('来源对应只能指向观测或明确转生，删除前的已知强化不能替代等级', () => {
  const link = { observationId: 'link', recordId: 'u', line: 2 }
  const file = {
    id: 'c'.repeat(64),
    format: 'txt',
    rawText: '2026.11.01\n00:00 1',
    timeZone: 'UTC',
    matches: [link],
  }
  const gone = { id: 'u', source: 'manual', kind: 'event', deletedAt: known + 3, row: purchase }
  expect(() =>
    validateJournal({ ...blank(), events: [reset], sources: [file], deletions: [gone] }),
  ).toThrow()
  validateJournal({
    ...blank(),
    events: [reset],
    sources: [{ ...file, matches: [{ ...link, recordId: 'r' }] }],
  })
})

describe('冻结记录与原始输入一起恢复', () => {
  it('错误的预测、对账或规划内容不能仅凭编号通过', () => {
    for (const kind of ['validation', 'check', 'plan']) {
      expect(() =>
        validateJournal({
          ...blank(),
          entries: [{ id: 'forged', kind, createdAt: known, payload: '{}' }],
        }),
      ).toThrow()
    }
    for (const name of ['planTrials', 'validationRuns', 'forecastChecks']) {
      expect(() => validateJournal({ ...blank(), [name]: [{ id: 'forged' }] })).toThrow()
    }
  })
  it('保留冻结时刻的版本，在同毫秒内先修订再删除仍可核对，丢失原版则拒绝', () => {
    const initial = { ...original, level: '1000000' }
    const data = { ...blank(), observations: [initial] }
    const saved = freeze(data, known, '1002000')
    expect(saved).toBeDefined()
    if (!saved) return
    const entry = check(
      timeline(data, known),
      { at: time.timestamp + 86400000, level: '1002000', model: 'test' },
      'forecast',
    )
    data.entries = [saved, entry]
    validateJournal(data)
    const corrected = {
      ...initial,
      level: '1000001',
      editedAt: known,
      revisions: [{ until: known, row: initial }],
    }
    const gone = {
      id: 'm',
      source: 'manual',
      kind: 'observation',
      deletedAt: known,
      row: corrected,
    }
    const archived = { ...data, observations: [], deletions: [gone] }
    validateJournal(archived)
    const lost = { ...gone, row: { ...corrected, revisions: undefined } }
    expect(() => validateJournal({ ...archived, deletions: [lost] })).toThrow()
    expect(() => validateJournal({ ...data, entries: [saved, saved] })).toThrow()
    expect(() =>
      validateJournal({ ...data, entries: [{ ...entry, createdAt: known - 1 }] }),
    ).toThrow()
  })
})

it('本地整分钟按来源时区核对，精确到秒也须能在该时区显示', () => {
  const historical = {
    timestamp: Date.parse('1898-02-01T00:00:00+08:00') - 343000,
    timeZone: 'Asia/Shanghai',
    precision: 'minute',
  }
  validateFact({ ...original, time: historical })
  expect(() =>
    validateFact({
      ...original,
      time: { ...historical, timestamp: historical.timestamp + 1000 },
    }),
  ).toThrow()
  expect(() =>
    validateFact({
      ...original,
      time: { timestamp: Date.UTC(10000, 0, 1), precision: 'second', timeZone: 'UTC' },
    }),
  ).toThrow()
})

it('独立事实也要核对来源摘要，旧参数修复不得吞掉未知字段', () => {
  const imported = {
    ...original,
    source: 'txt_import',
    sourceLine: 1,
    sourceFileId: 'not-a-digest',
  }
  expect(() => validateFact(imported)).toThrow(/来源/)
  expect(() =>
    normalizeLegacyWorkspace([{ id: 'prediction.windowHours', value: 12, unknown: true }]),
  ).toThrow(/字段/)
  expect(
    normalizeLegacyWorkspace([{ id: 'prediction.windowHours', value: { hours: 12 } }]),
  ).toEqual([{ id: 'prediction.windowHours', value: '旧参数格式无效（{"hours":12}）' }])
})
