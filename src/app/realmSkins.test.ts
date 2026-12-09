import { expect, test } from 'vitest'
import { forgottenStages } from '../domain/realms'
import { findRealmSkin, forgottenSkins } from './realmSkins'

test('十阶全称和旧阶段名对应独立背景与配色', () => {
  expect(forgottenSkins.map((skin) => skin.name)).toEqual(forgottenStages)
  expect(new Set(forgottenSkins.map((skin) => skin.accent)).size).toBe(10)
  expect(new Set(forgottenSkins.map((skin) => skin.wallpaper)).size).toBe(10)
  for (const skin of forgottenSkins) {
    expect(skin.wallpaper).toBeTruthy()
    expect(findRealmSkin('遗忘次元 · ' + skin.name)).toBe(skin)
    expect(findRealmSkin(skin.name.replace(' ', ''))).toBe(skin)
  }
  expect(findRealmSkin('遗忘 IV')?.id).toBe('forgotten')
  expect(findRealmSkin('遗忘次元')?.id).toBe('forgotten')
  expect(findRealmSkin('未知次元')?.id).toBe('eclipse')
  expect(findRealmSkin()).toBeUndefined()
})
