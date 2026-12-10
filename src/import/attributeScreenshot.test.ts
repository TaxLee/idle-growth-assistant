import { describe, expect, it } from 'vitest'
import {
  attributeLabel,
  readAttributeValues,
  type AttributeRow,
} from './attributeScreenshot'

describe('转生截图的当前三维原值', () => {
  const physical: AttributeRow[] = [
    ['攻击力', '3,148.00'],
    ['物理加成', '3,935.00'],
    ['法术加成', '100.00'],
    ['物理暴击伤害', '3,096.00'],
    ['法术暴击伤害', '100.00'],
  ]

  it('只接受指定属性的行名，按较大加成选对应暴伤，区分当前值和派生值', () => {
    expect(attributeLabel(' 物 理 暴 击 伤 害 ')).toBe('物理暴击伤害')
    expect(attributeLabel('物理暴击率')).toBeUndefined()
    expect(attributeLabel('攻击速度')).toBeUndefined()
    expect(readAttributeValues(physical)).toMatchObject({
      branch: '物理',
      values: { attack: '3148', bonus: '3148', crit: '3096' },
    })
    expect(
      readAttributeValues([
        ['物理加成', '4.00'],
        ['法术加成', '3,936.25'],
        ['法术暴击伤害', '2,807.00'],
        ['物理暴击伤害', '9,000.00'],
      ]),
    ).toMatchObject({ branch: '法术', values: { bonus: '3149', crit: '2807' } })
  })

  it('合并同次面板的滚动截图，保留零值，冲突和截断的数字不回填', () => {
    expect(
      readAttributeValues([
        ...physical,
        ['攻击力', '17,000.00'],
        ['物理暴击伤害', '3096.00'],
      ]).values,
    ).toEqual({ bonus: '3148', crit: '3096' })
    expect(
      readAttributeValues([
        ['攻击力', '0.00'],
        ['法术加成', '25.00'],
        ['法术暴击伤害', '9.00'],
      ]).values,
    ).toEqual({ attack: '0' })
    expect(
      readAttributeValues([
        ['攻击力', '14,10.00'],
        ['法术加成', '0.00'],
        ['物理加成', '21,250.00'],
        ['物理暴击伤害', '17,000.00'],
      ]).values,
    ).toEqual({ bonus: '17000', crit: '17000' })
  })

  it('同值不猜流派，非整点不取整，读数夹杂下一档和括号时不采用', () => {
    expect(
      readAttributeValues([
        ['物理加成', '100.00'],
        ['法术加成', '100.00'],
        ['物理暴击伤害', '20.00'],
        ['法术暴击伤害', '200.00'],
      ]),
    ).toMatchObject({ values: { bonus: '80' }, branch: null })
    expect(
      readAttributeValues([
        ['物理加成', '102.51'],
        ['法术加成', '0.00'],
        ['物理暴击伤害', '5.00'],
        ['攻击力', '5.00 >> 7.00'],
      ]).values,
    ).toEqual({ crit: '5' })
    expect(
      readAttributeValues([
        ['物理加成', '3,935.00 (+300.00)'],
        ['法术加成', '1.00'],
      ]).values,
    ).toEqual({})
  })
})
