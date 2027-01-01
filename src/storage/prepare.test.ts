import { expect, it } from 'vitest'
import { blank } from '../domain/model'
import { isStaged, stageRestore } from './prepare'

function dense() {
  const data = blank()
  const runs = Array.from({ length: 380 }, (_, i) => ({
    id: String(i),
    inputs: Array.from({ length: i + 1 }, (_, j) => ['row-' + j, 0, 100 + j]),
  }))
  data.validationRuns = runs
  return { data, runs }
}

it('只接收完整准备的预览，浅冻结、临时替换字段和取消的预览都不能用于分批传输', async () => {
  const { data, runs } = dense()
  Object.freeze(runs)
  expect(isStaged(data)).toBe(false)
  const cancel = new AbortController()
  const preparing = stageRestore(data, cancel.signal)
  cancel.abort()
  await expect(preparing).rejects.toMatchObject({ name: 'AbortError' })
  expect(isStaged(data)).toBe(false)
  await stageRestore(data, new AbortController().signal)
  expect(isStaged(data)).toBe(true)
  expect(() => {
    runs.at(-1)!.inputs[0][1] = 100
  }).toThrow()
  expect(isStaged({ ...data, validationRuns: data.validationRuns.slice() })).toBe(false)
  expect(isStaged({ ...data, observations: [] })).toBe(false)
})

it('普通小档保留原先的可变输入，无法完整保护的内容停止在写入前', async () => {
  const controller = new AbortController()
  const small = blank()
  await stageRestore(small, controller.signal)
  small.validationRuns.push({})
  expect(isStaged(small)).toBe(false)
  const { data } = dense()
  data.validationRuns[0] = { extra: new Date(0) }
  await expect(stageRestore(data, controller.signal)).rejects.toThrow(/停止恢复/)
  expect(isStaged(data)).toBe(false)
})
