import { expect, it } from 'vitest'
import type { HistoryEvent, Observation } from './history'
import { segmentCycles } from './cycles'
import { rebirthLevelDetails } from './rebirthLevel'

function observation(
  id: string,
  level: string,
  timestamp: number,
  sequence = 0,
): Observation {
  return {
    id,
    level,
    sequence,
    source: 'manual',
    time: { timestamp, timeZone: 'Asia/Shanghai', precision: 'minute' },
  }
}
const old = observation('old', '20000000', 0)
const one = observation('one', '1', 60000, 2)
const after = observation('after', '9000000000000000000', 60000, 3)
const event: HistoryEvent = {
  id: 'event',
  type: 'rebirth',
  source: 'manual',
  time: one.time,
  sequence: 1,
}

it('只取上轮末条，不从更早轮、未来同刻记录或合成的 1 级外推', () => {
  const missing = observation('second', '1', 120000)
  const groups = segmentCycles([old, one, missing])
  expect(rebirthLevelDetails(groups, [], one.id)).toMatchObject({
    level: old.level,
    source: 'estimated',
    needsPrompt: true,
  })
  expect(rebirthLevelDetails(groups, [], missing.id)).toMatchObject({
    level: undefined,
    source: 'unknown',
    needsPrompt: true,
  })
  const exact = segmentCycles([{ ...old, time: one.time }, one, after], [event])
  for (const id of [event.id, one.id])
    expect(rebirthLevelDetails(exact, [event], id)).toMatchObject({
      level: old.level,
      source: 'observed',
      needsPrompt: false,
    })
})
it('填写和跳过都随边界保存，同刻配对的旧事件与等级共用一次询问', () => {
  for (const answer of ['12345678901234567890', null]) {
    const boundary = { ...one, confirmedFinalLevel: answer }
    const groups = segmentCycles([old, boundary, after], [event])
    for (const id of [event.id, boundary.id]) {
      expect(rebirthLevelDetails(groups, [event], id)).toMatchObject({
        answer,
        owner: boundary,
        needsPrompt: false,
        level: answer ?? old.level,
        source: answer === null ? 'estimated' : 'confirmed',
      })
    }
  }
  const legacy = { ...event, confirmedFinalLevel: '903' }
  expect(
    rebirthLevelDetails(segmentCycles([one], [legacy]), [legacy], one.id),
  ).toMatchObject({ answer: '903', needsPrompt: false })
})
