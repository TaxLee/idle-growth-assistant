import type { Battle, Reading } from '../../domain/model'
import { units } from '../../domain/workbook'
import type { Result, RegionId } from './plan'
import { compact, decimal, rows, unique } from './text'

function rate(lines: string[]): Reading | undefined {
  const hits: Reading[] = []
  for (const line of lines) {
    const match = /^(?:经验)?([\d,.]+)([A-Z]*)(?:\/?分钟?)?$/.exec(line.toUpperCase())
    if (!match) continue
    const amount = decimal(match[1])
    const unit = units.find((u) => u === (match[2] || '原始经验'))
    if (amount && unit) hits.push({ experiencePerMinute: amount, experienceUnit: unit })
  }
  if (
    hits.every(
      (hit) =>
        hit.experiencePerMinute === hits[0].experiencePerMinute &&
        hit.experienceUnit === hits[0].experienceUnit,
    )
  )
    return hits[0]
}

function hero(card: string[]) {
  const levels: string[] = []
  const ids: string[] = []
  const names: string[] = []
  for (const line of card) {
    const label = /^[^\d\p{L}]*?(?:角色)?(?:等级|lv\.?):?([\d,]+)(?:级|[-—])?$/iu.exec(line)
    const level = label && decimal(label[1])
    if (level && /^[1-9]\d*$/.test(level)) levels.push(level)
    const tag = /^([^[\]【】]*)[[【](\d+)[\]】]$/.exec(line)
    if (tag) {
      ids.push(tag[2])
      if (tag[1]) names.push(tag[1])
    }
  }
  const details: Battle = {}
  const playerId = unique(ids)
  const playerName = unique(names)
  if (playerId && new Set(names).size <= 1) {
    details.playerId = playerId
    if (playerName) details.playerName = playerName
  }
  return { level: unique(levels), details }
}

function stage(lines: string[]): Battle {
  const locations: string[] = []
  const floors: string[] = []
  for (const line of lines) {
    const banner = line.replace(/[丨|]/g, 'I')
    const floor = /第([\d,]+)[层关]/.exec(banner)
    const value = floor && decimal(floor[1])
    if (value && /^[1-9]\d{0,255}$/.test(value)) floors.push(value)
    const realm =
      /((?:混沌|停滞|灾厄|遗忘|湮灭|未知)次元|次元(?:IV|III|II|I))(?=[\]】〕]|第)/u.exec(banner)
    if (!realm) continue
    const tier =
      realm[1] === '遗忘次元' &&
      /[层关][-一—–]?(异能|虚无)(IV|V|III|II|I)(?![A-Za-z\d])/.exec(banner)
    locations.push(tier ? realm[1] + ' · ' + tier[1] + ' ' + tier[2] : realm[1])
  }
  const observedRealm = unique(locations)
  const stageFloor = unique(floors)
  return { ...(observedRealm && { observedRealm }), ...(stageFloor && { stageFloor }) }
}

function correction(lines: string[]) {
  const percents: string[] = []
  for (const line of lines) {
    const token = /^经验修正:?([+-]?)([\d,.]+)%$/.exec(line)
    if (!token) continue
    const amount = decimal(token[2])
    if (amount) percents.push(token[1] + amount)
  }
  return unique(percents)
}

export function battleFields(results: readonly Result[]) {
  const from = (id: RegionId) =>
    results
      .filter((item) => item.region.id === id)
      .flatMap(rows)
      .map(compact)
  const { level, details } = hero(from('card'))
  const battle: Battle = { ...details, ...stage(from('stage')) }
  const percent = correction(from('correction'))
  if (percent) battle.experienceCorrectionPercent = percent
  const reading = rate(from('rate'))
  const warnings: string[] = []
  if (!level) warnings.push('未读到唯一的角色等级，请核对后手填。')
  if (!reading) warnings.push('每分钟经验未读清，可手填数值和单位。')
  return { level, battle, reading, warnings }
}
