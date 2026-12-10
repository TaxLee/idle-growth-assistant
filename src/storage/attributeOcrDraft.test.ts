import { describe, expect, it } from 'vitest'
import {
  clearEditedAttributeSources,
  parseAttributeOcrProof,
  readAttributeOcrEvidence,
} from './attributeOcrDraft'
import {
  validateWorkspaceRow,
  workspaceGroup,
  type WorkspaceData,
} from './workspace'

const physical = ['物理加成', '3,935.00', '下半张.png']
const magic = ['法术加成', '100.00', '上半张.png']
const crit = ['物理暴击伤害', '3,096.00', '上半张.png']
const snapshot: WorkspaceData = {
  'current.bonus': '3148',
  'ocr.bonus': JSON.stringify([physical, magic]),
  'current.crit': '3096',
  'ocr.crit': JSON.stringify([physical, magic, crit]),
}

describe('属性截图来源草稿', () => {
  it('从真实来源行重新计算数值和流派，可按字段追溯两张滚动截图', () => {
    const proof = readAttributeOcrEvidence(snapshot)
    expect(proof.bonus?.text).toContain('下半张.png · 物理加成 3,935.00%')
    expect(proof.bonus?.text).toContain('取物理加成 ÷ 1.25，原值 3148')
    expect(proof.crit?.text).toContain('上半张.png · 物理暴击伤害 3,096.00%')
    expect(proof.crit?.value).toBe('3096')
    expect(workspaceGroup('ocr.crit')).toBe('forecast')
    expect(readAttributeOcrEvidence({ 'current.crit': '3096' })).toEqual({})
  })
  it('手动编辑草稿时原值和来源一同更新，其余来源继续使用', () => {
    const manual = clearEditedAttributeSources({ 'current.crit': '3096' })
    expect(manual).toEqual({ 'current.crit': '3096', 'ocr.crit': null })
    expect(clearEditedAttributeSources(snapshot)).toEqual(snapshot)
    expect(
      readAttributeOcrEvidence({ ...snapshot, 'current.crit': '3000' }),
    ).not.toHaveProperty('crit')
    expect(
      readAttributeOcrEvidence({ ...snapshot, 'current.crit': '3000' }),
    ).toHaveProperty('bonus.value', '3148')
  })
  it('草稿拒绝不对应的标签、单项加成推断、伪造流派、附带二进制和冲突原文', () => {
    for (const rows of [
      [physical],
      [physical, magic, ['法术暴击伤害', '3,096.00', 'a.png']],
      [physical, magic, crit, crit],
      [physical, magic, ['物理暴击伤害', '3,096.00', 'a\nb']],
      [physical, magic, ['物理暴击伤害', '3,096.00', 'a.png', 'base64']],
    ]) {
      expect(
        parseAttributeOcrProof('ocr.crit', JSON.stringify(rows)),
      ).toBeUndefined()
      expect(() =>
        validateWorkspaceRow({ id: 'ocr.crit', value: JSON.stringify(rows) }),
      ).toThrow('截图')
    }
  })
})
