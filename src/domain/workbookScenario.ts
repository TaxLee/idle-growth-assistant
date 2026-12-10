import { integerCubeRoot, powerFromLevel } from './power'

// B3 的经验单位使用表格下拉列表，倍率与同名的原始神力单位不同。
export const experienceExponents = {
  原始经验: 0,
  K: 3,
  M: 6,
  B: 9,
  T: 12,
  AA: 15,
  BB: 18,
  CC: 21,
  DD: 24,
  EE: 27,
} as const

export const attributeNames = [
  '经验',
  '攻击力',
  '物理／法术加成',
  '暴击伤害',
  '其他额外项',
] as const

export interface WorkbookScenario {
  level: string
  experiencePerMinute: string
  experienceUnit: keyof typeof experienceExponents
  rebirthAt: string
  observedAt: string
  experienceOverride?: string
  levelOverride?: string
  current: readonly string[]
  // D18:D21，D17 由暴击伤害目标推导。
  targets: readonly string[]
}

export const workbookExample: WorkbookScenario = {
  level: '12601184',
  experiencePerMinute: '57.43',
  experienceUnit: 'CC',
  rebirthAt: '2026-12-02T09:27',
  observedAt: '2026-12-08T00:50:12',
  current: ['16900', '16200', '16200', '16200', '12000'],
  targets: ['17800', '17800', '17800', '14000'],
}

const dayMs = 86_400_000

function wholeNumber(value: string, label: string) {
  if (!/^\d+$/.test(value)) throw new RangeError(`${label}须为非负整数。`)
  return BigInt(value)
}

function timestamp(value: string, label: string) {
  // 本情景的两个输入共用固定 UTC+08:00，与设备时区无关。
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(value))
    throw new RangeError(`请填写有效的${label}。`)
  const canonical = value.length === 16 ? value + ':00' : value
  const utc = Date.parse(canonical + 'Z')
  if (
    !Number.isFinite(utc) ||
    new Date(utc).toISOString().slice(0, 19) !== canonical
  )
    throw new RangeError(`请填写有效的${label}。`)
  return utc - 8 * 3_600_000
}

// 1.2e10 × S(x/2)，S(n) = n(n+1)(2n+1)/6。
// x 以百分之一属性点输入，保留建议倍数和手填经验目标的小数。
function cumulativeCost(hundredths: bigint) {
  return 500n * hundredths * (hundredths + 100n) * (hundredths + 200n)
}

// Raw game power for an interval of the workbook's discrete attribute scale.
export function workbookAttributeCost(
  fromHundredths: bigint,
  toHundredths: bigint,
) {
  if (fromHundredths < 0n || toHundredths < fromHundredths)
    throw new RangeError('属性区间无效。')
  return cumulativeCost(toHundredths) - cumulativeCost(fromHundredths)
}

function minimumLevel(raw: bigint) {
  if (raw === 0n) return 1n
  return integerCubeRoot(raw - 1n) + 1n
}

export function experienceTarget(crit: string) {
  if (!/^\d+$/.test(crit)) return ''
  const tenths = BigInt(crit) * 13n
  return tenths % 10n ? `${tenths / 10n}.${tenths % 10n}` : String(tenths / 10n)
}

// 玩家配点建议以同值的三维为基数，独立于工作簿的 D17 联动。
export function recommendedExperienceRange(targets: readonly string[]) {
  const [attack, bonus, crit] = targets
  if (![attack, bonus, crit].every((x) => /^\d+$/.test(x))) return null
  const base = BigInt(attack)
  if (base !== BigInt(bonus) || base !== BigInt(crit)) return null
  function scaled(percent: bigint) {
    const raw = base * percent
    const fraction = String(raw % 100n)
      .padStart(2, '0')
      .replace(/0+$/, '')
    return (
      (raw / 100n).toLocaleString('zh-CN') + (fraction ? '.' + fraction : '')
    )
  }
  return [scaled(125n), scaled(150n)]
}

/** Quote one row even when the player has yet to fill the other four. */
export function workbookAttributeQuote(
  current: string,
  target: string,
  index: number,
) {
  const name = attributeNames[index]
  const from = wholeNumber(current, name + '原值') * 100n
  let to: bigint
  if (index === 0) {
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(target)
    if (!match) throw new RangeError('经验目标须为非负数，最多两位小数。')
    to = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'))
  } else {
    to = wholeNumber(target, name + '目标') * 100n
  }
  if (to < from) throw new RangeError(name + '目标低于原值。')
  // Percentage to two places, rounded half up, without converting large points to Number.
  const gain = to - from
  const bp = from === 0n ? undefined : (gain * 10000n + from / 2n) / from
  const fraction =
    bp === undefined
      ? ''
      : String(bp % 100n)
          .padStart(2, '0')
          .replace(/0+$/, '')
  const percent =
    bp === undefined
      ? undefined
      : String(bp / 100n) + (fraction ? '.' + fraction : '')
  return { cost: workbookAttributeCost(from, to), percent }
}

export function workbookBudget(input: WorkbookScenario) {
  if (input.current.length !== 5 || input.targets.length !== 4)
    throw new RangeError('请补全五项属性。')
  const targets = input.targets.map((value, i) =>
    wholeNumber(value, attributeNames[i + 1] + '目标'),
  )
  const displayed = [
    input.experienceOverride ?? experienceTarget(input.targets[2]),
    ...input.targets,
  ]
  const costs = input.current.map(
    (value, i) => workbookAttributeQuote(value, displayed[i], i).cost,
  )
  const totalRaw = costs.reduce((sum, cost) => sum + cost, 0n)
  // D4 默认引用 C24，手填等级时 C24 仍由属性预算决定。
  const goalPowerRaw =
    input.levelOverride === undefined
      ? totalRaw
      : powerFromLevel(wholeNumber(input.levelOverride, '目标等级'))
  return {
    costs,
    totalRaw,
    goalPowerRaw,
    targets,
    minimumLevel: minimumLevel(totalRaw),
  }
}

export function workbookExperienceRate(
  amount: string,
  unit: WorkbookScenario['experienceUnit'],
) {
  const exponent = experienceExponents[unit]
  const rate = Number(amount) * 10 ** exponent
  if (
    !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(amount) ||
    !Number.isFinite(rate) ||
    rate < 0
  )
    throw new RangeError('每分钟经验收益须为有效非负数，并选择经验单位。')

  return rate
}

export function validateWorkbookMeasurement(input: WorkbookScenario) {
  if (input.current.length !== 5) throw new RangeError('请补全五项属性原值。')
  input.current.forEach((v, i) => wholeNumber(v, attributeNames[i] + '原值'))
  const level = wholeNumber(input.level, '观测等级')
  const powerRaw = powerFromLevel(level)
  const rate = workbookExperienceRate(
    input.experiencePerMinute,
    input.experienceUnit,
  )
  const asOf = timestamp(input.observedAt, '观测时间')
  const elapsed = (asOf - timestamp(input.rebirthAt, '转生时间')) / dayMs
  if (elapsed < 0) throw new RangeError('观测时间须在转生时间或之后。')
  return { level, powerRaw, rate, asOf, elapsed }
}

export function calculateWorkbookScenario(input: WorkbookScenario) {
  const { level, powerRaw, rate, asOf, elapsed } =
    validateWorkbookMeasurement(input)
  const {
    costs,
    totalRaw,
    goalPowerRaw,
    targets,
    minimumLevel: budgetLevel,
  } = workbookBudget(input)
  const reached = goalPowerRaw <= powerRaw
  if (!reached && rate === 0)
    throw new RangeError('当前经验收益为零，按此速度无法达到目标。')
  const deltaRaw = reached ? 0n : goalPowerRaw - powerRaw
  // 等价于 C8 的 (目标等级^3.8 − 观测等级^3.8)，
  // 先在整数域求差，避免相近等级相减丢失差值。
  const growth = reached
    ? 0
    : Number(level) ** 3.8 *
      Math.expm1((3.8 / 3) * Math.log1p(Number(deltaRaw) / Number(powerRaw)))
  const remainingDays = reached ? 0 : (growth / rate) * (4 / 3.8 / 3 / 1440)
  const totalDays = elapsed + remainingDays
  const currentAA = Number(powerRaw) / 1e18
  const targetAA = Number(goalPowerRaw) / 1e18
  const targetContinuous = Math.cbrt(Number(totalRaw))
  const physicalCurrent = (Number(input.current[2]) / 2) * 2.5
  const physicalTarget = (Number(targets[1]) / 2) * targetContinuous
  const currentPerDay = elapsed > 0 ? currentAA / elapsed : null
  const futurePerDay =
    remainingDays > 0 ? Number(deltaRaw) / 1e18 / remainingDays : null
  const averagePerDay = totalDays > 0 && !reached ? targetAA / totalDays : null
  const estimates = [
    remainingDays,
    totalDays,
    physicalCurrent,
    physicalTarget,
    currentAA,
    targetContinuous,
    currentPerDay,
    futurePerDay,
    averagePerDay,
  ]
  if (
    (!reached && remainingDays <= 0) ||
    estimates.some((n) => n !== null && !Number.isFinite(n))
  )
    throw new RangeError('输入超出表格时间估算的数值范围。')

  const finish = asOf + remainingDays * dayMs
  return {
    costs,
    totalRaw,
    powerRaw,
    goalPowerRaw,
    physicalCurrent,
    physicalTarget,
    targetContinuous,
    minimumLevel: budgetLevel,
    reached,
    remainingDays,
    totalDays,
    currentPerDay,
    futurePerDay,
    averagePerDay,
    finishAt: Number.isFinite(new Date(finish).valueOf()) ? finish : null,
  }
}
