import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/level_history_2026.txt?raw'
import { combine, decodeBackup, encodeBackup } from './archive'
import { check } from './checks'
import { blank, type Journal, type Observation } from './model'
import { parseText, replayLegacyTxtSource } from './text'
import { timeline } from './timeline'

const zone = 'Asia/Shanghai'
const at = Date.UTC(2026, 0, 1)
const when = (minutes = 0) => ({
  timestamp: at + minutes * 60000,
  precision: 'minute' as const,
  timeZone: zone,
})
const measurement = (id: string, level: string, minutes = 0): Observation => ({
  id,
  time: when(minutes),
  source: 'manual',
  level,
  sequence: 2,
})
function recorded(...observations: Observation[]): Journal {
  return { ...blank(), observations }
}
const wire = (journal: Journal) =>
  JSON.stringify({ schemaVersion: 15, format: 'idle-growth-journal', ...journal })
function old(version: number): Record<string, unknown> {
  const input: Record<string, unknown> = {
    schemaVersion: version,
    settings: { timeZone: 'UTC' },
    events: [],
    sources: [],
    observations: [measurement('level', '9876543210987654321')],
  }
  if (version > 1) input.deletions = [{ id: 'erased', kind: 'event', source: 'manual' }]
  if (version > 2) input.workspace = [{ id: 'level', value: ' 未完成 ' }]
  if (version > 4) input.historyRevision = 9
  if (version > 5) input.balances = []
  if (version > 7) input.planTrials = []
  if (version > 8) input.forecastChecks = []
  if (version > 13) input.validationRuns = []
  return input
}
describe('单档备份', () => {
  it('新旧对账会同时保留，新版凭据不写入兼容档；冲突不能带入同批其他记录', async () => {
    const data = recorded(measurement('p', '5'))
    const checkAt = at + 86400000
    const model = 'segment_average_v1'
    data.entries = [
      check(timeline(data, at + 1000), { at: checkAt, level: '9', model }, 'forecast'),
    ]
    data.forecastChecks = [
      {
        id: JSON.stringify(['observation', checkAt, 'p', at, '5', model, '8']),
        basis: 'observation',
        originId: 'p',
        originAt: at,
        originLevel: '5',
        issuedAt: at + 2000,
        savedAt: at + 3000,
        model,
        predictedLevel: '8',
        targetAt: checkAt,
      },
    ]
    const preserved = await decodeBackup(encodeBackup(data))
    expect(preserved).toEqual(data)
    const forOld = await decodeBackup(encodeBackup(data, true))
    expect(forOld).toEqual({ ...data, entries: [] })
    expect(combine(forOld, preserved, 'merge').data).toEqual(data)
    const conflict = structuredClone(data)
    conflict.observations.push(measurement('extra', '7', 10))
    conflict.entries[0].createdAt++
    expect(() => combine(preserved, conflict, 'merge')).toThrow(/冲突/)
    expect(preserved).toEqual(data)
  })
  it.each(Array.from({ length: 14 }, (_, index) => index + 1))(
    '旧 v%i 迁移后在新格式和 v14 均无损',
    async (version) => {
      const imported = await decodeBackup(JSON.stringify(old(version)))
      expect(imported.observations[0].level).toBe('9876543210987654321')
      expect(imported.settings.timeZone).toBe('UTC')
      expect(imported.deletions).toHaveLength(version >= 2 ? 1 : 0)
      expect(imported.workspace).toEqual(
        version >= 3 ? [{ id: 'level', value: ' 未完成 ' }] : [],
      )
      expect(imported.historyRevision).toBe(version >= 5 ? 9 : undefined)
      const copied = combine(blank(), imported, 'empty')
      expect(copied.added).toBe(1)
      for (const legacy of [false, true]) {
        const reloaded = await decodeBackup(encodeBackup(copied.data, legacy))
        expect(reloaded).toEqual(imported)
        expect(combine(copied.data, reloaded, 'merge')).toMatchObject({
          added: 0,
          skipped: 1,
          data: copied.data,
        })
      }
    },
  )
  it('原生格式包括草稿，兼容导出只写入 v14 的档案表', async () => {
    const original = recorded(measurement('a', '10'), measurement('b', '11', 30))
    const second = original.observations[1]
    const before = { ...second, level: '12', firstKnownAt: at + 1800000 }
    Object.assign(second, {
      firstKnownAt: at + 1800000,
      editedAt: at + 2400000,
      revisions: [{ row: before, until: at + 2400000 }],
    })
    original.drafts = { level: '0012', note: '核对\n备注' }
    const native = encodeBackup(original)
    expect(await decodeBackup(native)).toEqual(original)
    const export14 = encodeBackup(original, true)
    expect(JSON.parse(export14)).toMatchObject({
      schemaVersion: 14,
      observations: original.observations,
    })
    for (const key of ['drafts', 'entries', 'format'])
      expect(JSON.parse(export14)).not.toHaveProperty(key)
    expect(await decodeBackup(export14)).toEqual({ ...original, drafts: {} })
    const restored = combine(blank(), original, 'empty')
    expect(restored.added).toBe(2)
    restored.data.observations[1].revisions![0].row.note = '改动'
    expect(before).not.toHaveProperty('note')
  })
  it.each([
    [1, 'deletions'],
    [2, 'workspace'],
    [3, 'historyRevision'],
    [4, 'aliases'],
    [5, 'balances'],
    [7, 'planTrials'],
    [8, 'forecastChecks'],
    [13, 'validationRuns'],
    [14, 'drafts'],
    [14, 'extra'],
  ] as const)('v%i 不接受越界字段 %s', async (version, key) => {
    await expect(decodeBackup(JSON.stringify({ ...old(version), [key]: [] }))).rejects.toThrow(
      /字段/,
    )
  })
  it('拒绝不认识的版本、混淆格式、坏 JSON 或缺表，绝不隐式清空历史', async () => {
    for (const input of [
      '{}',
      'null',
      '[1]',
      'not json',
      ...[0, '14', 1.1, 15, 16].map((schemaVersion) =>
        JSON.stringify({ ...old(14), schemaVersion }),
      ),
    ]) {
      await expect(decodeBackup(input)).rejects.toThrow()
    }
    for (const [version, key] of [
      [1, 'events'],
      [2, 'deletions'],
      [3, 'workspace'],
      [6, 'balances'],
      [8, 'planTrials'],
      [9, 'forecastChecks'],
      [14, 'validationRuns'],
    ] as const) {
      const data = old(version)
      delete data[key]
      await expect(decodeBackup(JSON.stringify(data))).rejects.toThrow()
    }
    await expect(
      decodeBackup(wire(blank()).replace('idle-growth-journal', 'unrelated')),
    ).rejects.toThrow()
    await expect(
      decodeBackup(wire(blank()).replace('"drafts":{}', '"drafts":{"__proto__":"bad"}')),
    ).rejects.toThrow()
  })
})
async function sourceHistory(text: string): Promise<Journal> {
  const { source, rows } = await parseText(text, 'txt', zone)
  return {
    ...recorded(...rows.map((row) => ({ ...row, firstKnownAt: at + 86400000 }))),
    sources: [source],
  }
}
describe('原文逐行回放', () => {
  it('手工对应的观察值可以改动，但对应时必须存在与原文一致的版本', async () => {
    const data = await sourceHistory('2026.01.01\n08:00 500')
    const original = { ...measurement('actual', '500'), firstKnownAt: at + 5 }
    const edited = {
      ...original,
      level: '490',
      time: when(3),
      editedAt: at + 600000,
      revisions: [{ until: at + 600000, row: original }],
    }
    data.sources[0].matches = [
      { line: 2, recordId: original.id, observationId: data.observations[0].id },
    ]
    data.observations = [edited]
    expect((await decodeBackup(wire(data))).observations).toEqual([edited])
    original.level = '450'
    await expect(decodeBackup(wire(data))).rejects.toThrow(/原文/)
  })
  it('旧 TXT 中断日期只允许整份兼容回放，不能把现代首行与旧的后续行拼接', async () => {
    const raw = '2026.01.01\n08:00 500\n2026年01月02日\n08:00 600'
    const modern = await sourceHistory(raw)
    expect(modern.observations).toHaveLength(1)
    const original = await replayLegacyTxtSource(modern.sources[0])
    expect(original.rows).toHaveLength(2)
    const saved = { ...modern, observations: original.rows }
    expect(await decodeBackup(encodeBackup(saved, true))).toEqual(saved)
    saved.observations[0] = modern.observations[0]
    expect(() => encodeBackup(saved, true)).toThrow(/原文/)
    await expect(decodeBackup(wire(saved))).rejects.toThrow(/原文/)
  })
  it('旧导入事件及其删除标记按来源行保留，不冒充该行的观测编号', async () => {
    const saved = await sourceHistory('2026.01.01\n08:00 1')
    const sourceFileId = saved.sources[0].id
    saved.events = [
      {
        id: 'reset',
        source: 'txt_import',
        sourceFileId,
        sourceLine: 2,
        time: when(),
        sequence: 1,
        type: 'rebirth',
      },
    ]
    saved.deletions = [
      { id: 'previous', source: 'txt_import', sourceFileId, sourceLine: 2, kind: 'event' },
    ]
    expect(await decodeBackup(encodeBackup(saved, true))).toEqual(saved)
  })
  it('公开历史追加日期后完整复验，保持早期、百万级及千万级及同刻记录', async () => {
    const data = await sourceHistory(fixture)
    const extra = await sourceHistory('2026.12.20\n08:00 15000000\n' + fixture)
    const importedAt = Date.UTC(2026, 11, 21)
    for (const record of [...data.observations, ...extra.observations])
      record.firstKnownAt = importedAt
    const restored = await decodeBackup(encodeBackup(data, true))
    const newer = await decodeBackup(encodeBackup(extra))
    const { added, skipped, data: merged } = combine(restored, newer, 'merge')
    expect([added, skipped]).toEqual([1, 341])
    expect(merged.sources).toHaveLength(2)
    const accepted = await decodeBackup(encodeBackup(merged))
    const earlier = timeline(accepted, Date.UTC(2026, 11, 8, 2, 2))
    expect(earlier.points).toHaveLength(335)
    expect(earlier.rounds).toHaveLength(17)
    expect(earlier.latest?.level).toBe('12904900')
    expect(earlier.points.some((p) => p.level === '1')).toBe(true)
    expect(earlier.points.some((p) => p.level.length === 7)).toBe(true)
    expect(encodeBackup(combine(accepted, newer, 'merge').data)).toBe(encodeBackup(merged))
  })
  it('重算来源、行号、同刻原始次序和原始值，不能只检查外形', async () => {
    const archive = await sourceHistory('2026.01.01\n08:00 1\n08:00 858\n08:00 1')
    expect(archive.observations).toHaveLength(3)
    expect(await decodeBackup(wire(archive))).toEqual(archive)
    const corruptions: ((data: Journal) => void)[] = [
      (data) => {
        data.sources[0].rawText += '\n改动'
      },
      (data) => {
        data.observations[1].sourceLine = 11
      },
      (data) => {
        data.observations[1].level = '999'
      },
      (data) => {
        data.observations[1].time.timestamp += 60000
      },
      (data) => {
        data.observations[1].note = '新增'
      },
      (data) => {
        data.observations[1].id = '伪造编号'
      },
      (data) => {
        data.observations[0].sequence = 6
        data.observations[2].sequence = 2
      },
    ]
    for (const corrupt of corruptions) {
      const changed = structuredClone(archive)
      corrupt(changed)
      await expect(decodeBackup(wire(changed))).rejects.toThrow()
    }
  })
  it('CSV 删除镜像保留修订，校对第一版备注与物理行号', async () => {
    const { source, rows } = await parseText(
      'date,time,level,note\n2026-01-01,08:00,12,"起点,逗号"',
      'csv',
      zone,
    )
    expect(rows[0].note).toBe('起点,逗号')
    const first = { ...rows[0], firstKnownAt: at + 10 }
    const changed = {
      ...first,
      level: '11',
      editedAt: at + 30,
      revisions: [{ row: first, until: at + 30 }],
    }
    const archive = blank()
    archive.sources = [source]
    archive.deletions = [
      {
        id: changed.id,
        kind: 'observation',
        source: changed.source,
        sourceFileId: source.id,
        sourceLine: 2,
        deletedAt: at + 40,
        row: changed,
      },
    ]
    expect(await decodeBackup(wire(archive))).toEqual(archive)
    first.note = '替换'
    await expect(decodeBackup(wire(archive))).rejects.toThrow(/原文/)
  })
  it('旧档只有改后结果时保留修改，仅核对可追溯的行', async () => {
    const data = await sourceHistory('2026.01.01\n08:00 500')
    const row = data.observations[0]
    delete row.firstKnownAt
    row.editedAt = at + 1000
    row.level = '501'
    const legacy = JSON.stringify({ ...old(1), observations: [row], sources: data.sources })
    expect((await decodeBackup(legacy)).observations[0]).toEqual(row)
  })
  it('已对应的原文行必须准确，不能被另一档同编号的记录、删除标记或别名占用', async () => {
    const data = await sourceHistory('2026.01.01\n08:00 500')
    const row = data.observations[0]
    data.observations = [measurement('real', '500')]
    data.sources[0].matches = [{ line: 2, recordId: 'real', observationId: row.id }]
    expect(await decodeBackup(wire(data))).toEqual(data)
    const occupant = recorded(measurement(row.id, '11', 30))
    const removed = blank()
    removed.deletions = [{ id: row.id, source: 'manual', kind: 'observation' }]
    const alias = recorded({
      ...measurement('alias', '12', 50),
      calculatorReading: { experiencePerMinute: '1', experienceUnit: 'CC' },
    })
    alias.aliases = [{ id: row.id, recordId: 'alias' }]
    for (const other of [occupant, removed, alias]) {
      expect(() => combine(data, other, 'merge')).toThrow()
      expect(() => combine(other, data, 'merge')).toThrow()
    }
    data.sources[0].matches[0].line = 3
    await expect(decodeBackup(wire(data))).rejects.toThrow()
  })
})
describe('安全合并', () => {
  it('同一原始组从 TXT 和 CSV 分别导入仍只记一条，两份原文都保留', async () => {
    const fromText = await sourceHistory('2026.01.01\n08:00 300')
    const parsed = await parseText('date,time,level,note\n2026-01-01,08:00,300,', 'csv', zone)
    const fromCsv = { ...recorded(...parsed.rows), sources: [parsed.source] }
    for (const [a, b] of [
      [fromText, fromCsv],
      [fromCsv, fromText],
    ]) {
      const merged = combine(a, b, 'merge')
      expect(merged.added).toBe(0)
      expect(merged.data.observations).toEqual(a.observations)
      expect(merged.data.sources).toHaveLength(2)
      expect(await decodeBackup(encodeBackup(merged.data))).toEqual(merged.data)
    }
    for (const archive of [fromText, fromCsv]) {
      const row = archive.observations[0]
      archive.observations = []
      archive.deletions = [
        {
          source: row.source,
          id: row.id,
          kind: 'observation',
          sourceFileId: row.sourceFileId,
          sourceLine: row.sourceLine,
        },
      ]
    }
    expect(combine(fromText, fromCsv, 'merge').data.deletions).toEqual(fromText.deletions)
  })
  it('仅日期的独立变化不构成同刻位置冲突', () => {
    const left = blank(),
      right = blank()
    const time = { date: '2026-01-01', precision: 'date' as const, timeZone: zone }
    left.events = [{ type: 'realm_change', id: 'realm', source: 'manual', sequence: 0, time }]
    right.events = [
      {
        type: 'talent_change',
        id: 'talent',
        source: 'manual',
        sequence: 0,
        time,
        talentTier: 'IV',
      },
    ]
    expect(combine(left, right, 'merge').added).toBe(1)
  })
  it('手填同编号的两份首次获知时间冲突，不能擅自改写旧时间线', () => {
    const a = measurement('manual', '100')
    const local = recorded({ ...a, firstKnownAt: at + 100 })
    const remote = recorded({ ...a, firstKnownAt: at + 500 })
    expect(() => combine(local, remote, 'merge')).toThrow(/冲突/)
    expect(combine(local, recorded(a), 'merge').data).toEqual(local)
  })
  it('已有同刻记录时，不能只凭未占用的位置追加另一台设备的计算器实测', () => {
    const a = recorded(measurement('local', '10'))
    const b = recorded({ ...measurement('remote', '20'), calculatorReading: {}, sequence: 4 })
    expect(() => combine(a, b, 'merge')).toThrow(/同刻/)
  })
  it('独立导入同一文件不改写首次获知时间，保留本机版本并提示', async () => {
    const local = await sourceHistory('2026.01.01\n08:00 7')
    const remote = structuredClone(local)
    remote.observations[0].firstKnownAt = at + 90000000
    const plan = combine(local, remote, 'merge')
    expect(plan.data).toEqual(local)
    expect(plan.warnings.join(' ')).toMatch(/首次获知/)
  })
  it('重复的旧版验证按对应编号和版本核对，保留本机签发顺序，独立验证不受无关别名影响', async () => {
    const issued = Date.UTC(2026, 9, 21)
    const stamp = { timestamp: issued, precision: 'second' as const, timeZone: zone }
    function issuedBy(id: string) {
      const data = recorded({
        ...measurement(id, '1'),
        time: stamp,
        firstKnownAt: issued,
        sequence: 4,
        calculatorReading: { experiencePerMinute: '5', experienceUnit: 'CC' },
      })
      data.events = [
        {
          id: 'area',
          source: 'manual',
          type: 'realm_change',
          realmName: '普通',
          time: stamp,
          firstKnownAt: issued,
          sequence: 2,
        },
      ]
      // Synthetic single-point results of the v14 author prior.
      const prior = { modelId: 'author_adaptive_v1', rateAaPerDay: 47.125753185445745 }
      const receipt = {
        version: 'eta-1.0',
        id: 'eta-1.0:' + issued + ':' + id,
        origin: id,
        at: issued,
        issued,
        sequence: 4,
        level: '1',
        policy: 'author_adaptive_v1/2026-12-10.1',
        cycle: 'cycle:' + id,
        goalStatus: '未设置',
        goal: { source: '未设置' },
        reason: '',
        curves: { timed: prior, M0: null, M1: prior, M2: prior, adjusted: false },
        edges: [],
        weights: { M3: 1, M4: 1 },
        calibration: { reason: '非转生首段', samples: [], factor: null },
        inputs: [
          [id, 0, issued],
          ['area', 0, issued],
        ],
        context: JSON.stringify([['area'], [], { realmName: '普通' }, id]),
        targets: [1792542633393, 1792555467140, 1792590301597].map((estimate, i) => ({
          level: String(1000000 * (i + 1)),
          rank: i + 1,
          player: false,
          eta: { M0: null, M1: estimate, M2: estimate, M3: estimate, M4: estimate },
        })),
      }
      if (id === 'peer') receipt.inputs.reverse()
      data.validationRuns = [receipt]
      return data
    }
    const local = issuedBy('own'),
      other = issuedBy('peer')
    other.aliases = [{ id: 'own', recordId: 'peer' }]
    const repeated = combine(local, other, 'merge')
    expect(repeated.data.validationRuns).toEqual(local.validationRuns)
    const justFacts = { ...local, validationRuns: [] }
    const restored = combine(justFacts, other, 'merge')
    expect(restored.data.validationRuns[0]).toMatchObject({
      origin: 'own',
      id: 'eta-1.0:' + issued + ':own',
    })
    // .1 could store the event first. Full backups retain that evidence.
    // Only a v14 copy must put the observation before the event.
    const full = await decodeBackup(encodeBackup(restored.data))
    expect(full).toEqual(restored.data)
    expect(full.validationRuns[0]).toMatchObject({
      inputs: [
        ['area', 0, issued],
        ['own', 0, issued],
      ],
    })
    const compatible = await decodeBackup(encodeBackup(full, true))
    expect(compatible).toEqual({ ...restored.data, validationRuns: local.validationRuns })
    expect(full).toEqual(restored.data)
    const unrelated = recorded({ ...measurement('a', '88'), calculatorReading: {} })
    unrelated.aliases = [{ id: 'b', recordId: 'a' }]
    const same = combine(
      blank(),
      {
        ...local,
        aliases: unrelated.aliases,
        observations: [...local.observations, ...unrelated.observations],
      },
      'merge',
    )
    expect(same.data.validationRuns).toEqual(local.validationRuns)
  })
  it('同刻来源内容已经修改、删除或另有对应时，仍不能并入冲突的来源组', async () => {
    const left = await sourceHistory('2026.01.01\n08:00 1')
    const right = await sourceHistory('2026.01.01\n08:00 9')
    right.observations[0].sequence = 4
    const original = left.observations[0]
    const deleted = structuredClone(left)
    deleted.observations = []
    deleted.deletions.push({
      id: original.id,
      source: original.source,
      kind: 'observation',
      sourceFileId: original.sourceFileId,
      sourceLine: original.sourceLine,
    })
    const moved = structuredClone(left)
    moved.observations = [
      {
        ...original,
        time: when(60),
        editedAt: at + 90000000,
        revisions: [{ until: at + 90000000, row: original }],
      },
    ]
    const linked = structuredClone(left)
    linked.observations = [measurement('one', '1')]
    linked.sources[0].matches = [{ observationId: original.id, recordId: 'one', line: 2 }]
    for (const data of [deleted, moved, linked]) {
      await decodeBackup(encodeBackup(data, true))
      expect(() => combine(data, right, 'merge')).toThrow(/同刻|同一时刻/)
      expect(() => combine(right, data, 'merge')).toThrow(/同刻|同一时刻/)
    }
  })
  it('独立计算器转生和实测可去重，余额、购买及已配对的来源都指向本机编号', async () => {
    function device(prefix: string) {
      const data = recorded({
        ...measurement(prefix + 'obs', '500', 30),
        calculatorReading: { rebirthAt: '2026-01-01T08:00' },
      })
      data.events = [
        {
          id: prefix + 'reset',
          source: 'manual',
          type: 'rebirth',
          sequence: 2,
          time: when(),
          note: '收益计算器确认的转生时间',
        },
      ]
      return data
    }
    const local = device('local')
    const remote = device('remote')
    const manual = structuredClone([local, remote])
    for (const side of manual) delete side.events[0].note
    expect(() => combine(manual[0], manual[1], 'merge')).toThrow(/同刻/)
    remote.events.push({
      id: 'buy',
      source: 'manual',
      type: 'upgrade',
      upgradeName: '攻击',
      sequence: 2,
      time: when(60),
      rebirthId: 'remotereset',
    })
    remote.balances = [
      {
        id: 'balance',
        source: 'manual',
        phase: 'afterSettlement',
        eventId: 'remotereset',
        versions: [
          { time: when(), knownAt: at + 5000, powerRaw: '9007199254740993123456789012' },
        ],
      },
    ]
    const raw = await sourceHistory('2026.01.01\n08:00 1\n08:30 500')
    const source = raw.sources[0]
    source.matches = raw.observations.map((r, i) => ({
      line: i + 2,
      observationId: r.id,
      recordId: i === 0 ? 'remotereset' : 'remoteobs',
    }))
    remote.sources = [source]
    remote.workspace = [
      { id: 'entry.position', value: 'remoteobs' },
      { id: 'entry.reset', value: 'remotereset' },
      { id: 'entry.revision', value: '7' },
      { id: 'overview.settlementEvent', value: 'remotereset' },
    ]
    const merged = combine(local, remote, 'merge')
    expect(merged).toMatchObject({ added: 1, skipped: 2 })
    expect(merged.data.observations).toEqual(local.observations)
    expect(merged.data.events[1]).toMatchObject({ rebirthId: 'localreset' })
    expect(merged.data.balances[0].eventId).toBe('localreset')
    expect(merged.data.workspace.map((row) => row.value)).toEqual([
      'localobs',
      'localreset',
      String(Number.MAX_SAFE_INTEGER),
      'localreset',
    ])
    expect(merged.data.sources[0].matches?.map((m) => m.recordId)).toEqual([
      'localreset',
      'localobs',
    ])
    expect(await decodeBackup(encodeBackup(merged.data, true))).toEqual(merged.data)
    expect(combine(merged.data, remote, 'merge').data).toEqual(merged.data)
    expect(combine(remote, merged.data, 'merge').added).toBe(0)
  })
  it('同一编号即使现值相同，不同的修改前证据也会阻止合并', () => {
    const input = measurement('a', '10')
    const make = (level: string) =>
      recorded({
        ...input,
        editedAt: at + 10000,
        revisions: [{ until: at + 10000, row: { ...input, level } }],
      })
    expect(() => combine(make('11'), make('12'), 'merge')).toThrow(/修订/)
  })
  it('空档模式只在未存历史或设置时允许明确替换草稿；不自动清空历史', () => {
    const local = blank()
    local.drafts = { text: '保留' }
    const input = recorded(measurement('x', '3'))
    expect(combine(local, input, 'empty').warnings.join(' ')).toMatch(/替换.*草稿/)
    expect(combine(local, input, 'merge').data.drafts).toEqual(local.drafts)
    expect(() => combine(blank('UTC'), input, 'empty')).toThrow(/设置/)
  })
  it('文件上方增行后仍按组去重，保留两份原文、首个行号与已有同刻次序', async () => {
    const first = '2026.01.01\n08:00 999\n08:00 1'
    const left = await sourceHistory(first),
      right = await sourceHistory('2026.01.02\n07:00 8\n' + first)
    right.events = [
      { id: 'rebirth', source: 'manual', sequence: 3, time: when(), type: 'rebirth' },
    ]
    const snapshot = structuredClone([left, right])
    const { data, added, skipped } = combine(left, right, 'merge')
    expect({ added, skipped }).toEqual({ added: 2, skipped: 2 })
    expect(data.sources).toHaveLength(2)
    expect(data.observations.map((row) => row.sourceLine)).toEqual([2, 3, 2])
    expect(combine(data, right, 'merge')).toMatchObject({ data, added: 0 })
    expect(await decodeBackup(encodeBackup(data))).toEqual(data)
    data.sources[0].fileName = '测试'
    data.observations[0].level = '123'
    expect([left, right]).toEqual(snapshot)
  })
  it('独立设备等值计算器观测归并，别名、旧草稿的轮次和编辑目标指向本机记录', () => {
    const local = recorded({
      ...measurement('l', '123'),
      calculatorReading: { experiencePerMinute: '1', experienceUnit: 'CC' },
    })
    const received = recorded({ ...local.observations[0], id: 'r' })
    received.aliases = [{ id: 'l', recordId: 'r' }]
    received.workspace = [
      { id: 'entry.existing', value: 'r' },
      { id: 'overview.compareBase', value: 'cycle:r' },
      { id: 'overview.compareRounds', value: '["cycle:r","cycle:prior"]' },
    ]
    const { data, added } = combine(local, received, 'merge')
    expect(added).toBe(0)
    expect(data.aliases).toEqual([{ id: 'r', recordId: 'l' }])
    expect(data.workspace.map((row) => row.value)).toEqual([
      'l',
      'cycle:l',
      '["cycle:l","cycle:prior"]',
    ])
    expect(combine(data, received, 'merge').data).toEqual(data)
    const peer = structuredClone(received)
    peer.aliases = []
    expect(combine(local, peer, 'merge').data.aliases).toEqual(data.aliases)
  })
  it('本机草稿和旧工作区按组保留，导入独立项时明确提示', () => {
    const left = blank(),
      right = blank('UTC')
    left.drafts = { text: '本机' }
    right.drafts = { text: '外部', interval: '42' }
    left.workspace = [{ id: 'target.attack', value: '34' }]
    right.workspace = [
      { id: 'target.crit', value: '72' },
      { id: 'guides.query', value: '轮次' },
    ]
    expect(() => combine(left, right, 'empty')).toThrow()
    const result = combine(left, right, 'merge')
    expect(result.data.workspace).toEqual([...left.workspace, right.workspace[1]])
    expect(result.data.drafts).toEqual({ text: '本机', interval: '42' })
    expect(result.data.settings.timeZone).toBe(zone)
    expect(result.warnings.length).toBeGreaterThan(0)
    expect(combine(result.data, right, 'merge').data).toEqual(result.data)
  })
  it('不能将删除和活跃、不同修订、同刻占位、不同玩家偷偷合并', () => {
    const original = recorded({ ...measurement('x', '1'), playerId: '001' })
    const deletion = blank()
    deletion.deletions = [{ id: 'x', source: 'manual', kind: 'observation' }]
    const others = [
      deletion,
      recorded(measurement('x', '2')),
      recorded(measurement('z', '3')),
      recorded({ ...measurement('y', '4', 1), playerId: '1' }),
    ]
    for (const peer of others) {
      const before = structuredClone([original, peer])
      expect(() => combine(original, peer, 'merge')).toThrow()
      expect(() => combine(peer, original, 'merge')).toThrow()
      expect([original, peer]).toEqual(before)
    }
    expect(() => combine(original, original, 'empty')).toThrow()
    const mixed = recorded(...original.observations, ...others[3].observations)
    expect(combine(blank(), mixed, 'empty').data).toEqual(mixed)
  })
})

it('完整保留曾用中间版日期规则导入的原文、手工匹配与已存记录', async () => {
  // Early rules would include line 4 and change the same-instant group of line 2.
  // Intermediate rules reject line 4 but still assign line 7 to January 1st.
  const raw =
    '2026.01.01\n08:00 500\n2026年1月2日\n08:00 600\n2026.01.01\n01月03日\n09:00 700\n10:00 800'
  const { source } = await parseText(raw, 'txt', zone)
  const { rows } = await parseText('2026.01.01\n08:00 500\n09:00 700\n10:00 800', 'txt', zone)
  const data = recorded(
    { ...rows[0], sourceFileId: source.id },
    { ...rows[1], sourceLine: 7, sourceFileId: source.id },
    measurement('actual', '800', 120),
  )
  data.sources = [
    { ...source, matches: [{ line: 8, recordId: 'actual', observationId: rows[2].id }] },
  ]
  for (const legacy of [true, false]) {
    const restored = await decodeBackup(encodeBackup(data, legacy))
    expect(combine(blank(), restored, 'empty').data).toEqual(data)
    expect(combine(restored, data, 'merge').data).toEqual(data)
  }
})
