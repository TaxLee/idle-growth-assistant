import { parseLevel, powerFromLevel } from './power'

/** Use a pair from one cycle and environment. All times are whole minutes. */
export function measuredYield(
  level: string,
  target: string,
  previous: string,
  minutes: string,
) {
  const current = powerFromLevel(parseLevel(level))
  const goal = target.trim() ? powerFromLevel(parseLevel(target)) : undefined
  const gap =
    goal === undefined ? undefined : goal > current ? goal - current : 0n
  if (!previous.trim() && !minutes.trim()) return { current, gap }
  if (!previous.trim() || !/^\d+$/.test(minutes) || BigInt(minutes) === 0n)
    throw new RangeError('请补全上次等级和正整数间隔分钟数。')
  const gain = current - powerFromLevel(parseLevel(previous))
  if (gain < 0n)
    throw new RangeError('等级下降，请选择同一轮、同一秘境内的两条记录。')
  const elapsed = BigInt(minutes)
  const etaMinutes =
    gap === 0n
      ? 0n
      : gap !== undefined && gain > 0n
        ? (gap * elapsed + gain - 1n) / gain
        : undefined
  return { current, gap, gain, etaMinutes }
}
