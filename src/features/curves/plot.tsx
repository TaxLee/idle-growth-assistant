import {
  Component,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import {
  rateLookup,
  readingBetween,
  sameTime,
  seek,
  type CurveRow,
  type Track,
} from '../../domain/curves'
import { formatPower, grouped } from '../../domain/power'
import { HOUR } from '../../domain/time'
import { Details } from './lists'
import { onDemand } from '../../ui/onDemand'
import {
  ageText,
  frameFor,
  metrics,
  rateCoordinate,
  rateText,
  stamp,
  xAt,
  type Frame,
  type Metric,
  type Overlay,
} from './graph'

const Canvas = onDemand(
  () => import('./canvas'),
  <p role="status" className="muted">
    正在加载曲线…
  </p>,
)
class ChartGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <p role="status" className="error">
        曲线暂时无法显示。下方仍可核对精确明细，联网刷新后可重试。
      </p>
    ) : (
      this.props.children
    )
  }
}

type SurfaceProps = {
  metric: Metric
  rows: CurveRow[]
  frame: Frame
  zone: string
  hourly: boolean
  overlay?: Overlay
  hour: number
  setHour: (value: number) => void
}

function label(source: string, level: string | bigint, power: bigint) {
  return source + ' · ' + grouped(level) + ' 级 · ' + formatPower(power) + ' 神力'
}

function tooltip(
  rows: CurveRow[],
  x: number,
  metric: Metric,
  frame: Frame,
  zone: string,
  overlay?: Overlay,
  rates?: ReturnType<typeof rateLookup>,
) {
  const { matches, total } = rates ? rates(x) : sameTime(rows, x, 4)
  const lines: string[] = []
  let y: number | undefined
  for (const row of matches) {
    const { point, span } = row
    const when = frame.aligned && !rates ? stamp(point.at, zone) + ' · ' : ''
    const value =
      metric === 'rate' && span
        ? rateText(span) + ' · ' + stamp(span.from.at, zone) + ' 至 ' + stamp(span.to.at, zone)
        : label(point.synthetic ? '转生起点' : '实测', point.level, point.power)
    lines.push(when + '第 ' + point.round + ' 轮 · ' + value)
    y =
      metric === 'rate' && span
        ? rateCoordinate(span, frame.divisor)
        : metric === 'level'
          ? Number(point.level)
          : Number(point.power) / frame.scale
  }
  if (total > matches.length)
    lines.push('同刻还有 ' + (total - matches.length) + ' 条，请展开明细。')
  if (!matches.length && rates) {
    const estimate =
      overlay && x > overlay.origin.at ? overlay.samples.find((p) => p.x >= x) : undefined
    if (estimate) {
      const start = stamp(estimate.x - estimate.elapsed, zone)
      lines.push(
        (x === estimate.x ? estimate.source : '预测区间均速') +
          ' · ' +
          rateText(estimate) +
          ' · ' +
          start +
          ' 至 ' +
          stamp(estimate.x, zone),
      )
      y = rateCoordinate(estimate, frame.divisor)
    } else lines.push('此刻没有可用区间')
  } else if (!matches.length && !frame.aligned) {
    const reading = readingBetween(rows, x) ?? overlay?.at(x)
    if (reading?.level !== undefined && reading.power !== undefined) {
      lines.push(label(reading.source, reading.level, reading.power))
      y = metric === 'level' ? Number(reading.level) : Number(reading.power) / frame.scale
    } else lines.push(reading?.source ?? '此刻没有可用读数')
  }
  return { lines, y }
}

function Surface({ metric, rows, frame, zone, hourly, overlay, hour, setHour }: SurfaceProps) {
  const [chosen, pick] = useState<number | 'end'>()
  const keyboardActive = useRef(false)
  const { aligned } = frame
  const name = metrics[metric]
  const shared = aligned && hourly
  const ordered = useMemo(
    () => (aligned && !shared ? rows.toSorted((a, b) => a.x - b.x) : rows),
    [rows, aligned, shared],
  )
  const rates = useMemo(
    () => (metric === 'rate' && !shared ? rateLookup(rows, aligned) : undefined),
    [metric, rows, aligned, shared],
  )
  const anchors = useMemo(
    () =>
      !overlay
        ? []
        : rates || hourly
          ? [overlay.origin.at, ...overlay.samples.map((p) => p.x)]
          : overlay.marks.map((m) => m.x),
    [overlay, rates, hourly],
  )
  const initial = shared ? hour * HOUR : ordered[0].x
  const snap = (x: number, dir: -1 | 0 | 1 = 0) =>
    seek(ordered, x, dir, hourly && (!overlay || x <= overlay.now), anchors)
  // A selected forecast endpoint follows the horizon. Other readings keep their time.
  function select(x: number) {
    pick(overlay && x === frame.maxX ? 'end' : x)
  }
  const position = shared
    ? hour * HOUR
    : chosen === 'end'
      ? snap(frame.maxX)
      : chosen === undefined
        ? undefined
        : rates
          ? Math.min(frame.maxX, Math.max(frame.minX, chosen))
          : snap(chosen)
  const text =
    position === undefined || shared
      ? undefined
      : tooltip(ordered, position, metric, frame, zone, overlay, rates)
  const y = text?.y
  const marker = useMemo(
    () => (position === undefined ? undefined : { x: position, y }),
    [position, y],
  )

  function key(event: KeyboardEvent<HTMLDivElement>) {
    const current = position ?? initial
    let target: number
    switch (event.key) {
      case 'ArrowLeft':
        target = shared ? current - HOUR : snap(current - 1, -1)
        break
      case 'ArrowRight':
        target = shared ? current + HOUR : snap(current + 1, 1)
        break
      case 'Home':
        target = shared ? 0 : ordered[0].x
        break
      case 'End':
        target = shared ? frame.maxX : snap(frame.maxX)
        break
      case 'Escape':
        keyboardActive.current = true
        pick(undefined)
        return
      default:
        return
    }
    event.preventDefault()
    keyboardActive.current = true
    if (shared) setHour(Math.floor(target / HOUR))
    else select(target)
  }

  function point(event: PointerEvent<HTMLDivElement>) {
    // Scrolling a focused chart under a stationary cursor can synthesize a mouse move in WebKit.
    if (event.type === 'pointermove' && !event.buttons) {
      if (
        shared ||
        event.pointerType === 'touch' ||
        window.matchMedia?.('(any-hover: none)').matches
      )
        return
      if (keyboardActive.current && event.movementX === 0 && event.movementY === 0) return
    }
    keyboardActive.current = false
    const box = event.currentTarget.getBoundingClientRect()
    const x = xAt(frame, box.width, event.clientX - box.left)
    if (shared) {
      const next = Math.round(x / HOUR)
      if (next !== hour) setHour(next)
    } else select(rates ? x : snap(x))
  }
  const hint = aligned ? '转生后经过的小时' : '记录时间'
  return (
    <div className="curves-chart">
      <div
        className="curves-interactive"
        role="group"
        tabIndex={0}
        aria-label={name + '绘图区，左右键逐点查看，Home 和 End 跳至两端，Esc 收起读数'}
        onFocus={() => {
          if (!shared) pick((x) => x ?? initial)
        }}
        onKeyDown={key}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.focus({ preventScroll: true })
          e.currentTarget.setPointerCapture?.(e.pointerId)
          point(e)
        }}
        onPointerMove={point}
      >
        <div className="curves-image">
          <ChartGuard>
            <div
              className="curves-graphic"
              role="img"
              aria-label={name + '，横轴' + hint + '，纵轴' + frame.unit}
            >
              <Canvas frame={frame} zone={zone} mark={marker} />
            </div>
          </ChartGuard>
        </div>
      </div>
      {shared ? (
        <p className="curves-tip">转生后 {hour} h · 点按或用方向键调整三图</p>
      ) : position !== undefined && text ? (
        <output className="curves-tip">
          <b>{aligned ? '转生后 ' + ageText(position) : stamp(position, zone)}</b>
          {text.lines.map((value, i) => (
            <span key={i}>{value}</span>
          ))}
        </output>
      ) : null}
    </div>
  )
}

interface Props extends Omit<SurfaceProps, 'frame'> {
  all: boolean
  aligned: boolean
  tracks: Track[]
  slowdowns: number
}

export function Plot({
  metric,
  rows,
  zone,
  all,
  aligned,
  tracks,
  slowdowns,
  hourly,
  overlay,
  hour,
  setHour,
}: Props) {
  const name = metrics[metric]
  const speed = metric === 'rate'
  const visibleOverlay = aligned ? undefined : overlay
  const fitted = aligned && hourly
  const samples = useMemo(() => (speed ? rows.filter((r) => r.span) : rows), [rows, speed])
  const count = samples.length - (fitted ? slowdowns : 0)
  const frame = useMemo(
    () => frameFor(rows, metric, aligned, visibleOverlay, fitted),
    [rows, metric, aligned, visibleOverlay, fitted],
  )
  return (
    <section className="curves-plot" data-metric={metric} aria-label={name + '曲线'}>
      <header className="between curves-meta">
        <h3>
          {name} <span className="muted">· {frame.unit}</span>
        </h3>
        <span className="small muted">
          {fitted && '逐小时拟合 · '}
          {speed ? count + ' 个区间' : count - frame.synthetic + ' 条等级记录'}
          {!speed && frame.synthetic > 0 && ' · ' + frame.synthetic + ' 个转生起点'}
        </span>
      </header>
      {!samples.length && !frame.forecast.length ? (
        <p className="curves-empty muted">
          {!tracks.length
            ? '没有可对齐的起点，请取消轮龄对齐。'
            : !rows.length
              ? '请选择要显示的轮次。'
              : tracks[0].mixed
                ? '请先核对玩家 ID。'
                : '同轮同环境下再记录一个不同时刻，就能计算区间均速。'}
        </p>
      ) : !frame.safe ? (
        <p className="error">数据超出绘图精度，请在下方查看精确明细。</p>
      ) : (
        <Surface
          key={aligned ? 'age' : all ? 'calendar' : 'current'}
          metric={metric}
          rows={samples.length ? samples : rows.slice(-1)}
          frame={frame}
          zone={zone}
          hourly={hourly && (aligned || !speed)}
          hour={hour}
          setHour={setHour}
          overlay={visibleOverlay}
        />
      )}
      <Details
        metric={metric}
        rows={samples}
        aligned={aligned}
        zone={zone}
        unsafe={!frame.safe}
      />
    </section>
  )
}
