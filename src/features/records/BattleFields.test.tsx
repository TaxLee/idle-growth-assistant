// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import type { Battle } from '../../domain/model'
import { BattleFields } from './BattleFields'

afterEach(cleanup)
function Editor() {
  const [battle, set] = useState<Battle>({ observedRealm: '遗忘 IV' })
  return (
    <>
      <BattleFields
        battle={battle}
        onChange={(key, value) => set({ ...battle, [key]: value })}
      />
      <output>{JSON.stringify(battle)}</output>
    </>
  )
}
test('既有未列出的秘境可保留，遗忘阶段可切换和移除，玩家 ID 不转数字', () => {
  render(<Editor />)
  const select = screen.getByLabelText('秘境') as HTMLSelectElement
  expect(select.value).toBe('遗忘 IV')
  fireEvent.change(select, { target: { value: '遗忘次元' } })
  fireEvent.change(screen.getByLabelText('遗忘次元阶段'), { target: { value: '异能 IV' } })
  fireEvent.change(screen.getByLabelText('玩家 ID'), { target: { value: '000018' } })
  expect(screen.getByRole('status').textContent).toContain('遗忘次元 · 异能 IV')
  expect(screen.getByRole('status').textContent).toContain('000018')
  fireEvent.change(select, { target: { value: '' } })
  expect(screen.queryByLabelText('遗忘次元阶段')).toBeNull()
})
