import { expect, it } from 'vitest'
import { screenshotTime, screenshotLevel } from './screenshot'

it('只采用带角色等级标签的唯一数值', () => {
  expect(screenshotLevel('名字[12345]\n等级 １３２８２９４\n先知大师3阶')).toBe(
    '1328294',
  )
  expect(screenshotLevel('角色[12345]\n第333关')).toBe('')
  expect(screenshotLevel('等级 55\nLv 54')).toBe('')
})
it('优先图片时间，保留偏移，无有效属性时使用上传时刻', () => {
  const tags = { DateTimeOriginal: '2026:12:07 20:01:04' }
  expect(screenshotTime(tags, 1000, 2000, 'Asia/Shanghai').timestamp).toBe(
    Date.parse('2026-12-07T12:01:04Z'),
  )
  expect(
    screenshotTime(
      { ...tags, OffsetTimeOriginal: '+03:00' },
      1000,
      2000,
      'Asia/Shanghai',
    ).timestamp,
  ).toBe(Date.parse('2026-12-07T17:01:04Z'))
  expect(
    screenshotTime({ ModifyDate: 'invalid' }, 1000, 2000, 'Asia/Shanghai')
      .timestamp,
  ).toBe(1000)
  expect(screenshotTime({}, 0, 2345, 'Asia/Shanghai')).toEqual({
    timestamp: 2000,
    source: '上传时间',
  })
})
