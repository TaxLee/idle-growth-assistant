// Frozen author rounds. The following 1-level point closes the training prefix.
const starts = {
  A: '2026-07-16T14:10:00+08:00',
  B: '2026-09-14T11:54:00+08:00',
  C: '2026-11-23T00:53:00+08:00',
}
export const cutoff = Date.parse('2026-12-02T09:27:00+08:00')
const hour = 3_600_000

function slope(from, to) {
  return {
    minLevel: from.level,
    maxLevel: to.level,
    hoursPerAa: (to.t - from.t) / (to.x - from.x),
  }
}

function fitted(rows, origin) {
  const obs = rows.map((p) => ({
    level: Number(p.level),
    x: Number(p.power) / 1e18,
    t: (p.at - origin) / hour,
  }))
  const first = obs[0],
    last = obs.at(-1)
  const straight = slope(first, last)
  if (obs.length < 7) return [straight]

  // Fit a correction to the endpoint line. The correction is zero at
  // both ends and at full strength at the fixed middle observation.
  const knot = obs[Math.floor((obs.length - 1) / 2)]
  const predict = (x) => first.t + (x - first.x) * straight.hoursPerAa
  const inputs = obs.slice(1, -1).map(({ x, t }) => {
    const edge = x <= knot.x ? first : last
    const w = (x - edge.x) / (knot.x - edge.x)
    return { w, y: t - predict(x) }
  })
  const norm = inputs.reduce((acc, { w }) => acc + w * w, 0)
  const sum = inputs.reduce((acc, { w, y }) => acc + w * y, 0)
  const middle = { ...knot, t: predict(knot.x) + sum / norm }
  if (!(first.t < middle.t && middle.t < last.t)) return [straight]
  let single = 0,
    split = 0
  for (const { w, y } of inputs) {
    // Omit this interior row; the knot abscissa and endpoints stay fixed.
    const predicted = w * ((sum - w * y) / (norm - w * w))
    single += y ** 2
    split += (predicted - y) ** 2
  }
  return split < single ? [slope(first, middle), slope(middle, last)] : [straight]
}

export function fitBlocks(name, points) {
  const result = []
  let rows = []
  const flush = () => {
    if (rows.length >= 2)
      result.push({ name, realm: rows[0].realm ?? null, pieces: fitted(rows, points[0].at) })
    rows = []
  }
  for (const point of points) {
    if (point.uncertain || point.level === '1') {
      flush()
      continue
    }
    const prev = rows.at(-1)
    if (
      prev &&
      (point.segment !== prev.segment ||
        point.realm !== prev.realm ||
        point.at <= prev.at ||
        point.at - prev.at > 24 * hour ||
        point.power <= prev.power)
    )
      flush()
    rows.push(point)
  }
  flush()
  return result
}

export function trainAbc(line, sourceSha256) {
  if (line.asOf >= cutoff) throw Error('ABC 拟合资料包含留出时刻。')
  const blocks = Object.entries(starts).flatMap(([name, date]) => {
    const round = line.rounds.find((r) => r.start === Date.parse(date))
    if (!round) throw Error('缺少 ABC 基准轮次 ' + name)
    return fitBlocks(name, round.points)
  })
  return { version: '2026-12-12.1', cutoff, sourceSha256, blocks }
}
