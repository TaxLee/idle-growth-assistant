import type { LegacyPlan } from './legacyPlans'
import { issuedProjections } from './legacyCurves'
import { growthFloor } from './abc'
import { timeline } from './timeline'
import { arrival } from './validation/models'
import { stamp } from './validation/evidence'
import type { Archive, Fact, History } from './model'
import type { LegacyRun } from './legacyRuns'
import {
  decode,
  fields,
  list,
  requireField,
  sameDecoded,
  text,
  legacyKnownAt,
} from './legacyFields'

type Stored = { row: Fact; deletedAt?: number }
export type EvidenceIndex = ReadonlyMap<string, Stored>

export function evidenceIndex(data: Archive): EvidenceIndex {
  const entries = new Map<string, Stored>()
  for (const row of data.observations) entries.set(row.id, { row })
  for (const row of data.events) entries.set(row.id, { row })
  for (const { row, deletedAt } of data.deletions)
    if (row) entries.set(row.id, { row, deletedAt })
  return entries
}

// Signed inputs are exact version numbers. If a second commit landed during
// the same millisecond, the earlier version was still a legal signing input.
function frozen(
  index: EvidenceIndex,
  id: string,
  version: number,
  known: number | null,
  issued: number,
) {
  const record = index.get(id)
  requireField(
    record && (record.deletedAt === undefined || record.deletedAt >= issued),
    '起点或引用在签发时已不存在',
  )
  const { row } = record
  const past = row.revisions ?? []
  const data = version === past.length ? row : past[version]?.row
  requireField(
    data && legacyKnownAt(row, data, version, known, issued),
    '来源编号、获知时刻或版本不符',
  )
  return (data.firstKnownAt ?? null) === known
    ? data
    : { ...data, firstKnownAt: known ?? undefined }
}

// All signed versions and references are checked against the full index.
// Only the latest round and its positive interval are used below. An earlier
// player, realm or event can still affect them, so retain the entire timeline
// in those cases. Include all ties for the existing source-order rules.
export function verificationWindow(snapshot: History, issued: number): History {
  if (snapshot.events.length) return snapshot
  let start = -Infinity
  let earliest = Infinity
  let player: string | undefined
  for (const row of snapshot.observations) {
    if (row.observedRealm || (player && row.playerId && player !== row.playerId))
      return snapshot
    if (row.playerId) player = row.playerId
    const at = row.time.timestamp
    if (at < earliest) earliest = at
    if (row.level === '1' && at > start && at <= issued) start = at
  }
  if (start <= earliest) return snapshot
  return {
    ...snapshot,
    observations: snapshot.observations.filter((row) => row.time.timestamp >= start),
  }
}

export function verifyInputs(
  run: LegacyRun,
  index: EvidenceIndex,
  runs: ReadonlyMap<string, LegacyRun>,
  settings: History['settings'],
) {
  decode('预测验证', () => {
    const inputs = new Map<string, Fact>()
    const snapshot: History = { observations: [], events: [], deletions: [], settings }
    for (const [id, version, known] of run.inputs) {
      const fact = frozen(index, id, version, known, run.issued)
      requireField(stamp(fact) <= run.issued, '输入发生在签发之后')
      inputs.set(id, fact)
      if ('level' in fact) snapshot.observations.push(fact)
      else snapshot.events.push(fact)
    }
    const anchor = inputs.get(run.origin)
    requireField(
      anchor &&
        'level' in anchor &&
        anchor.firstKnownAt === run.issued &&
        anchor.time.timestamp === run.at &&
        anchor.level === run.level &&
        anchor.sequence === run.sequence,
      '实测起点不符',
    )
    const check = (id: string) => requireField(inputs.has(id), '曲线引用不在原始输入中')
    const cycle = (value: string) => {
      requireField(value.startsWith('cycle:'), '轮次编号无效')
      check(value.slice(6))
    }
    cycle(run.cycle)
    const context = list(JSON.parse(run.context))
    requireField(context.length === 4, '原始环境字段有误')
    for (const id of [...list(context[0]), ...list(context[1])]) check(text(id))
    const environment = fields(context[2])
    const segment = text(context[3])
    check(segment)
    const line = timeline(verificationWindow(snapshot, run.issued), run.issued)
    const point = line.latest
    const round = line.current
    requireField(round && point?.id === run.origin, '不是当时的末次实测')
    const first = round.points[0]
    requireField(run.cycle === 'cycle:' + (first.event?.id ?? first.id), '轮次与起点不符')
    // The first recorded realm label changes the calibration prefix even
    // if the ordinary chart still shows an uninterrupted trend.
    const group = round.points.filter((p) => p.evidenceSegment === point.evidenceSegment)
    requireField(group[0]?.id === segment, '环境段起点不符')
    requireField(
      sameDecoded(environment, {
        realmName: point.realm,
        talentTier: point.talent,
        expBonusDisplay: point.talentDisplay,
        gameVersion: point.version,
      }),
      '环境与当时记录不符',
    )
    const reference = run.curves.M0?.intervalRate
    const floor = line.environmentChanged ? undefined : growthFloor(group)?.pieces[0]
    if (!line.mixedPlayers || reference)
      requireField(
        reference
          ? floor &&
              floor.num === reference.gainRaw &&
              floor.den === String(reference.elapsedMs)
          : !floor,
        '正增长区间与当时实测不符',
      )
    for (const sample of run.calibration.samples) cycle(sample.cycle)
    for (const curve of [run.curves.M0, run.curves.M1, run.curves.M2, run.curves.timed])
      curve?.personalRound?.sampleIds.forEach(check)
    for (const edge of run.edges) {
      const a = inputs.get(edge.from),
        b = inputs.get(edge.to)
      requireField(
        a &&
          b &&
          'level' in a &&
          'level' in b &&
          a.time.timestamp <= edge.issued &&
          edge.issued <= run.issued &&
          b.time.timestamp - a.time.timestamp === edge.ms &&
          BigInt(b.level) > BigInt(a.level),
        '学习样本与原始实测不符',
      )
      const prior = runs.get(run.version + ':' + edge.issued + ':' + edge.from)
      requireField(
        prior &&
          prior.at === a.time.timestamp &&
          prior.level === a.level &&
          prior.sequence === a.sequence,
        '学习样本缺少原签发记录',
      )
      const fit = issuedProjections(prior)
      const models = ['M0', 'M1', 'M2'] as const
      requireField(
        models.every(
          (model, i) => arrival(fit, model, b.level) === prior.at + edge.predicted[i],
        ),
        '学习耗时与原曲线不符',
      )
    }
  })
}

export function verifySources(plan: LegacyPlan, index: EvidenceIndex, data: Archive) {
  decode('冻结规划', () => {
    const cutoff = plan.cutoff
    for (const { id, known } of plan.sources) {
      const fact = index.get(id)
      if (!fact) {
        requireField(id !== plan.anchorId, '缺少规划起点的实测')
        const versions = data.balances.find((b) => b.id === id)?.versions
        requireField(
          versions?.some(
            (v, i) =>
              v.knownAt === known &&
              known <= cutoff &&
              v.time.timestamp <= cutoff &&
              v.powerRaw !== null &&
              (versions[i + 1]?.knownAt ?? Infinity) >= cutoff,
          ),
          '余额或来源版本不符',
        )
        continue
      }
      const { row, deletedAt } = fact
      requireField(deletedAt === undefined || deletedAt >= cutoff, '来源已在截点前删除')
      function matches(v: Fact) {
        if (
          stamp(v) > cutoff ||
          (v.editedAt ?? v.firstKnownAt ?? null) !== known ||
          (known !== null && known > cutoff)
        )
          return false
        return (
          id !== plan.anchorId ||
          ('level' in v && v.time.timestamp === plan.anchor && v.level === plan.level)
        )
      }
      requireField(
        matches(row) ||
          row.revisions?.some(({ until, row }) => until >= cutoff && matches(row)),
        '来源编号、获知版本或起点等级不符',
      )
    }
  })
}
