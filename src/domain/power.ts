/** 计算观测等级对应的理论神力原始值。 */
export function powerFromLevel(level: bigint): bigint {
  if (level <= 0n) {
    throw new RangeError('等级必须为正整数。')
  }

  return level ** 3n
}
