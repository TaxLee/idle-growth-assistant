import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, expect, it, vi } from 'vitest'
import {
  blank,
  type Journal,
  type Observation,
  type Slot,
  type Snapshot,
} from '../domain/model'
import { dbName, openSlot, type Store } from './store'

const slots: Slot[] = ['1', '2', '3']
const connections: Store[] = []
function connect(slot: Slot = '1') {
  const store = openSlot(slot)
  connections.push(store)
  return store
}
afterEach(async () => {
  for (const store of connections.splice(0)) store.close()
  await Promise.all(slots.map((slot) => Dexie.delete(dbName(slot))))
})

const row: Observation = {
  id: 'b',
  level: '9007199254740995',
  playerId: '0003',
  source: 'manual',
  sequence: 1,
  time: { timestamp: 60_000, precision: 'minute', timeZone: 'UTC' },
}
function append(data: Journal) {
  data.observations.push(structuredClone(row))
}

it('三档独立。错误档位的快照不能提交，读出值和回执均不共享数据库对象', async () => {
  expect(new Set(slots.map(dbName)).size).toBe(3)
  expect(() => Reflect.apply(openSlot, null, ['4'])).toThrow(/档位/)
  const a = connect(),
    b = connect('2'),
    c = connect('3')
  const initial = await a.read()
  expect(initial).toEqual({ slot: '1', revision: 0, generation: 0, data: blank() })
  await expect(b.commit(initial, append, 1000)).rejects.toThrow(/档位/)
  initial.data.settings.timeZone = 'UTC'
  const receipt = await a.commit(initial, append, 1000)
  expect(receipt).toMatchObject({ revision: 1, generation: 0, changedAt: 1000 })
  receipt.data.observations[0].level = '1'
  a.close()
  expect((await connect().read()).data).toEqual({ ...blank(), observations: [row] })
  expect((await b.read()).data).toEqual(blank())
  expect((await c.read()).data).toEqual(blank())
})

it('两个连接并发确认同一历史版本，仅一方进入变更，重试也不得重复记账', async () => {
  const a = connect(),
    b = connect(),
    before = await a.read()
  const write = vi.fn(append)
  const attempts = await Promise.allSettled([
    a.commit(before, write, 1),
    b.commit(before, write, 2),
  ])
  expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect(write).toHaveBeenCalledTimes(1)
  await expect(a.commit(before, write, 3)).rejects.toThrow(/变|更新|版本/)
  expect(write).toHaveBeenCalledTimes(1)
  expect(await a.read()).toEqual(await b.read())
  expect((await b.read()).data.observations).toEqual([row])
})

it('草稿按原值竞争，删除与空串分开。历史提交不能盖过并发输入或复活删除', async () => {
  const a = connect(),
    b = connect()
  await a.writeDraft(0, 'name', undefined, '')
  await a.writeDraft(0, 'removed', undefined, 'old')
  const before = await a.read()
  const races = await Promise.allSettled([
    a.writeDraft(0, 'name', '', '1'),
    b.writeDraft(0, 'name', '', '2'),
  ])
  expect(races.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  await expect(a.writeDraft(0, 'name', '', undefined)).rejects.toThrow(/草稿/)
  await b.writeDraft(0, 'removed', 'old', undefined)
  await b.writeDraft(0, 'fresh', undefined, '新建')
  const winner = (await b.read()).data.drafts.name
  expect(['1', '2']).toContain(winner)
  const after = await a.commit(
    before,
    (d) => {
      append(d)
      d.drafts = { ...before.data.drafts, local: '仅本页' }
    },
    123,
  )
  expect(after.data.drafts).toEqual({ name: winner, fresh: '新建', local: '仅本页' })
  expect(after.revision).toBe(1)
  expect(await b.read()).toEqual(after)
})

it('备份登记独立于历史，预览后草稿和历史任何一项变化均须重新导出', async () => {
  const a = connect(),
    b = connect()
  const saved = await a.commit(await a.read(), append, 101)
  await b.writeDraft(0, 'memo', undefined, 'abc')
  await expect(a.markBackup(saved, 102)).rejects.toThrow(/草稿/)
  expect((await a.read()).backedUpAt).toBeUndefined()
  const current = await a.read()
  await a.markBackup(current, 103)
  const marked = await a.read()
  expect(marked).toEqual({ ...current, backedUpAt: 103 })
  const next = await b.commit(
    current,
    (d) => {
      d.settings.timeZone = 'UTC'
    },
    104,
  )
  expect(next).toMatchObject({ revision: 2, changedAt: 104, backedUpAt: 103 })
  await expect(a.markBackup(current, 105)).rejects.toThrow()
  expect(await a.read()).toEqual(next)
})

it('重置需核对刚才预览的草稿，重置后拒绝旧页所有迟到写入，其他档不变', async () => {
  const a = connect(),
    stale = connect(),
    b = connect('2')
  await b.writeDraft(0, 'memo', undefined, '二档')
  const before = await a.commit(await a.read(), append, 1)
  await a.markBackup(before, 2)
  await stale.writeDraft(0, 'memo', undefined, '一档')
  await expect(a.commit(before, () => {}, 3, { reset: true })).rejects.toThrow(/草稿/)
  const preview = await a.read()
  const result = await a.commit(preview, () => {}, 4, { reset: true })
  expect(result).toMatchObject({ generation: 1, revision: 2, data: blank() })
  expect(result.backedUpAt).toBeUndefined()
  await expect(stale.writeDraft(0, 'memo', undefined, '迟到')).rejects.toThrow(/重置/)
  await expect(stale.commit(preview, append, 5)).rejects.toThrow(/重置/)
  expect(await a.read()).toEqual(result)
  expect((await b.read()).data.drafts).toEqual({ memo: '二档' })
})

it('异步回调或同步抛错使整次提交失败，任何草稿或历史更改都不得落库', async () => {
  const a = connect(),
    before = await a.read()
  await expect(
    a.commit(
      before,
      async (d) => {
        append(d)
        await Promise.resolve()
        throw Error('迟到异常')
      },
      10,
    ),
  ).rejects.toThrow(/同步/)
  await expect(
    a.commit(
      before,
      (d) => {
        d.drafts.flag = '半写'
        append(d)
        throw Error('中止确认')
      },
      11,
    ),
  ).rejects.toThrow(/中止确认/)
  expect(await a.read()).toEqual(before)
})

it('多个表已开始更新后底层写入抛错，重开后保留上次完整快照及草稿', async () => {
  const a = connect()
  await a.writeDraft(0, 'memo', undefined, '原值')
  const before = await a.commit(await a.read(), append, 1)
  const real = IDBObjectStore.prototype.put
  let calls = 0
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (++calls === 2) throw new DOMException('模拟配额耗尽', 'QuotaExceededError')
    return real.apply(this, args)
  })
  try {
    await expect(
      a.commit(
        before,
        (d) => {
          d.drafts.memo = '改动'
          d.observations[0].level = '999'
        },
        2,
      ),
    ).rejects.toThrow(/空间/)
    expect(calls).toBeGreaterThanOrEqual(2)
  } finally {
    fault.mockRestore()
  }
  a.close()
  expect(await connect().read()).toEqual(before)
})

it('从另一连接订阅历史、草稿和备份，只发布事务完成后的完整快照，取消后不再回调', async () => {
  const a = connect(),
    b = connect()
  const observed: Snapshot[] = []
  const onError = vi.fn()
  const stop = a.subscribe((snapshot) => observed.push(snapshot), onError)
  const latest = async (wanted: Snapshot) =>
    vi.waitFor(() => expect(observed.at(-1)).toEqual(wanted), { interval: 5 })
  const initial = await b.read()
  await latest(initial)
  await b.writeDraft(0, 'goal', undefined, '12')
  await latest(await b.read())
  const saved = await b.commit(
    initial,
    (d) => {
      append(d)
      d.drafts.extra = 'yes'
    },
    11,
  )
  await latest(saved)
  await b.markBackup(saved, 12)
  const marked = await b.read()
  await latest(marked)
  expect(
    observed.filter((s) => s.revision === 1).every((s) => s.data.drafts.extra === 'yes'),
  ).toBe(true)
  stop()
  const count = observed.length
  await b.commit(marked, () => {}, 13, { reset: true })
  await new Promise((resolve) => setTimeout(resolve, 15))
  expect(observed).toHaveLength(count)
  expect(onError).not.toHaveBeenCalled()
})

it('离开旧档前已接受的写入仍可完成，关闭后不会重新打开数据库', async () => {
  const a = connect(),
    before = await a.read()
  const accepted = a.commit(before, append, 10)
  a.close()
  const written = await accepted
  await expect(a.read()).rejects.toThrow(/关闭/)
  expect(await connect().read()).toEqual(written)
})

it('刚建档只有草稿，备份登记后离线重开仍可继续记第一笔', async () => {
  const a = connect()
  await a.writeDraft(0, 'entry', undefined, '刚开始')
  const first = await a.read()
  await a.markBackup(first, 10)
  const marked = await a.read()
  a.close()
  const b = connect()
  expect(await b.read()).toEqual(marked)
  expect((await b.commit(marked, append, 11)).data.observations).toEqual([row])
})

it('大档超过两批时按原数组顺序重开，中途写入失败不丢旧页，重置后不留尾页', async () => {
  const a = connect()
  const rows = Array.from({ length: 10_003 }, (_, i) => ({
    ...row,
    id: 'level-' + (10_003 - i),
    sequence: i,
  }))
  const saved = await a.commit(
    await a.read(),
    (d) => {
      d.observations = rows
      d.entries = Array.from({ length: 400 }, (_, i) => ({
        id: 'run-' + i,
        kind: 'validation',
        createdAt: i,
        payload: '{}',
      }))
      d.validationRuns = Array.from({ length: 400 }, (_, i) => ({
        id: 'legacy-' + i,
        issued: i,
      }))
    },
    1,
  )
  a.close()
  const b = connect()
  expect(await b.read()).toEqual(saved)
  const real = IDBObjectStore.prototype.put
  let pages = 0
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name === 'content' && ++pages === 2) throw Error('第二页注入错误')
    return real.apply(this, args)
  })
  try {
    await expect(
      b.commit(
        saved,
        (d) => {
          d.observations[0].level = '1'
          d.observations[4096].time.timestamp = 120_000
        },
        2,
      ),
    ).rejects.toThrow()
    expect(pages).toBeGreaterThanOrEqual(2)
  } finally {
    fault.mockRestore()
  }
  expect(await b.read()).toEqual(saved)
  await b.commit(saved, () => {}, 3, { reset: true })
  expect((await b.read()).data).toEqual(blank())
})

it('合并较新页面输入时不修改只读导入预览', async () => {
  const a = connect()
  const before = await a.read()
  const file = blank()
  file.drafts = Object.freeze({ fromFile: '原样', calculator: '载入的值' })
  await a.writeDraft(0, 'calculator', undefined, '本机新值')
  const after = await a.commit(before, (d) => Object.assign(d, file), 100)
  expect(after.data.drafts).toEqual({ fromFile: '原样', calculator: '本机新值' })
  expect(file.drafts).toEqual({ fromFile: '原样', calculator: '载入的值' })
})

it('损坏的分页使订阅明确报错，不发布假空档', async () => {
  const a = connect()
  await a.commit(await a.read(), append, 1)
  const damaged = new Dexie(dbName('1'))
  try {
    await damaged.open()
    await damaged.table('content').clear()
  } finally {
    damaged.close()
  }
  const next = vi.fn(),
    error = vi.fn()
  const stop = a.subscribe(next, error)
  await vi.waitFor(() => expect(error).toHaveBeenCalled(), { interval: 5 })
  expect(String(error.mock.calls[0][0])).toMatch(/不完整/)
  expect(next).not.toHaveBeenCalled()
  stop()
})

it('clock rollback does not move the last successful backup marker backwards', async () => {
  const store = connect()
  const before = await store.read()
  await store.markBackup(before, 10_000)
  const end = await store.read()
  await store.markBackup(end, 2_000)
  expect((await store.read()).backedUpAt).toBe(10_000)
})

it('备份只读一次完整历史，后续复核代次、修订与草稿，登记不能改变正文', async () => {
  const a = connect()
  const b = connect()
  await a.commit(await a.read(), append, 10)
  const source = await a.read()
  const all = vi.spyOn(IDBObjectStore.prototype, 'getAll')
  try {
    const check = await a.read(source)
    expect(check.data.observations).toBe(source.data.observations)
    expect((await a.read()).data.observations).toEqual([row])
    await a.markBackup(source, 11)
    await b.writeDraft(0, 'note', undefined, '12')
    const draft = await a.read(source)
    expect(draft.data.drafts.note).toBe('12')
    await expect(a.markBackup(source, 12)).rejects.toThrow(/草稿/)
    expect(
      all.mock.contexts.filter(
        (store) => store instanceof IDBObjectStore && store.name === 'content',
      ),
    ).toHaveLength(0)
    const changed = await b.commit(
      draft,
      (d) => {
        d.observations[0].level = '200'
      },
      13,
    )
    expect((await a.read(source)).data.observations[0].level).toBe('200')
    expect(changed.backedUpAt).toBe(11)
    await expect(a.markBackup(draft, 14)).rejects.toThrow(/更新/)
    const next = await b.commit(changed, () => {}, 15, { reset: true })
    await expect(a.markBackup(changed, 16)).rejects.toThrow(/重置/)
    expect(await a.read(changed)).toEqual(next)
    const separate = connect('2')
    const other = await separate.commit(
      await separate.read(),
      (d) => {
        d.settings.timeZone = 'UTC'
      },
      10,
    )
    expect((await separate.read(source)).data).toEqual(other.data)
    await expect(separate.markBackup(source, 17)).rejects.toThrow(/档位/)
    expect((await separate.read()).backedUpAt).toBeUndefined()
  } finally {
    all.mockRestore()
  }
})

it('缓存只复用未改动的记录，读出值、外部快照和保存回执都不能改写后续读取或事务', async () => {
  const store = connect()
  const saved = await store.commit(await store.read(), append, 1)
  saved.data.observations[0].time.timestamp = -1
  const first = await store.read(saved)
  expect(first.data.observations).toEqual([row])
  first.data.observations[0].time.timeZone = 'changed'
  first.data.settings.timeZone = 'UTC'
  const again = await store.read(first)
  expect(again.data.observations).toEqual([row])
  expect(again.data.settings).toEqual(blank().settings)
  const forged = { ...again, data: { ...blank(), observations: [] } }
  expect((await store.read(forged)).data.observations).toEqual([row])
  again.data.observations[0].level = '2'
  const result = await store.commit(
    again,
    (d) => {
      d.drafts.k = 'only'
    },
    2,
  )
  expect(result.data.observations).toEqual([row])
  expect(await connect().read()).toEqual(result)
})

it('同样页数时只写改动页，跨页原地改动与追加一并保留，缩短时删掉尾页', async () => {
  const store = connect()
  const first = await store.commit(
    await store.read(),
    (d) => {
      d.observations = Array.from({ length: 8_199 }, (_, i) => ({
        ...row,
        id: 'r' + i,
        sequence: i,
        time: { ...row.time, timestamp: i },
      }))
    },
    1,
  )
  const put = vi.spyOn(IDBObjectStore.prototype, 'put')
  const clear = vi.spyOn(IDBObjectStore.prototype, 'clear')
  try {
    const changed = () =>
      put.mock.calls.flatMap(([value], i) =>
        (put.mock.contexts[i] as IDBObjectStore).name === 'content'
          ? [(value as { index: number }).index]
          : [],
      )
    const second = await store.commit(first, append, 2)
    expect(changed()).toEqual([2])
    expect(
      clear.mock.contexts.some(
        (table) => table instanceof IDBObjectStore && table.name === 'content',
      ),
    ).toBe(false)
    put.mockClear()
    const third = await store.commit(
      second,
      (d) => {
        d.observations[4095].time.timestamp = 9_000
        d.observations[4096].note = '下一页'
      },
      3,
    )
    expect(changed()).toEqual([0, 1])
    expect((await connect().read()).data.observations.slice(4095, 4097)).toEqual(
      third.data.observations.slice(4095, 4097),
    )
    const last = await store.commit(
      third,
      (d) => {
        d.observations.length = 4096
      },
      4,
    )
    expect((await connect().read()).data.observations).toEqual(last.data.observations)
  } finally {
    put.mockRestore()
    clear.mockRestore()
  }
})

it('录入复用旧凭据但不允许改动，回执可单独编辑，通用事务仍能明确修订', async () => {
  const store = connect()
  const proof = { origin: 'b', inputs: [['b', 0, 60000]] }
  const first = await store.commit(
    await store.read(),
    (data) => {
      append(data)
      data.validationRuns.push(proof)
      data.planTrials.push({ id: 'plan' })
      data.forecastChecks.push({ id: 'check' })
    },
    1,
  )
  const options = { readonlyEvidence: true }
  await expect(
    store.commit(
      first,
      (d) => {
        d.observations[0].level = '10'
        const run = d.validationRuns[0] as typeof proof
        run.inputs[0][1] = 1
      },
      2,
      options,
    ),
  ).rejects.toThrow()
  await expect(
    store.commit(
      first,
      (d) => {
        d.forecastChecks = []
      },
      2,
      options,
    ),
  ).rejects.toThrow()
  await expect(
    store.commit(
      first,
      (d) => {
        d.planTrials.pop()
      },
      2,
      options,
    ),
  ).rejects.toThrow()
  expect(await store.read()).toEqual(first)
  const second = await store.commit(
    first,
    (d) => {
      Object.assign(d, { ...d })
      d.observations[0].level = '20'
    },
    2,
    options,
  )
  const receipt = second.data.validationRuns[0] as typeof proof
  receipt.inputs[0][1] = 123
  expect((await store.read()).data.validationRuns).toEqual([proof])
  expect((await connect().read()).data.validationRuns).toEqual([proof])
  const third = await store.commit(
    second,
    (d) => {
      const run = d.validationRuns[0] as typeof proof
      run.inputs[0][1] = 3
    },
    3,
  )
  expect((await connect().read()).data.validationRuns).toEqual(third.data.validationRuns)
  expect(third.data.validationRuns).toEqual([{ ...proof, inputs: [['b', 3, 60000]] }])
})

it('同版同页数的底层表更改也会使缓存失效，订阅草稿时复用的历史不能被改写', async () => {
  const store = connect()
  const first = await store.commit(await store.read(), append, 1)
  const observed: Snapshot[] = []
  const error = vi.fn()
  const stop = store.subscribe((value) => observed.push(value), error)
  const other = new Dexie(dbName('1'))
  try {
    await vi.waitFor(() => expect(observed.at(-1)).toEqual(first), { interval: 5 })
    const records = observed[0].data.observations
    expect(Object.isFrozen(records[0].time)).toBe(true)
    await store.writeDraft(0, 'k', undefined, 'note')
    await vi.waitFor(() => expect(observed.at(-1)?.data.drafts.k).toBe('note'), { interval: 5 })
    expect(observed.at(-1)?.data.observations).toBe(records)
    await other.open()
    const content = other.table('content')
    const page = await content.get(0)
    page.body.observations[0].level = '123'
    await content.put(page)
    expect((await store.read()).data.observations[0].level).toBe('123')
    await vi.waitFor(() => expect(observed.at(-1)?.data.observations[0].level).toBe('123'), {
      interval: 5,
    })
    page.count = 2
    await content.put(page)
    await expect(store.read()).rejects.toThrow(/不完整/)
    await vi.waitFor(() => expect(error).toHaveBeenCalled(), { interval: 5 })
  } finally {
    stop()
    other.close()
  }
})

it('跨越分页上限后可重开，删尾页后登记失败仍能在本页及重开后读回全部凭据', async () => {
  const store = connect()
  const before = await store.commit(
    await store.read(),
    (d) => {
      d.validationRuns = Array.from({ length: 128 }, (_, i) => ({ id: 'run' + i }))
    },
    1,
  )
  const full = await store.commit(
    before,
    (d) => {
      d.validationRuns.push({ id: 'tail' })
    },
    2,
  )
  expect(await connect().read()).toEqual(full)
  const real = IDBObjectStore.prototype.put
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name === 'control') throw Error('登记失败')
    return real.apply(this, args)
  })
  try {
    await expect(
      store.commit(
        full,
        (d) => {
          d.validationRuns.pop()
        },
        3,
      ),
    ).rejects.toThrow()
  } finally {
    fault.mockRestore()
  }
  expect(await store.read()).toEqual(full)
  expect(await connect().read()).toEqual(full)
})

it('只读预览复用受保护的证据，复核时草稿和另一标签的修改仍可见', async () => {
  const first = connect(),
    second = connect()
  const saved = await first.commit(
    await first.read(),
    (data) => {
      append(data)
      data.validationRuns.push({ id: 'test', inputs: [['b', 0, null]] })
    },
    1,
  )
  const a = await first.read(undefined, 'readonly')
  await second.writeDraft(saved.generation, 'goal', undefined, '123')
  const b = await first.read(a, 'readonly')
  expect(a.data.validationRuns).toBe(b.data.validationRuns)
  expect(Object.isFrozen(b.data.validationRuns[0])).toBe(true)
  expect(b.data.drafts.goal).toBe('123')
  expect(a.data.drafts.goal).toBeUndefined()
  expect(() => {
    a.data.observations[0].level = '234'
  }).toThrow()
  const own = await first.read()
  own.data.observations[0].level = '789'
  expect(a.data.observations[0].level).toBe(row.level)
  await second.commit(
    await second.read(),
    (data) => {
      data.observations[0].level = '111'
    },
    2,
  )
  const current = await first.read(b, 'readonly')
  expect(current.revision).toBeGreaterThan(b.revision)
  expect(current.data.observations[0].level).toBe('111')
  expect(a.data.observations[0].level).toBe(row.level)
})

it('多页旧凭据逐页写入同一事务，中途失败不会留下新页、代次或草稿', async () => {
  const a = connect()
  const saved = await a.commit(
    await a.read(),
    (d) => {
      append(d)
      d.drafts.note = '保留'
    },
    1,
  )
  const b = connect()
  const versions = Array.from({ length: 267 }, (_, i) => ({
    id: 'signed-' + i,
    inputs: Array.from({ length: i + 1 }, (_, j) => ['r' + j, 0, 100 + j]),
  }))
  const restore = (d: Journal) => {
    d.validationRuns = versions
    d.drafts.note = '替换'
  }
  const real = IDBObjectStore.prototype.put
  let written = 0,
    issued = 0,
    overlap = false
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name !== 'content') return real.apply(this, args)
    if (written !== issued) overlap = true
    if (++issued === 3) throw Error('末页错误')
    const request = real.apply(this, args)
    request.addEventListener(
      'success',
      () => {
        written++
      },
      { once: true },
    )
    return request
  })
  try {
    await expect(a.commit(saved, restore, 2, { restore: true })).rejects.toThrow()
  } finally {
    fault.mockRestore()
  }
  expect(issued).toBe(3)
  expect(await a.read()).toEqual(saved)
  expect(await b.read(undefined, 'readonly')).toEqual(saved)
  expect(overlap).toBe(false)
  expect(written).toBe(2)
  const finished = await a.commit(saved, restore, 3, { restore: true })
  const live = await connect().read(undefined, 'readonly')
  expect(live).toEqual(finished)
  expect(live.data.validationRuns).toEqual(versions)
  const readonly = live.data.validationRuns as typeof versions
  expect(() => {
    readonly[129].inputs[0][1] = 1
  }).toThrow()
  const own = (await b.read()).data.validationRuns as typeof versions
  own[129].inputs[0][1] = 1
  expect(own[130].inputs[0][1]).toBe(0)
  expect((await b.read()).data.validationRuns).toEqual(versions)
})

it('提交回调刚结束就改变传入的可变引用，已提交的每页仍取同一时刻的值', async () => {
  const store = connect()
  const rows = Array.from({ length: 257 }, (_, i) => ({
    id: String(i),
    inputs: [['a', 7, 1]],
  }))
  // A shallow freeze does not make the nested inputs safe across awaits.
  Object.freeze(rows)
  const result = await store.commit(
    await store.read(),
    (data) => {
      data.validationRuns = rows
      queueMicrotask(() => {
        for (const row of rows) row.inputs[0][1] = 9
      })
    },
    2,
    { reset: true },
  )
  expect(rows[0].inputs[0][1]).toBe(9)
  const stored = (await connect().read()).data.validationRuns as typeof rows
  expect([0, 128, 256].map((i) => stored[i].inputs[0][1])).toEqual([7, 7, 7])
  expect((result.data.validationRuns as typeof rows)[256].inputs[0][1]).toBe(7)
})

it('只认本档最近一次成功恢复的来源代次，重置和迟到的旧写入不能沿用', async () => {
  const a = connect(),
    b = connect()
  const before = await a.read()
  const restored = await b.commit(before, append, 3, { restore: true })
  expect(restored).toMatchObject({ generation: 1, restoredFrom: 0 })
  await expect(a.writeDraft(0, 'calculator', undefined, '旧')).rejects.toThrow()
  const after = await a.commit(restored, () => {}, 4)
  expect(after.restoredFrom).toBe(0)
  expect(await a.canReview(1)).toBe(true)
  const reset = await b.commit(after, () => {}, 5, { reset: true })
  expect(reset.restoredFrom).toBeUndefined()
  expect(await a.canReview(1)).toBe(false)
  expect(await a.canReview(2)).toBe(false)
  expect(reset.data).toEqual(blank())
  const rerun = await b.commit(reset, append, 6, { restore: true })
  expect(rerun).toMatchObject({ generation: 3, restoredFrom: 2 })
  expect(await a.read()).toEqual(rerun)
})
