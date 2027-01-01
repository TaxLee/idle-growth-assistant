import { expect, test } from 'vitest'
import { validateWorkspace } from '../../domain/validateWorkspace'
import {
  catalog,
  displayRealm,
  realmNames,
  realmOptions,
  skinForRealm,
  stageNames,
} from './catalog'

test('九个主秘境和遗忘十阶有唯一名称、界面主色及可在旧档使用的稳定 ID', () => {
  expect(realmNames).toEqual([
    '次元I',
    '次元II',
    '次元III',
    '混沌次元',
    '次元IV',
    '停滞次元',
    '灾厄次元',
    '遗忘次元',
    '湮灭次元',
  ])
  expect(stageNames).toHaveLength(10)
  expect(realmOptions).toContain('遗忘次元 · 异能 IV')
  expect(realmOptions).toContain('遗忘次元 · 虚无 V')
  expect(new Set(realmOptions)).toHaveLength(19)
  expect(new Set(catalog.map((s) => s.id))).toHaveLength(19)
  expect(new Set(catalog.map((s) => s.accent))).toHaveLength(19)
  for (const skin of catalog) {
    validateWorkspace([{ id: 'settings.skin', value: skin.id }])
    expect(skinForRealm(skin.realm)).toBe(skin)
    expect(skinForRealm(skin.name.replace(' ', ''))).toBe(skin)
    expect(displayRealm(skin.name)).toBe(skin.realm)
  }
})

test('旧档简称只映射到已有证据的层级，未识别的名称保留原文', () => {
  expect(skinForRealm('未知次元')?.id).toBe('eclipse')
  expect(displayRealm('未知次元')).toBe('湮灭次元')
  expect(displayRealm('遗忘 IV')).toBe('遗忘 IV')
  expect(skinForRealm('遗忘 IV')?.id).toBe('forgotten')
  expect(skinForRealm('遗忘次元 · 虚无 Ⅴ')?.id).toBe('void-5')
  expect(skinForRealm('异能II')?.id).toBe('ability-2')
  expect(skinForRealm('次元Ⅱ')?.id).toBe('cascade')
  expect(skinForRealm('未记录')).toBeUndefined()
  expect(skinForRealm('遗忘次元 · 虚无 VI')).toBeUndefined()
  expect(displayRealm('未收录的名称')).toBe('未收录的名称')
  expect(skinForRealm()).toBeUndefined()
})

test('每个主色都能读清白字及浅色表面上的选中项', () => {
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (const skin of catalog) {
    expect(skin.accent).toMatch(/^#[0-9a-f]{6}$/)
    const accent = [1, 3, 5].map(
      (offset) => parseInt(skin.accent.slice(offset, offset + 2), 16) / 255,
    )
    const soft = accent.map((channel) => 0.92 + 0.08 * channel)
    const ratio = (luminance(soft) + 0.05) / (luminance(accent) + 0.05)
    expect(ratio, skin.name).toBeGreaterThanOrEqual(4.5)
  }
})

test('两版备份均保留所选模式，恢复到空档且重复合并不改变皮肤', async () => {
  const { encodeBackup, decodeBackup, combine } = await import('../../domain/archive')
  const { blank } = await import('../../domain/model')
  for (const value of ['realm', 'default', ...catalog.map((skin) => skin.id)]) {
    const journal = blank()
    journal.workspace.push({ id: 'settings.skin', value })
    for (const legacy of [false, true]) {
      const restored = await decodeBackup(encodeBackup(journal, legacy))
      const other = combine(blank(), restored, 'empty').data
      expect(other.workspace).toEqual(journal.workspace)
      expect(combine(other, restored, 'merge').data.workspace).toEqual(journal.workspace)
    }
  }
})
