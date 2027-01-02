import type { Attribute, Evidence, Panel } from '../../domain/model'
import type { Result } from './plan'
import { compact, decimal, positioned, rows } from './text'

const labels = [
  '攻击力',
  '经验加成',
  '生命值',
  '物理加成',
  '法术加成',
  '物理暴击伤害',
  '法术暴击伤害',
] as const
type Label = (typeof labels)[number]
type Amount = { hundredths: bigint; text: string }

function panelRows(result: Result) {
  if (!result.lines?.length) return rows(result)
  const groups = positioned(result.lines)
  return groups.map(({ text, bbox }, i) => {
    const next = groups[i + 1]
    // The crop can end just inside the grey modifier beside a bonus title.
    const heading = compact(text)
    const title = heading.replace(/^(物理加成|法术加成)\(\+$/, '$1')
    if (!next || !labels.some((label) => label === title)) return text
    const height = bbox.y1 - bbox.y0
    const gap = next.bbox.y0 - bbox.y1
    if (gap < 0 || gap > height * 1.25) return text
    // Only a trailing upgrade arrow is decoration. A second value after it
    // must still fail the full numeric check in reviewedAttributes.
    const row = compact(next.text)
    const value = row.replace(/>{1,2}$/, '')
    // Right-hand fragments widen the OCR box, so only its left edge is reliable.
    const left = Math.abs(next.bbox.x0 - bbox.x0) <= height
    const centers = Math.abs(next.bbox.x0 + next.bbox.x1 - bbox.x0 - bbox.x1) / 2
    const centered = heading === title && row === value && centers <= height * 0.6
    return left || centered ? title + ' ' + value : text
  })
}

type AttributeRow = { label: string; value: string; file: string }

export function attributeFields(results: readonly Result[]) {
  const values: AttributeRow[] = []
  for (const result of results) {
    if (result.region.id !== 'panel') continue
    for (const row of panelRows(result)) {
      const text = compact(row)
      const label = labels.find((name) => text.startsWith(name))
      if (label)
        values.push({
          label,
          value: text.slice(label.length).replace(/^:/, ''),
          file: result.name,
        })
    }
  }
  return reviewedAttributes(values)
}

// A restored draft already has separate fields. Keep those boundaries intact
// and use exactly the same conflict and branch checks as a fresh scan.
export function reviewedAttributes(values: readonly AttributeRow[]) {
  const grouped = new Map<Label, Amount[]>()
  for (const row of values) {
    const label = labels.find((name) => name === row.label)
    if (!label) continue
    const match = /^([\d,]+\.\d{2})%?$/.exec(row.value.trim())
    const amount = match && decimal(match[1])
    if (!amount) continue
    const items = grouped.get(label) ?? []
    items.push({
      hundredths: BigInt(amount.replace('.', '')),
      text: row.file + ' · ' + label + ' ' + match[1] + '%',
    })
    grouped.set(label, items)
  }
  const panel: Panel = {}
  const evidence: Evidence = {}
  const warnings: string[] = []
  function read(label: Label): Amount | undefined {
    const entries = grouped.get(label)
    if (!entries) return
    if (entries.some((item) => item.hundredths !== entries[0].hundredths)) {
      warnings.push(label + '读数不一致，请手填。')
      return
    }
    return {
      hundredths: entries[0].hundredths,
      text: [...new Set(entries.map((e) => e.text))].join('\n'),
    }
  }

  function record(key: Attribute, amount: Amount | undefined, context?: string) {
    if (!amount) return
    // One bonus point is 1.25 displayed percent; all remaining rows use 1.00.
    const divisor = key === 'bonus' ? 125n : 100n
    if (amount.hundredths % divisor !== 0n) return
    const value = (amount.hundredths / divisor).toString()
    panel[key] = value
    evidence[key] = { text: context ? context + '，原值 ' + value : amount.text, value }
  }

  record('exp', read('经验加成'))
  record('attack', read('攻击力'))
  record('other', read('生命值'))
  const physical = read('物理加成')
  const magical = read('法术加成')
  if (physical && magical) {
    const difference = physical.hundredths - magical.hundredths
    const chosen = difference > 0n ? '物理' : difference < 0n ? '法术' : undefined
    const sources = physical.text + '\n' + magical.text + '\n'
    const rule = chosen ? '取' + chosen + '加成' : '两项加成相同'
    record('bonus', difference < 0n ? magical : physical, sources + rule + ' ÷ 1.25')
    if (chosen) {
      const crit = read(chosen === '物理' ? '物理暴击伤害' : '法术暴击伤害')
      if (crit) record('crit', crit, sources + crit.text)
    } else warnings.push('物理和法术加成相同，请手填对应的暴击伤害。')
  } else if (
    physical ||
    magical ||
    grouped.has('物理暴击伤害') ||
    grouped.has('法术暴击伤害')
  ) {
    warnings.push('请补齐同一面板的物理和法术加成，或手填加成和暴击伤害。')
  }
  if (!Object.keys(panel).length)
    warnings.push('未读到可用的属性原值，请选择完整的转生面板或手填。')
  return { panel, evidence, warnings }
}
