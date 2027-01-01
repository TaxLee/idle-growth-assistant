// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Component, type ReactNode } from 'react'
import { onDemand } from './onDemand'
afterEach(cleanup)

it('multiple views share one request, commit promptly and show the latest inputs', async () => {
  type Props = { title: string }
  const View = ({ title }: Props) => <h2>{title}</h2>
  let resolve!: (module: { default: typeof View }) => void
  const request = vi.fn(
    () =>
      new Promise<{ default: typeof View }>((done) => {
        resolve = done
      }),
  )
  const Screen = onDemand(request)
  const first = render(<Screen title="早期" />)
  const second = render(<Screen title="未完成" />)
  expect(screen.getAllByRole('status')).toHaveLength(2)
  expect(request).toHaveBeenCalledTimes(1)
  first.unmount()
  second.rerender(<Screen title="现在" />)
  await act(async () => resolve({ default: View }))
  expect(screen.getByRole('heading').textContent).toBe('现在')
  second.unmount()
  render(<Screen title="再看" />)
  expect(screen.getByRole('heading').textContent).toBe('再看')
  expect(request).toHaveBeenCalledTimes(1)
})
it('a late rejection never replaces a different page, a later visit can retry', async () => {
  let reject!: (error: Error) => void
  const View = () => <h2>完成</h2>
  const request = vi.fn(async () => ({ default: View }))
  request.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail
      }),
  )
  const Screen = onDemand(request, <p role="status">加载中</p>)
  const initial = render(<Screen />)
  expect(screen.getByRole('status').textContent).toBe('加载中')
  initial.rerender(<p>其他页面</p>)
  await act(async () => reject(new Error('离线')))
  expect(screen.getByText('其他页面')).toBeDefined()
  initial.rerender(<Screen />)
  expect(await screen.findByText('完成')).toBeDefined()
  expect(request).toHaveBeenCalledTimes(2)
})
it('the surrounding error boundary can provide a specific fallback', async () => {
  class Boundary extends Component<{ children: ReactNode }> {
    state = { failed: false }
    static getDerivedStateFromError() {
      return { failed: true }
    }
    render() {
      return this.state.failed ? <p>可查明细</p> : this.props.children
    }
  }
  const Screen = onDemand(() => Promise.reject(Error('离线')))
  const logging = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    render(
      <Boundary>
        <Screen />
      </Boundary>,
    )
    expect(await screen.findByText('可查明细')).toBeDefined()
  } finally {
    logging.mockRestore()
  }
})
