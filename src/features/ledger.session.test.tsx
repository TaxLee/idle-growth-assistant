// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, expect, it } from 'vitest'
import { Session } from '../app/context'
import { commitFacts } from '../app/transaction'
import { openSlot } from '../storage/store'
import { combine, decodeBackup, encodeBackup } from '../domain/archive'
import { ledger } from '../domain/ledger'
import { parseInstant } from '../domain/time'
import Ledger from './ledger'

function At() {
  const { search } = useLocation()
  return <Ledger editId={new URLSearchParams(search).get('edit') ?? undefined} />
}
afterEach(() => {
  cleanup()
})

it('同一存档一次保存交易与两端余额、清理专属草稿，修订可回读，失败整笔回滚', async () => {
  const original = openSlot('1')
  const separate = openSlot('2')
  try {
    const amount = '90071992547409930000001'
    render(
      <MemoryRouter initialEntries={['/records?transaction=rebirth#ledger']}>
        <Session tutorial={() => {}}>
          <At />
        </Session>
      </MemoryRouter>,
    )
    const enter = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    await screen.findByLabelText('实际到账')
    enter('实际到账', amount)
    enter('结算前余额', '0')
    enter('结算后余额', amount)
    enter('转生前等级', '9000001')
    fireEvent.click(screen.getByRole('button', { name: '保存转生' }))
    await screen.findByText('转生记录已保存。')
    const saved = await original.read()
    expect(saved.revision).toBe(1)
    expect(saved.data.events).toHaveLength(1)
    expect(saved.data.balances).toHaveLength(2)
    expect(saved.data.drafts).toEqual({})
    const owner = saved.data.events[0].id
    expect(ledger(saved.data, saved.changedAt!).balance).toBe(BigInt(amount))
    fireEvent.click(screen.getByRole('link', { name: '核对与修正' }))
    await screen.findByLabelText('实际到账')
    enter('结算后余额', '')
    enter('实际到账', '9')
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await screen.findByText('交易记录已修正。')
    const corrected = await original.read()
    expect(corrected.revision).toBe(2)
    expect(corrected.data.drafts).toEqual({})
    expect(ledger(corrected.data, corrected.changedAt!).balance).toEqual(9n)
    const restored = await decodeBackup(encodeBackup(corrected.data))
    const exchange = await decodeBackup(encodeBackup(corrected.data, true))
    expect(exchange.events).toEqual(restored.events)
    expect(exchange.balances).toEqual(restored.balances)
    expect(combine(restored, exchange, 'merge').added).toBe(0)
    expect(restored.events[0]).toMatchObject({
      id: owner,
      actualSettledPowerRaw: '9',
      revisions: [{ row: { actualSettledPowerRaw: amount } }],
    })
    expect(
      restored.balances
        .find((b) => b.phase === 'afterSettlement')
        ?.versions.map((v) => v.powerRaw),
    ).toEqual([amount, null])
    await expect(
      commitFacts(
        original,
        corrected,
        [
          {
            type: 'put',
            fact: {
              id: 'purchase',
              time: parseInstant('2026-12-10T13:00'),
              sequence: 0,
              source: 'manual',
              type: 'upgrade',
              upgradeName: '攻击',
            },
          },
          { type: 'balance', eventId: 'purchase', phase: 'beforeSettlement', powerRaw: '0' },
        ],
        Date.now(),
      ),
    ).rejects.toThrow(/余额/)
    expect(await original.read()).toEqual(corrected)
    expect((await separate.read()).data.events).toHaveLength(0)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  } finally {
    original.close()
    separate.close()
  }
})
