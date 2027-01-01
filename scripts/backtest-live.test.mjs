import test from 'node:test'
import assert from 'node:assert/strict'
import { importDomain } from './import-domain.mjs'
import { compareLive } from './backtest-live.mjs'
const { blank } = await importDomain('model')
const { freeze } = await importDomain('validation')
const t = (h) => Date.parse('2026-12-15T08:00:00+08:00') + h * 3600000
const read = (h, level) => ({
  id: 'sensitive-' + h,
  source: 'manual',
  sequence: 1,
  firstKnownAt: t(h),
  level: String(level),
  time: { timestamp: t(h), timeZone: 'Asia/Shanghai', precision: 'second' },
})
test('只回放已签发的输入，同一实测评分，回放不打印个人字段', () => {
  const data = blank()
  data.observations = [read(0, 1), read(6, 1200000), read(12, 1400000)]
  data.entries.push(freeze(data, t(12)))
  data.observations.push(read(18, 1550000), read(36, 1967000))
  const after = compareLive(data, t(37))
  assert.equal(after.origins, 1)
  assert.equal(after.levels['下一条'].count, 1)
  assert.equal(after.levels['24'].direct, 1)
  assert.equal(after.levels['12'].direct, 0)
  assert.equal(after.levels['12'].count, 1)
  assert.equal(after.firstMilestone.count, 0)
  assert.equal(after.firstMilestone.mae, null)
  assert.doesNotMatch(JSON.stringify(after), /sensitive/)
  assert.equal(compareLive(data, t(11)).origins, 0)
  assert.equal(compareLive(data, t(17)).levels['24'].count, 0)
})
