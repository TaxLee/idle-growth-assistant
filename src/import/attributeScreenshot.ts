const labels = [
  '攻击力',
  '物理加成',
  '法术加成',
  '物理暴击伤害',
  '法术暴击伤害',
] as const
export type AttributeLabel = (typeof labels)[number]
export type AttributeRow = [
  label: AttributeLabel,
  amount: string,
  fileName?: string,
]
export type AttributeField = 'attack' | 'bonus' | 'crit'
type AttributeValues = Partial<Record<AttributeField, string>>

export function attributeLabel(text: string) {
  const name = text.normalize('NFKC').replace(/\s/g, '').split('(')[0]
  return labels.find((label) => label === name)
}

export function readAttributeValues(rows: AttributeRow[]) {
  // Preserve the game's two decimal places until the workbook conversion is exact.
  const readings = new Map<AttributeLabel, Map<bigint, AttributeRow>>()
  for (const row of rows) {
    const [label, text] = row
    const match = /^(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/.exec(text.trim())
    if (!match) continue
    const amount = BigInt(match[1].replaceAll(',', '') + match[2])
    const seen = readings.get(label) ?? new Map<bigint, AttributeRow>()
    if (!seen.has(amount)) seen.set(amount, row)
    readings.set(label, seen)
  }
  function unique(label: AttributeLabel) {
    const amounts = readings.get(label)
    return amounts?.size === 1 ? [...amounts][0] : undefined
  }
  const values: AttributeValues = {}
  const sources: Partial<Record<AttributeField, AttributeRow[]>> = {}
  const attack = unique('攻击力')
  if (attack && attack[0] % 100n === 0n) {
    values.attack = String(attack[0] / 100n)
    sources.attack = [attack[1]]
  }
  const physical = unique('物理加成')
  const magic = unique('法术加成')
  let branch: '物理' | '法术' | null = null
  const tied = physical !== undefined && physical[0] === magic?.[0]
  if (physical && magic) {
    const higher = physical[0] > magic[0] ? physical[0] : magic[0]
    if (higher % 125n === 0n) {
      values.bonus = String(higher / 125n)
      sources.bonus = [physical[1], magic[1]]
    }
    if (!tied) branch = physical[0] > magic[0] ? '物理' : '法术'
    const crit = branch && unique(`${branch}暴击伤害`)
    if (crit && crit[0] % 100n === 0n) {
      values.crit = String(crit[0] / 100n)
      sources.crit = [physical[1], magic[1], crit[1]]
    }
  }
  return { values, branch, tied, sources }
}
