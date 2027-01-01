import reference from '../model-data/abc-baselines.json'
import type { Point } from './model'
import { DAY, HOUR } from './time'

const AA = 10n ** 18n

export interface Block {
  name: string
  realm: string | null
  pieces: readonly { minLevel: number; maxLevel: number; hoursPerAa: number }[]
}

// Exchange and frozen receipts use decimal strings for exact raw amounts.
// num/den is raw power per millisecond. rate (AA/day) is only its display value.
export interface Piece {
  num: string
  den: string
  rate: number
  end?: string
}
export interface Curve {
  start: string
  rate: number
  ids: string[]
  pieces: Piece[]
  abc?: {
    name: string
    version: string
    scale: number
    updates: number
    error: number // Absolute log duration ratio for selection.
    bias?: number // Previous prediction minus elapsed time in hours.
    limit: string // End of continuous support in raw power.
  }
}

function decimal(value: number | string): [bigint, bigint] {
  // Only numeric model coefficients may contain an exponent. Parse hand-entered
  // digits directly, even when the display rate rounds to a nearby value.
  const rate = typeof value === 'string' ? Number(value) : value
  if (
    !Number.isFinite(rate) ||
    rate <= 0 ||
    (typeof value === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value))
  )
    throw new RangeError('请填写有限的正增长速度。')
  const [significand, exponent = '0'] = value.toString().split('e')
  const [integer, fraction = ''] = significand.split('.')
  const shift = Number(exponent) - fraction.length
  const numerator = BigInt(integer + fraction)
  return shift < 0 ? [numerator, 10n ** BigInt(-shift)] : [numerator * 10n ** BigInt(shift), 1n]
}

function fraction(num: bigint, den: bigint, rate: number): Piece {
  if (num <= 0n || den <= 0n || !Number.isFinite(rate) || rate <= 0) {
    throw new RangeError('神力增速超出可计算范围。')
  }
  return { num: String(num), den: String(den), rate }
}

/** Freeze a decimal AA/day fit, including a restored ABC band, over its exact floor. */
export function fittedPiece(input: number | string, floor?: Piece): Piece {
  const [n, d] = decimal(input)
  const rate = Number(input)
  const speed = fraction(n * AA, d * BigInt(DAY), rate)
  if (!floor) return speed
  const exact =
    BigInt(speed.num) * BigInt(floor.den) > BigInt(floor.num) * BigInt(speed.den)
      ? speed
      : floor
  // The displayed maximum and the exact fraction may round in opposite directions.
  const display = Math.max(rate, floor.rate)
  return exact.rate === display ? exact : { ...exact, rate: display }
}

function curve(start: bigint, pieces: Piece[], ids: string[]): Curve {
  return { start: String(start), pieces, rate: pieces[0].rate, ids }
}

export function measuredCurve(
  startRaw: bigint,
  delta: bigint,
  ms: number,
  ids: string[] = [],
): Curve {
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new RangeError('测速需要正的毫秒间隔。')
  const rate = (Number(delta) / 1e18) * (DAY / ms)
  return curve(startRaw, [fraction(delta, BigInt(ms), rate)], ids)
}

export function flatCurve(
  startRaw: bigint,
  rateAaPerDay: number | string,
  floor?: Curve,
): Curve {
  const minimum = floor?.pieces[0]
  const speed =
    minimum && minimum.rate === rateAaPerDay ? minimum : fittedPiece(rateAaPerDay, minimum)
  return curve(startRaw, [{ ...speed }], speed === minimum && floor ? [...floor.ids] : [])
}

// Timeline points are already in source order. Walk backwards to discard superseded
// readings at a shared instant and never use points preceding a change of segment.
function* anchors(points: readonly Point[]) {
  let next: Point | undefined
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]
    if (p.uncertain) break
    if (next) {
      if (
        p.round !== next.round ||
        (p.evidenceSegment ?? p.segment) !== (next.evidenceSegment ?? next.segment) ||
        p.at > next.at
      )
        break
      if (p.at === next.at) continue
      if (p.power > next.power) break
    }
    yield p
    next = p
  }
}

export function growthFloor(points: readonly Point[], minPairMs = 0): Curve | undefined {
  let next: Point | undefined
  for (const p of anchors(points)) {
    if (next && p.power < next.power && next.at - p.at > minPairMs) {
      const delta = next.power - p.power
      const ms = next.at - p.at
      if (!Number.isFinite(Number(delta)) || !Number.isSafeInteger(ms)) return
      // An excluded final pair changes the speed evidence, never the origin.
      return measuredCurve(points.at(-1)!.power, delta, ms, [p.id, next.id])
    }
    next = p
  }
}

/** Advance continuously across every boundary, flooring raw power only at the end. */
export function powerAfter(curve: Curve, elapsedMs: number): bigint {
  if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0)
    throw new RangeError('请填写有效的非负毫秒数。')
  let power = BigInt(curve.start)
  let remaining = BigInt(elapsedMs),
    divisor = 1n
  for (const part of curve.pieces) {
    const num = BigInt(part.num),
      den = BigInt(part.den)
    const gain = remaining * num
    const unit = divisor * den
    if (!part.end) return power + gain / unit
    const end = BigInt(part.end)
    const required = (end - power) * unit
    if (gain <= required) return power + gain / unit
    remaining = gain - required
    divisor *= num
    power = end
  }
  // The last supported endpoint can fall between ticks. Permit just its first tick.
  if (remaining < divisor) return power
  throw new RangeError('目标时间超过曲线覆盖范围，请补充实测。')
}

/** Inverse of powerAfter. Carry fractional milliseconds until the entire path is known. */
export function elapsed(curve: Curve, targetRaw: bigint): number {
  let power = BigInt(curve.start)
  if (targetRaw <= power) return 0
  let duration = 0n,
    divisor = 1n
  for (const part of curve.pieces) {
    const num = BigInt(part.num),
      den = BigInt(part.den)
    const end = part.end ? BigInt(part.end) : targetRaw
    const stop = end < targetRaw ? end : targetRaw
    duration = duration * num + (stop - power) * den * divisor
    divisor *= num
    if (stop === targetRaw) {
      const ms = Number((duration + divisor - 1n) / divisor)
      if (!Number.isSafeInteger(ms)) throw new RangeError('预计用时超过可计算范围。')
      return ms
    }
    power = stop
  }
  throw new RangeError('目标超过曲线覆盖范围，请补充实测。')
}

type Band = { lo: bigint; hi: bigint; slope: number }
type Support = { name: string; realm: string | null; bands: Band[] }
type Fit = {
  block: Support
  local: number[]
  scale: number
  first: number
  updates: number
  error: number
  bias: number
}

function support(block: Block): Support | undefined {
  const bands: Band[] = []
  for (const p of block.pieces) {
    if (
      !Number.isSafeInteger(p.minLevel) ||
      !Number.isSafeInteger(p.maxLevel) ||
      p.minLevel < 1 ||
      p.maxLevel <= p.minLevel ||
      !Number.isFinite(p.hoursPerAa) ||
      p.hoursPerAa <= 0
    )
      return
    const lo = BigInt(p.minLevel) ** 3n
    if (bands.length && lo !== bands.at(-1)?.hi) return
    bands.push({ lo, hi: BigInt(p.maxLevel) ** 3n, slope: p.hoursPerAa })
  }
  if (!bands.length) return
  return { name: block.name, realm: block.realm, bands }
}

function prepare(blocks: readonly Block[]): Support[] {
  return blocks.map(support).filter((b) => b !== undefined)
}
const defaults = prepare(reference.blocks)

function covered(block: Support, a: Point, b: Point) {
  // At the final endpoint no band remains for projection. Re-select using
  // this pair immediately so an overlapping block can carry the next fit.
  return block.bands[0].lo <= a.power && block.bands.at(-1)!.hi > b.power
}

function included(band: Band, a: Point, b: Point): bigint {
  const from = band.lo > a.power ? band.lo : a.power
  const to = band.hi < b.power ? band.hi : b.power
  return to > from ? to - from : 0n
}

function select(
  blocks: Support[],
  realm: string | undefined,
  a: Point,
  b: Point,
  first: number,
): Fit | undefined {
  const ms = b.at - a.at
  let best: Fit | undefined
  for (const block of blocks) {
    if ((realm && block.realm && block.realm !== realm) || !covered(block, a, b)) continue
    let hours = 0
    for (const band of block.bands) {
      const delta = included(band, a, b)
      hours += (Number(delta) / 1e18) * band.slope
    }
    const scale = ms / HOUR / hours
    const error = Math.abs(Math.log(scale))
    if (!Number.isFinite(error) || (best && best.error < error)) continue
    if (best && best.error === error) {
      const matched = realm && block.realm === realm
      const previous = realm && best.block.realm === realm
      if (matched === previous ? best.block.name <= block.name : previous) continue
    }
    best = {
      block,
      scale,
      first,
      error,
      bias: hours - ms / HOUR,
      updates: 1,
      local: block.bands.map(() => 1),
    }
  }
  return best
}

function slope(fit: Fit, index: number) {
  return fit.block.bands[index].slope * fit.scale * fit.local[index]
}

function adjust(fit: Fit, a: Point, b: Point, maxHoursPerAa: number) {
  const observed = (b.at - a.at) / HOUR
  const hours = fit.block.bands.map((band, i) => {
    const delta = Number(included(band, a, b)) / 1e18
    if (!delta) return 0
    // The frozen model rescales baseline hours by the effective time slope.
    // Cancelling the two slopes here changes the last decimal of some receipts.
    const baseline = delta * band.slope
    return (baseline * Math.min(slope(fit, i), maxHoursPerAa)) / band.slope
  })
  const predicted = hours.reduce((a, b) => a + b, 0)
  const correction = Math.log(observed / predicted) / 4
  fit.scale *= Math.exp(correction)
  fit.local = fit.local.map((value, i) => value * Math.exp((correction * hours[i]) / predicted))
  fit.bias = predicted - observed
  fit.updates++
}

function calibrate(
  points: Point[],
  blocks: Support[],
  useFloor: boolean,
  minPairMs: number,
): Fit | undefined {
  const realm = points.at(-1)?.realm
  let fit: Fit | undefined
  let maxHoursPerAa = Infinity
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    if (b.power === a.power) continue
    if (b.at - a.at > DAY || b.at - a.at <= minPairMs) fit = undefined
    else if (fit && covered(fit.block, a, b)) adjust(fit, a, b, maxHoursPerAa)
    else fit = select(blocks, realm, a, b, i - 1)
    // Correct against the prediction that was available before seeing b.
    // The new measurement affects only the following interval.
    if (fit && useFloor)
      maxHoursPerAa = (b.at - a.at) / HOUR / (Number(b.power - a.power) / 1e18)
  }
  return fit
}

export interface AbcOptions {
  minPairMs?: number
  floor?: boolean
  blocks?: readonly Block[]
  version?: string
}

/** Pass an already visible prefix. Historical replays supply only eligible training blocks. */
export function abc(
  points: readonly Point[],
  fallbackAaPerDay?: number,
  options: AbcOptions = {},
): Curve | undefined {
  const anchor = points.at(-1)
  if (!anchor || anchor.uncertain || points.length < 2) return
  const blocks = options.blocks ? prepare(options.blocks) : defaults
  // A fit needs both a measured rise before the anchor and support after it.
  // Avoid scanning long rounds that cannot currently use any block.
  if (
    !blocks.some(({ bands }) => bands[0].lo < anchor.power && anchor.power < bands.at(-1)!.hi)
  )
    return
  const rows = Array.from(anchors(points)).reverse()
  const fit = calibrate(rows, blocks, options.floor !== false, options.minPairMs ?? 0)
  if (!fit) return
  const floor =
    options.floor === false ? undefined : growthFloor(rows, options.minPairMs)?.pieces[0]
  const pieces: Piece[] = []
  for (const [i, band] of fit.block.bands.entries()) {
    if (band.hi <= anchor.power) continue
    const rate = 24 / slope(fit, i)
    if (!Number.isFinite(rate) || rate <= 0) return
    // Freeze the fitted AA/day value as a decimal before comparing it with
    // the measured fraction. Projection itself never uses floating-point sums.
    pieces.push({ ...fittedPiece(rate, floor), end: String(band.hi) })
  }
  if (!pieces.length) return
  const limit = pieces.at(-1)!.end!
  if (fallbackAaPerDay && fallbackAaPerDay > 0 && Number.isFinite(fallbackAaPerDay)) {
    pieces.push(fittedPiece(fallbackAaPerDay, floor))
  } else if (floor) pieces.push(floor)
  const output = curve(
    anchor.power,
    pieces,
    rows.slice(fit.first).map((p) => p.id),
  )
  output.abc = {
    name: fit.block.name,
    version: options.version ?? (options.blocks ? 'custom' : reference.version),
    scale: fit.scale,
    updates: fit.updates,
    error: fit.error,
    limit,
    bias: fit.bias,
  }
  return output
}
