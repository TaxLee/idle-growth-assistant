// @vitest-environment jsdom

import 'fake-indexeddb/auto'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { App } from '../app/App'

afterEach(cleanup)

test('直接进入记录页时显示对应标题并标记当前导航', async () => {
  render(
    <MemoryRouter initialEntries={['/records']}>
      <App />
    </MemoryRouter>,
  )

  const heading = await within(await screen.findByRole('main')).findByRole(
    'heading',
    {
      level: 1,
    },
  )
  expect(heading.textContent).toBe('记录')

  const navigation = screen.getByRole('navigation', { name: '主导航' })
  const currentLink = within(navigation).getByRole('link', {
    name: '记录',
    current: 'page',
  })
  expect(currentLink.getAttribute('href')).toBe('/records')
})
