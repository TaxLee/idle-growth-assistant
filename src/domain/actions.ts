import type { Fact, GrowthEvent, Journal, Observation, Phase, Point } from './model'
import { hasReading, mergeReading } from './actions/reading'
import { repeatShot } from './actions/screenshot'
import { pairedId, resetMarker, undoConfirmation, undoOrder, undoTarget } from './actions/undo'
import { checkEvidence } from './actions/evidence'
import { stageImport, type Import } from './actions/import'
import {
  sameReading,
  sameTime,
  position,
  layout,
  renumber,
  type Position,
} from './actions/order'
import { compareOrder, rebirthPairs, timeline, shortGrowth } from './timeline'
import { validZone, formatHistoryTime } from './time'
import { grouped } from './power'
import { sameValue as equal } from './archiveIdentity'
import { playerIds, validateFact, validateRecords } from './validate'

type Put = Position & { type: 'put'; fact: Fact; matchId?: string | null; allowRisk?: boolean }
type SetBalance = { type: 'balance'; eventId: string; phase: Phase; powerRaw: string | null }
export type Command =
  | Put
  | Import
  | SetBalance
  | { type: 'delete'; id: string }
  | { type: 'undo'; id: string }
  | { type: 'move'; id: string; direction: -1 | 1 }
  | { type: 'zone'; timeZone: string }

export interface Change {
  added: number
  updated: number
  skipped: number
  skippedDeleted?: number
  warnings: string[]
  ids: string[]
  candidates?: { row: Observation; peers: Fact[] }[]
  sourceChanged?: boolean
}

function provenance(row: Fact) {
  const { id, source, sourceFileId, sourceLine } = row
  return {
    id,
    source,
    ...(sourceFileId !== undefined && { sourceFileId }),
    ...(sourceLine !== undefined && { sourceLine }),
  }
}

function version(row: Fact) {
  const snapshot = { ...row }
  delete snapshot.revisions
  return snapshot
}

function checkClock(now: number, at?: number) {
  if (at !== undefined && now < at) throw Error('设备时间早于上次保存。请校准时钟后重试。')
}

function checkVersion(fact: Fact, old: Fact) {
  if (
    fact.firstKnownAt === undefined &&
    fact.editedAt === undefined &&
    fact.revisions === undefined
  )
    return
  if (
    fact.firstKnownAt !== old.firstKnownAt ||
    fact.editedAt !== old.editedAt ||
    (fact.revisions?.length ?? 0) !== (old.revisions?.length ?? 0)
  ) {
    throw Error('记录已改变，请刷新后再修改。')
  }
}

function revise(old: Fact, next: Fact, now: number): Fact {
  if ('level' in old ? 'type' in next : !('type' in next) || old.type !== next.type)
    throw Error('已有记录不能更改类型。')
  const copy = version(next)
  delete copy.firstKnownAt
  delete copy.editedAt
  delete copy.sourceFileId
  delete copy.sourceLine
  Object.assign(copy, provenance(old))
  if (old.firstKnownAt !== undefined) copy.firstKnownAt = old.firstKnownAt
  if (old.editedAt !== undefined) copy.editedAt = old.editedAt
  if ('level' in old && 'level' in copy && old.screenshotText !== undefined)
    copy.screenshotText = old.screenshotText
  const previous = version(old)
  if (equal(copy, previous)) return old
  checkClock(now, old.editedAt ?? old.firstKnownAt)
  copy.revisions = [...(old.revisions ?? []), { until: now, row: previous }]
  copy.editedAt = now
  return copy
}

/** An isolated write set. No existing object or array is modified while preparing a change. */
class Writer {
  readonly result: Change = { added: 0, updated: 0, skipped: 0, warnings: [], ids: [] }
  readonly data: Journal
  readonly rows: Map<string, Fact>
  readonly changed = new Set<string>()
  readonly changedBalances = new Set<string>()
  readonly before: Journal
  readonly now: number
  constructor(data: Journal, now: number) {
    if (!Number.isSafeInteger(now) || now < 0 || now > 8_640_000_000_000_000)
      throw Error('请检查保存时间。')
    this.before = data
    this.now = now
    this.data = { ...data, balances: [...data.balances], sources: [...data.sources] }
    this.rows = new Map<string, Fact>()
    for (const row of data.observations) this.rows.set(row.id, row)
    for (const row of data.events) this.rows.set(row.id, row)
    if (this.rows.size !== data.observations.length + data.events.length)
      throw Error('本档有重复记录编号，请先核对原始备份。')
  }

  require(id: string) {
    const row = this.rows.get(id)
    if (!row) throw Error('找不到这条记录，可能已删除。请刷新后重试。')
    return row
  }

  group(row: Fact) {
    return [...this.rows.values()].filter((other) => sameTime(other, row)).sort(compareOrder)
  }

  candidate(row: Observation, peers: Fact[]) {
    const result = this.result
    if (!result.candidates) {
      result.candidates = []
      result.warnings.push('同一时刻已有相同等级。请核对对应记录或确认独立保存。')
    }
    result.candidates.push(structuredClone({ row, peers }))
  }

  save(next: Fact, follow = true) {
    const old = this.rows.get(next.id)
    if (old === next) return
    const row = old ? revise(old, next, this.now) : { ...next, firstKnownAt: this.now }
    if (row === old) return
    validateFact(row)
    if (!this.changed.has(row.id)) {
      if (old) this.result.updated++
      else this.result.added++
    }
    this.changed.add(row.id)
    this.rows.set(row.id, row)
    if (follow && old && 'type' in row && !equal(row.time, old.time)) this.followBalances(row)
  }

  put(cmd: Put): string {
    const { fact, afterId, beforeId, matchId } = cmd
    const old = this.rows.get(fact.id)
    if (!old) {
      if (this.data.deletions.some((row) => row.id === fact.id))
        throw Error('该记录已删除，不能覆盖删除凭据。')
      if (
        this.data.sources.some(
          (s) => s.id === fact.id || s.matches?.some((link) => link.observationId === fact.id),
        ) ||
        this.data.aliases.some((alias) => alias.id === fact.id)
      )
        throw Error('记录编号与来源冲突。')
      if (
        fact.sourceFileId !== undefined ||
        fact.sourceLine !== undefined ||
        fact.firstKnownAt !== undefined ||
        fact.revisions !== undefined ||
        fact.editedAt !== undefined
      )
        throw Error('请从原来的记录编辑或重新导入。')
      validateFact(fact)
    } else checkVersion(fact, old)

    const peers = this.group(fact)
    if (
      'level' in fact &&
      fact.firstKnownAt === undefined &&
      (!old || old.firstKnownAt !== undefined) &&
      fact.source === 'screenshot' &&
      fact.screenshotText
    ) {
      const peer = repeatShot(this.data, fact, matchId)
      if (peer) {
        if (old && old.id !== peer.id) throw Error('截图编号冲突。')
        // A worksheet may create a paired reset. Never accept that separate
        // write if the image belongs to a different selection time.
        if (!sameReading(fact, peer) && (fact.calculator || fact.calculatorReading?.rebirthAt))
          throw Error('同一截图已保存，选图时间与原记录不同，请从原记录核对。')
        this.save(mergeReading(peer, fact))
        return peer.id
      }
      if (old) throw Error('同一截图已有修订，请从原记录核对。')
    }
    if (!old && 'level' in fact) {
      const choices = peers.filter((peer) => sameReading(fact, peer))
      if (matchId !== undefined && matchId !== null) {
        const peer = choices.find((row) => row.id === matchId)
        if (!peer) throw Error('对应记录已改变，请重新核对。')
        if ('level' in peer) this.save(mergeReading(peer, fact))
        else if (peer.type === 'rebirth') {
          const paired = [...rebirthPairs(this.data)].find(
            ([, eventId]) => eventId === peer.id,
          )?.[0]
          const one = paired ? this.rows.get(paired) : undefined
          if (one && 'level' in one) {
            this.save(mergeReading(one, fact))
            return one.id
          }
          if (hasReading(fact)) {
            // A settlement cannot store screenshot text, player or calculator
            // readings. Put the matching observation beside it, in the same round.
            const reading = { ...fact }
            if (peer.confirmedFinalLevel !== undefined) delete reading.confirmedFinalLevel
            return this.put({ type: 'put', fact: reading, matchId: null, afterId: peer.id })
          }
          if (peer.confirmedFinalLevel === undefined && fact.confirmedFinalLevel !== undefined)
            this.save({ ...peer, confirmedFinalLevel: fact.confirmedFinalLevel })
        }
        return peer.id
      }
      if (matchId === undefined && choices.length) this.candidate(fact, choices)
    }
    if (old && sameTime(old, fact) && beforeId === undefined && afterId === undefined) {
      this.save({ ...fact, sequence: old.sequence })
    } else {
      const group = peers.filter((row) => row.id !== fact.id)
      const index = position(group, cmd)
      group.splice(index, 0, fact)
      const moved = old && sameTime(old, fact) && peers.indexOf(old) !== index ? old : undefined
      for (const row of layout(group, new Set([fact.id]), moved)) this.save(row)
    }
    return fact.id
  }

  move(id: string, direction: -1 | 1) {
    const moved = this.require(id)
    const group = this.group(moved)
    const index = group.findIndex((r) => r.id === id)
    const target = index + direction
    if (!group[target] || (direction !== 1 && direction !== -1))
      throw Error('该方向没有同刻记录。')
    const order = group.map((r) => r.sequence)
    ;[group[index], group[target]] = [group[target], group[index]]
    if (new Set(order).size !== order.length) {
      for (const row of renumber(group, moved)) this.save(row)
      return
    }
    group.forEach((row, i) => {
      const sequence = order[i]
      if (sequence !== row.sequence) this.save({ ...row, sequence })
    })
  }

  undo(id: string) {
    const current = this.require(id)
    const target = undoTarget(this.before, current)
    if (!target) throw Error('这条记录没有可撤销的修订。')
    if ('error' in target) throw Error(target.error)
    const { prior, until, balances } = target
    const restoreBalances = () => {
      for (const value of balances) this.balance({ type: 'balance', eventId: id, ...value })
    }
    if (prior) {
      const group = this.group(prior).filter((row) => row.id !== id)
      const peers = undoOrder(this.before, group, current, prior, until)
      const paired = undoConfirmation(this.before, this.rows, current, prior, until)
      if (paired) {
        const sequence = peers.get(paired.id)?.sequence ?? paired.sequence
        peers.set(paired.id, { ...paired, sequence })
      }
      for (const peer of peers.values()) this.save(peer)
      // A date-only purchase cannot carry a balance. Withdraw it while the
      // exact time is still available as evidence.
      if (prior.time.precision === 'date') restoreBalances()
      this.save(prior, false)
    }
    if (prior?.time.precision !== 'date') restoreBalances()
    if (prior && 'type' in prior && !equal(current.time, prior.time)) this.followBalances(prior)
    if (!this.changed.has(id)) {
      if (!this.changedBalances.size) throw Error('没有可恢复的变化，请核对当前记录。')
      this.result.updated++
    }
  }

  delete(id: string) {
    const row = this.require(id)
    checkClock(this.now, row.editedAt ?? row.firstKnownAt)
    if (this.data.events.some((e) => e.type === 'upgrade' && e.rebirthId === id))
      throw Error('转生还有关联购买。请先取消关联或删除相应购买。')
    if ('type' in row) this.followBalances(row, true)
    this.data.deletions = [
      ...this.data.deletions,
      {
        ...provenance(row),
        kind: 'level' in row ? 'observation' : 'event',
        deletedAt: this.now,
        row,
      },
    ]
    this.rows.delete(id)
    this.changed.add(id)
    this.result.updated++
  }

  followBalances(row: GrowthEvent, remove = false) {
    for (const entry of this.data.balances) {
      const latest = entry.versions.at(-1)
      if (entry.eventId === row.id && latest && latest.powerRaw !== null)
        this.balance({
          type: 'balance',
          eventId: row.id,
          phase: entry.phase,
          powerRaw: remove ? null : latest.powerRaw,
        })
    }
  }

  balance({ eventId, phase, powerRaw }: SetBalance) {
    const event = this.require(eventId)
    if (
      !('type' in event) ||
      event.time.precision === 'date' ||
      !(
        (event.type === 'rebirth' &&
          (phase === 'beforeSettlement' || phase === 'afterSettlement')) ||
        (event.type === 'upgrade' && phase === 'afterPurchase')
      )
    )
      throw Error('请选取有准确时刻的转生或购买，并核对余额阶段。')
    if (powerRaw !== null && (typeof powerRaw !== 'string' || !/^(0|[1-9]\d*)$/.test(powerRaw)))
      throw Error('余额应为非负整数。')
    checkClock(this.now, event.editedAt ?? event.firstKnownAt)
    const entries = this.data.balances
    const index = entries.findIndex((v) => v.eventId === eventId && v.phase === phase)
    const old = entries[index]
    const latest = old?.versions.at(-1)
    if (
      (!latest && powerRaw === null) ||
      (latest?.powerRaw === powerRaw && equal(latest.time, event.time))
    )
      return false
    checkClock(this.now, latest?.knownAt)
    const value = { knownAt: this.now, time: event.time, powerRaw }
    if (old) entries[index] = { ...old, versions: [...old.versions, value] }
    else
      entries.push({
        id: 'balance:' + phase + ':' + eventId,
        source: 'manual',
        eventId,
        phase,
        versions: [value],
      })
    this.changedBalances.add((old ?? entries.at(-1)!).id)
    return true
  }

  finish(cmd: Command, primary?: string) {
    const result = this.result
    if (this.changed.size) {
      this.data.observations = []
      this.data.events = []
      for (const row of this.rows.values()) {
        if ('level' in row) this.data.observations.push(row)
        else this.data.events.push(row)
      }
      if (primary && cmd.type === 'put') this.linkConfirmation(primary)
      const players = playerIds(this.data)
      if (players.length > 1) {
        const existing = playerIds(this.before)
        if (existing.length < 2 || players.some((id) => !existing.includes(id)))
          throw Error('玩家 ID ' + players.join(' 与 ') + ' 不一致，请核对编号或切换档位。')
      }
      if (cmd.type === 'put' || cmd.type === 'import') {
        let decline = ''
        const captured =
          cmd.type === 'put' &&
          'level' in cmd.fact &&
          (cmd.fact.source === 'screenshot' ||
            cmd.fact.screenshotText?.trim() ||
            cmd.fact.battleScreenshotText?.trim())
        let shortest = Infinity
        for (const span of timeline(this.data, Infinity).intervals) {
          if (!this.changed.has(span.from.id) && !this.changed.has(span.to.id)) continue
          if ((!decline || cmd.type === 'import') && span.issue === 'decline') {
            const zone =
              cmd.type === 'import' ? cmd.source.timeZone : this.data.settings.timeZone
            const detail = (point: Point) => {
              const precision = point.observation?.time.precision ?? 'second'
              const stamp = formatHistoryTime({
                timeZone: zone,
                timestamp: point.at,
                precision,
              }).replace('T', ' ')
              return stamp + ' 的 ' + grouped(point.level) + ' 级'
            }
            decline =
              '等级下降，从 ' +
              detail(span.from) +
              ' 降到 ' +
              detail(span.to) +
              '。请核对记录顺序及是否遗漏转生。'
            if (cmd.type === 'import') {
              const row = [span.to.observation, span.from.observation].find(
                (observation) => observation?.sourceFileId === cmd.source.id,
              )
              result.warnings.push(row ? '第 ' + row.sourceLine + ' 行 · ' + decline : decline)
            }
          }
          if (cmd.type === 'put' && !captured && shortGrowth(span))
            shortest = Math.min(shortest, span.elapsed)
        }
        if (decline && cmd.type === 'put') result.warnings.push(decline)
        if (Number.isFinite(shortest)) {
          const minutes = Math.floor(shortest / 60_000)
          const seconds = (shortest % 60_000) / 1000
          const elapsed = [minutes && minutes + ' 分钟', seconds && seconds + ' 秒']
            .filter(Boolean)
            .join(' ')
          result.warnings.push(
            '两次等级增长记录相隔 ' + elapsed + '，不足 10 分钟，请核对时间。',
          )
        }
      }
    }
    if (this.changed.size || this.changedBalances.size) checkEvidence(this)
    validateRecords(this.data)
    result.ids = [...this.changed]
    if (primary) result.ids = [primary, ...result.ids.filter((id) => id !== primary)]
    if (!result.added && !result.updated && cmd.type !== 'import') result.skipped = 1
    return result
  }

  linkConfirmation(id: string) {
    const row = this.require(id)
    if (!resetMarker(row)) return
    const prior = row.revisions?.at(-1)?.row
    if (prior && resetMarker(prior) && row.confirmedFinalLevel === prior.confirmedFinalLevel)
      return
    const paired = pairedId(this.data, row)
    if (!paired) return
    const peer = this.require(paired)
    if (!resetMarker(peer)) return
    const confirmation = row.confirmedFinalLevel
    if (
      (confirmation === undefined && (!prior || !resetMarker(prior))) ||
      ('level' in peer && peer.confirmedFinalLevel === undefined)
    )
      return
    if (peer.confirmedFinalLevel === confirmation) return
    const next = { ...peer }
    if (confirmation === undefined) delete next.confirmedFinalLevel
    else next.confirmedFinalLevel = confirmation
    this.save(next)
    const revised = this.require(paired)
    if ('type' in revised)
      this.data.events = this.data.events.map((e) => (e.id === paired ? revised : e))
    else
      this.data.observations = this.data.observations.map((r) =>
        r.id === paired ? revised : r,
      )
  }
}

function prepare(data: Journal, command: Command, now: number) {
  const writer = new Writer(data, now)
  const cmd = structuredClone(command)
  let primary: string | undefined
  switch (cmd.type) {
    case 'put':
      primary = writer.put(cmd)
      break
    case 'move':
      primary = cmd.id
      writer.move(cmd.id, cmd.direction)
      break
    case 'undo':
      primary = cmd.id
      writer.undo(cmd.id)
      break
    case 'delete':
      primary = cmd.id
      writer.delete(cmd.id)
      break
    case 'import':
      stageImport(writer, cmd)
      break
    case 'balance':
      primary = cmd.eventId
      if (writer.balance(cmd)) writer.result.updated++
      break
    case 'zone':
      if (!validZone(cmd.timeZone)) throw Error('历史时区无效，请重新选择。')
      if (cmd.timeZone !== data.settings.timeZone) {
        writer.data.settings = { timeZone: cmd.timeZone }
        writer.result.updated++
      }
      break
    default:
      throw Error('无法识别的记录操作。')
  }
  return { next: writer.data, change: writer.finish(cmd, primary) }
}

export function preview(data: Journal, cmd: Command, now: number): Change {
  return prepare(data, cmd, now).change
}

// The caller pins the snapshot's slot, generation and revision via Store.commit.
// A failed check (even the final acknowledgement) never publishes a partial edit.
export function apply(data: Journal, cmd: Command, now: number): Change {
  const { next, change } = prepare(data, cmd, now)
  if (change.warnings.length && !('allowRisk' in cmd && cmd.allowRisk === true))
    throw Error(change.warnings.join(' '))
  if (change.added || change.updated || change.sourceChanged) Object.assign(data, next)
  return change
}
