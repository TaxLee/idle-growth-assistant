import { growthProjection } from '../../domain/roundTrend'
import { HOUR, formatHistoryTime } from '../../domain/time'
import { grouped, integerCubeRoot, powerUnits } from '../../domain/power'
import type { Archive, Interval, Timeline } from '../../domain/model'
import { powerInSpan, type CurveRow, type Track } from '../../domain/curves'

export const metrics = { power: '理论神力', level: '等级变化', rate: '神力增速' } as const
export type Metric = keyof typeof metrics

const legacyNames = [
  'scope',
  'aligned',
  'hourly',
  'compareRounds',
  'compareHour',
  'compareBase',
]
export function legacyFields(fields: Archive['workspace']): Record<string, string> {
  const saved: Record<string, string> = {}
  for (const { id, value } of fields) {
    if (id.startsWith('overview.') && legacyNames.includes(id.slice(9)))
      saved[id.slice(9)] = value
  }
  return saved
}

// A newly paired level-one observation takes over the plotted point. Older
// selections may still refer to the explicit rebirth that opened the round.
export function matchesTrack(track: Track, id?: string) {
  return !!id && (id === track.id || id === track.resetId)
}

export function selection(available: Track[], saved: string | undefined) {
  if (saved) {
    try {
      const ids: unknown = JSON.parse(saved)
      if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) {
        const wanted = new Set<string>(ids)
        return available.filter((t) => wanted.has(t.id) || (t.resetId && wanted.has(t.resetId)))
      }
    } catch {
      /* Unknown draft shape: fall back to showing all eligible rounds. */
    }
  }
  return available
}

const palette = [
  '#2864cd',
  '#008372',
  '#a65912',
  '#7e4fb7',
  '#bd405a',
  '#277588',
  '#666f23',
  '#955181',
]
const strokes = ['solid', 'dashed', 'dotted'] as const
const symbols = ['circle', 'diamond', 'rect', 'triangle'] as const
function styleIndex(round: number) {
  return (round - 1) % (palette.length * strokes.length)
}
export function styleFor(round: number) {
  const index = styleIndex(round)
  const group = Math.floor(index / palette.length)
  return {
    color: palette[index % palette.length],
    line: strokes[index % strokes.length],
    symbol: symbols[(index + group) % symbols.length],
  }
}

const scales = powerUnits.map((unit, i) => ({ unit, divisor: 10n ** BigInt(i * 3 + 6) }))
const raw = { unit: '原始神力', divisor: 1n }
function unitFor(power: bigint) {
  return scales.findLast((u) => power >= u.divisor) ?? raw
}

type Rate = Pick<Interval, 'delta' | 'elapsed'>

export function rateCoordinate(span: Rate, divisor: bigint) {
  const numerator = span.delta * BigInt(HOUR)
  const denominator = BigInt(span.elapsed) * divisor
  return Number(numerator / denominator) + Number(numerator % denominator) / Number(denominator)
}

export function rateText(span: Rate) {
  const numerator = span.delta * BigInt(HOUR)
  const ms = BigInt(span.elapsed)
  const { unit, divisor } = unitFor(numerator / ms)
  const denominator = ms * divisor
  const length = String(numerator / denominator).length
  let places = Math.max(6 - length, 0)
  if (numerator > 0n && numerator < denominator)
    places += String(denominator / numerator).length
  const factor = 10n ** BigInt(places)
  const rate = (numerator * factor + denominator / 2n) / denominator
  const fraction = String(rate % factor)
    .padStart(places, '0')
    .replace(/0+$/, '')
  return grouped(rate / factor) + (fraction ? '.' + fraction : '') + ' ' + unit + '/小时'
}

export function ageText(ms: number) {
  return Number((ms / HOUR).toPrecision(6)) + ' h'
}
export function stamp(ms: number, zone: string) {
  return formatHistoryTime({
    timestamp: ms,
    timeZone: zone,
    precision: ms % 60000 === 0 ? 'minute' : 'second',
  }).replace('T', ' ')
}
export function ageStep(hours: number) {
  const ideal = (hours || 1) / 5
  const factor = 10 ** Math.floor(Math.log10(ideal))
  const steps = hours > 6 ? [1, 2, 3, 4, 6, 8, 10] : [1, 2, 2.5, 5, 10]
  return (steps.find((s) => s * factor >= ideal) ?? 10) * factor
}

type ForecastPoint = {
  x: number
  continuous: bigint
  power: bigint
  level: string
  source: string
}
export interface Overlay {
  now: number
  origin: NonNullable<Timeline['latest']>
  samples: (ForecastPoint & Rate)[]
  marks: ForecastPoint[]
  complete: boolean
  at: (x: number) => ForecastPoint | undefined
  initial: boolean
  stale: boolean
}

export function projected(
  line: Timeline,
  hours: number,
  gridStart = line.points[0]?.at,
  projection = growthProjection(line),
): Overlay | undefined {
  const latest = line.latest?.at
  if (!line.latest || latest === undefined) return
  const now = line.asOf
  const end = now + hours * HOUR
  if (!Number.isSafeInteger(end) || end <= now) return
  function at(x: number): ForecastPoint | undefined {
    if (latest === undefined || x <= latest || x > end) return
    const p = projection.at(x)
    if (!p.level || p.power === undefined || p.continuous === undefined) return
    return {
      x,
      level: p.level,
      power: p.power,
      continuous: p.continuous,
      source: x === now ? '当前预测' : x === end ? '时段末预测' : '模型预测',
    }
  }
  const marks = [at(now), at(end)].filter((p) => p !== undefined)
  const stop = marks.at(-1)?.x
  if (stop === undefined) return
  // Reserve an hour per future step for all presets (up to ten days).
  // A stale observation or a change of visible rounds must not change
  // the interval represented by the final speed.
  const futureStep = Math.max(1, Math.ceil(hours / 240)) * HOUR
  const budget = 320 - Math.ceil((stop - now) / futureStep)
  const pastStep = Math.max(1, Math.ceil((now - latest) / (budget * HOUR))) * HOUR
  const first = gridStart + (Math.floor((latest - gridStart) / HOUR) + 1) * HOUR
  const points = [...marks]
  function append(x: number) {
    const point = at(x)
    if (point) points.push(point)
  }
  for (let x = first; x < now; x += pastStep) append(x)
  for (let x = now + futureStep; x < stop; x += futureStep) append(x)
  // Use the model before integer-level rounding. Cubing a truncated
  // prediction creates artificial spikes in otherwise steady growth.
  let prior = latest,
    power = line.latest.power
  const samples = points
    .sort((a, b) => a.x - b.x)
    .map((point) => {
      const sample = { ...point, elapsed: point.x - prior, delta: point.continuous - power }
      prior = point.x
      power = point.continuous
      return sample
    })
  return {
    now,
    origin: line.latest,
    samples,
    marks,
    complete: stop === end,
    at,
    initial: projection.base.initial,
    stale: projection.base.stale,
  }
}

type Pair = [number, number]
interface Layer {
  style: ReturnType<typeof styleFor>
  data: Pair[]
  isolated: Pair[]
  interpolated?: Set<number>
}
export interface Frame {
  minX: number
  maxX: number
  step?: number
  aligned: boolean
  unit: string
  scale: number
  divisor: bigint
  synthetic: number
  safe: boolean
  dense: boolean
  layers: Layer[]
  forecast: Pair[]
  anchors: Pair[]
}

export function frameFor(
  rows: CurveRow[],
  metric: Metric,
  aligned: boolean,
  overlay?: Overlay,
  hourly = false,
): Frame {
  const projection = !aligned && overlay?.origin === rows.at(-1)?.point ? overlay : undefined
  const marks = projection?.marks ?? []
  const fitted = aligned && hourly
  let minX = aligned ? 0 : (rows[0]?.x ?? 0)
  let maxX = marks.at(-1)?.x ?? minX
  let maxY = 0n,
    synthetic = 0,
    fitDuration = 0,
    safe = true
  for (const sample of rows) {
    maxX = Math.max(maxX, sample.x)
    if (sample.point.synthetic) synthetic++
    if (metric === 'rate') {
      if (!sample.span) continue
      const perHour = (sample.span.delta * BigInt(HOUR)) / BigInt(sample.span.elapsed)
      if (perHour > maxY) maxY = perHour
    } else {
      if (!Number.isSafeInteger(Number(sample.point.level))) safe = false
      if (metric === 'power' && sample.point.power > maxY) maxY = sample.point.power
      if (fitted && metric === 'level' && sample.span && sample.span.issue !== 'slowdown')
        fitDuration += sample.span.elapsed
    }
  }
  if (maxX === minX) {
    if (!aligned) minX -= HOUR / 2
    maxX = minX + HOUR
  }
  for (const point of projection?.samples ?? []) {
    if (metric === 'level') {
      if (!Number.isSafeInteger(Number(point.level))) safe = false
    } else {
      const value =
        metric === 'rate' ? (point.delta * BigInt(HOUR)) / BigInt(point.elapsed) : point.power
      if (value > maxY) maxY = value
    }
  }
  const { divisor, unit } = unitFor(maxY)
  const scale = Number(divisor)
  const frame: Frame = {
    minX,
    maxX,
    aligned,
    step: aligned ? ageStep(maxX / HOUR) * HOUR : undefined,
    unit: metric === 'level' ? '级' : metric === 'rate' ? unit + '/小时' : unit,
    scale,
    divisor,
    synthetic,
    safe: safe && maxY / divisor <= BigInt(Number.MAX_SAFE_INTEGER),
    dense: rows.length > 800,
    layers: [],
    forecast: [],
    anchors: [],
  }
  if (!frame.safe) return frame

  // Reuse a layer when the palette repeats. NaN splits the path at every
  // source break. Hide dense markers only; keep all vertices and isolated dots.
  const layers = new Map<number, Layer>()
  const rates = new Map<number, Interval>()
  // Use one integer-hour grid across rounds. Cap work both per round and
  // across the whole plot. The table still queries each hour exactly.
  const stride = Math.ceil(Math.max(maxX / 512, fitDuration / 32_768) / HOUR) * HOUR
  let prior: CurveRow | undefined
  let layer: Layer | undefined
  for (let i = 0; i < rows.length; i++) {
    const sample = rows[i]
    const { span, point, x } = sample
    if (fitted && span?.issue === 'slowdown') continue
    if (metric === 'rate' && !span) continue
    if (!layer || prior?.track !== sample.track) {
      const key = styleIndex(point.round)
      layer = layers.get(key)
      if (!layer) {
        layer = { style: styleFor(point.round), data: [], isolated: [] }
        layers.set(key, layer)
      }
    }
    if (layer.data.length && (!span || prior?.point !== span.from)) layer.data.push([x, NaN])
    if (metric === 'rate' && span) {
      const y = rateCoordinate(span, divisor)
      const previous = rates.get(y)
      if (
        !Number.isFinite(y) ||
        y > Number.MAX_SAFE_INTEGER ||
        (previous &&
          previous.delta * BigInt(span.elapsed) !== span.delta * BigInt(previous.elapsed))
      ) {
        frame.safe = false
        return frame
      }
      rates.set(y, span)
      layer.data.push([x - span.elapsed, y], [x, y])
    } else {
      if (fitted && metric === 'level' && span) {
        const start = x - span.elapsed
        for (let tick = (Math.floor(start / stride) + 1) * stride; tick < x; tick += stride) {
          const level = integerCubeRoot(powerInSpan(span, tick - start))
          if (!frame.dense) (layer.interpolated ??= new Set()).add(layer.data.length)
          layer.data.push([tick, Number(level)])
        }
      }
      const y = metric === 'level' ? Number(point.level) : Number(point.power) / scale
      layer.data.push([x, y])
      if (frame.dense && !span && rows[i + 1]?.span?.from !== point) layer.isolated.push([x, y])
    }
    prior = sample
  }
  frame.layers = Array.from(layers.values())
  if (projection) {
    const last = projection.origin
    if (metric !== 'rate')
      frame.forecast.push([
        last.at,
        metric === 'level' ? Number(last.level) : Number(last.power) / scale,
      ])
    for (const p of projection.samples) {
      const y =
        metric === 'rate'
          ? rateCoordinate(p, divisor)
          : metric === 'level'
            ? Number(p.level)
            : Number(p.power) / scale
      if (!Number.isFinite(y) || y > Number.MAX_SAFE_INTEGER) {
        frame.safe = false
        return frame
      }
      if (metric === 'rate') frame.forecast.push([p.x - p.elapsed, y])
      frame.forecast.push([p.x, y])
      if (marks.some((m) => m.x === p.x)) frame.anchors.push([p.x, y])
    }
  }
  return frame
}

// These are the fixed grid insets, shared by pointer, touch and keyboard.
export const grid = { left: 48, right: 18, top: 14, bottom: 35 }
export function xAt(frame: Frame, width: number, pixel: number) {
  const fraction = (pixel - grid.left) / Math.max(1, width - grid.left - grid.right)
  return Math.round(frame.minX + Math.max(0, Math.min(1, fraction)) * (frame.maxX - frame.minX))
}
