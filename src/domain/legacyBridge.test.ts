import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { combine, decodeBackup, encodeBackup } from './archive'
import { legacyPlan, legacyRun } from './legacy'
import { blank } from './model'
import { reviewPlans } from './planEvidence'
import { HOUR } from './time'
import { freeze, receipt } from './validation'

// Synthetic exports from 2026-12-29.2 in fake-indexeddb. Every source file
// passed the original verifyBackup. Each hourly row was saved manually at
// its timestamp, starting 2026-12-11 00:00 Asia/Shanghai (minute precision).
// The only external input to these tests is the original JSON, never a
// player database or an import of code from another application.
const samples = new Map(
  gunzipSync(readFileSync('fixtures/legacy-bridge-v14.jsonl.gz'))
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => {
      const { name, backup }: { name: string; backup: Record<string, unknown> } =
        JSON.parse(line)
      return [name, backup] as const
    }),
)

async function restore(name: string) {
  const wire = samples.get(name)
  if (!wire) throw Error('缺少旧版合成备份 ' + name)
  const data = await decodeBackup(JSON.stringify(wire))
  const restored = combine(blank(), data, 'empty').data
  const full = await decodeBackup(encodeBackup(restored))
  expect(full).toEqual(data)
  expect(JSON.parse(encodeBackup(full, true))).toEqual({ aliases: [], ...wire })
  expect(combine(full, data, 'merge').added).toBe(0)
  return full
}

// Levels 100, 200 and the indicated final reading. M0 exceeds the date
// range at level 747. At 1000 the two rounding rules differ by exactly 1 ms.
it.each([
  [1000, 2421151763098566, 2421151763098567],
  [747, 4404575612926259, 5872168512937142],
])('保留 %i 级原版与新版分别签发的达标毫秒', async (level, oldEta, nativeEta) => {
  const saved = await restore('blend-' + level)
  const run = legacyRun(saved.validationRuns.at(-1))
  expect(run.targets[0].level).toBe('1000000')
  expect(run.targets[0].eta).toMatchObject({ M3: oldEta, M4: oldEta })
  if (level === 747) expect(run.targets[0].eta).toMatchObject({ M0: null, M1: oldEta })
  for (const key of ['M3', 'M4'] as const) {
    const altered = structuredClone(run)
    altered.targets[0].eta[key] = oldEta + 1
    expect(() => legacyRun(altered)).toThrow('目标时刻')
  }
  const local = blank()
  for (const row of saved.observations) {
    local.observations.push(row)
    const entry = freeze(local, row.time.timestamp, undefined, local.entries)
    if (!entry) throw Error('预期签发新版预测')
    local.entries.push(entry)
  }
  const reopened = await decodeBackup(encodeBackup(local))
  expect(reopened.entries).toEqual(local.entries)
  expect(receipt(reopened.entries.at(-1)!).targets[0].eta).toMatchObject({
    M3: nativeEta,
    M4: nativeEta,
  })
})

// Both devices saved the same 100-level 5 CC/min calculator reading. The
// remote device then added a version event and a 120-level observation.
it('别名合并后保留实测在前的原输入顺序，兼容导出也能重放已删除事件', async () => {
  const local = await restore('alias-local')
  const remote = await restore('alias-remote')
  const { data } = combine(local, remote, 'merge')
  const signed = legacyRun(remote.validationRuns.at(-1))
  const expected = signed.inputs.map(([id, version, known]) => [
    id === 'z-remote' ? 'z-local' : id,
    version,
    known,
  ])
  expect(expected.map(([id]) => id)).toEqual(['obs-2', 'z-local', 'a-event'])
  const run = legacyRun(data.validationRuns.at(-1))
  expect(run.inputs).toEqual(expected)
  expect(combine(data, remote, 'merge').data.validationRuns).toEqual(data.validationRuns)

  const [event] = data.events.splice(0, 1)
  data.deletions.push({
    id: event.id,
    kind: 'event',
    source: event.source,
    deletedAt: run.issued + 1,
    row: event,
  })
  // Simulate the interleaved ID order saved by .1 before the fix.
  run.inputs.unshift(run.inputs.pop()!)
  data.validationRuns[data.validationRuns.length - 1] = run
  const native = await decodeBackup(encodeBackup(data))
  const copy = await decodeBackup(encodeBackup(native, true))
  expect(legacyRun(copy.validationRuns.at(-1)).inputs).toEqual(expected)
  expect(native).toEqual(data)
  expect(run.inputs[0][0]).toBe('a-event')
})

// Three rounds of [1, 1M, end] followed by [1, 1M], all in 遗忘 IV.
it('校准倍率为一时保留精确实测区间，超过一时使用情景速率', async () => {
  const small = await restore('calibration-1200000')
  const run = legacyRun(small.validationRuns.at(-1))
  expect(run.calibration.factor).toBe(1)
  expect(run.curves.adjusted).toBe(true)
  expect(run.curves.M2).toEqual(run.curves.M0)
  expect(run.curves.M2?.intervalRate?.gainRaw).toBe('999999999999999999')
  run.curves.M2!.intervalRate!.gainRaw = '1000000000000000000'
  expect(() => legacyRun(run)).toThrow('校准区间')
  const large = await restore('calibration-1500000')
  const adjusted = legacyRun(large.validationRuns.at(-1))
  expect(adjusted.calibration.factor).toBe(2.375)
  expect(adjusted.curves.M2).toEqual({ modelId: 'manual_scenario_v1', rateAaPerDay: 57 })
})

// Plans use 1M at 23:00, 1.2M at 00:00 and zero attributes. One day, no
// overhead, 10^18 raw/day fallback, search at +2 s, freeze at +3 s.
// Slot 1: deadline, 10^14 opening cash, 02:00–23:00, 领先日程.
it('等待开窗后先购买，首步从购买时的等级和时刻起算', async () => {
  const data = await restore('plan-1')
  const old = legacyPlan(data.planTrials[0])
  expect(old.initialAt).toBe(old.anchor + 2 * HOUR)
  expect(old.steps[0]).toMatchObject({
    start: '1471152',
    offset: 23 * HOUR,
    elapsed: 21 * HOUR,
  })
  const { plan } = reviewPlans(data, old.frozenAt, old.slot)[0]
  expect(plan.steps[0]).toMatchObject({
    kind: 'purchase',
    at: old.initialAt,
    spent: old.initialSpend,
  })
  expect(plan.steps[1]).toMatchObject({ kind: 'reset', at: old.anchor + 23 * HOUR })
  for (const change of [
    { start: '1199999' },
    { start: '1471153' },
    { elapsed: 23 * HOUR },
    { balance: '0' },
  ]) {
    const invalid = { ...old, steps: [{ ...old.steps[0], ...change }] }
    expect(() => legacyPlan(invalid)).toThrow('冻结规划')
  }
  old.initialAt!++
  old.steps[0].elapsed--
  expect(() => legacyPlan(old)).toThrow('期初购买时刻')
})

// Slots 2 and 3: target mode, no cash/window limit, priority other 100000
// or XP 100000.01, 等到最后可操作时刻.
it.each([
  ['plan-2', 'other', '3372', '100000', '3372'],
  ['plan-3', 'exp', '3372.72', '100000.01', '337272'],
] as const)('优先购买 %s 的额外属性也计入购齐判定', async (name, key, amount, goal, units) => {
  const data = await restore(name)
  const old = legacyPlan(data.planTrials[0])
  const choice = old.candidates[old.selected]
  expect(old.steps[0].after[key]).toBe(amount)
  expect(choice.hit).toBeUndefined()
  const { plan } = reviewPlans(data, old.frozenAt, old.slot)[0]
  expect(plan.targets[key]).toBe(goal)
  choice.hit = old.horizon
  expect(() => legacyPlan(old)).toThrow('终点')
  old.priority[key] = units
  expect(legacyPlan(old)).toEqual(old)
  old.priority[key] = String(BigInt(units) + 1n)
  expect(() => legacyPlan(old)).toThrow('终点')
})
