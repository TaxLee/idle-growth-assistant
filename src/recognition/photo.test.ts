import { describe, expect, it } from 'vitest'
import { checkSelection, inspectBattle, photoTime } from './photo'

const modified = Date.parse('2026-12-15T07:08:09.876Z')
const chosen = modified + 111_000
const zone = 'Asia/Shanghai'

describe('原始时刻', () => {
  it('优先拍摄时间，再用创建时间，严格采用显式偏移或指定的档位时区', () => {
    const tags = { DateTimeOriginal: '2026:12:07 21:01:05', CreateDate: '2026:12:07 22:00:00' }
    expect(photoTime(tags, modified, chosen, zone)).toMatchObject({
      time: {
        timestamp: Date.parse('2026-12-07T13:01:05Z'),
        precision: 'second',
        timeZone: zone,
      },
      timeSource: 'embedded',
    })
    expect(
      photoTime({ ...tags, OffsetTimeOriginal: '+03:00' }, modified, chosen, zone).time
        .timestamp,
    ).toBe(Date.parse('2026-12-07T18:01:05Z'))
    expect(
      photoTime(
        { ...tags, DateTimeOriginal: '2026:02:30 14:00:00', OffsetTimeDigitized: '-04:00' },
        modified,
        chosen,
        zone,
      ).time.timestamp,
    ).toBe(Date.parse('2026-12-08T02:00:00Z'))
    expect(
      photoTime({ CreateDate: '2026-12-07T11:00:00Z' }, modified, chosen, 'America/New_York')
        .time.timestamp,
    ).toBe(Date.parse('2026-12-07T11:00:00Z'))
  })

  it('夏令时重叠、非法偏移与缺失元数据回退到修改或选图时刻，精确到秒', () => {
    const fold = { DateTimeOriginal: '2026:11:01 01:30:00' }
    expect(photoTime(fold, modified, chosen, 'America/New_York').timeSource).toBe('modified')
    expect(
      photoTime({ ...fold, OffsetTimeOriginal: '+90:00' }, modified, chosen, zone).time
        .timestamp,
    ).toBe(modified - 876)
    expect(
      photoTime({ ModifyDate: '2026:12:15 11:11:11' }, modified, chosen, zone),
    ).toMatchObject({
      timeSource: 'imageModified',
      time: { timestamp: Date.parse('2026-12-15T03:11:11Z') },
    })
    expect(photoTime(undefined, 0, chosen, zone)).toMatchObject({
      time: { timestamp: chosen - 876 },
      timeSource: 'selected',
    })
    expect(photoTime({ DateTimeOriginal: false }, Number.NaN, chosen, zone).timeSource).toBe(
      'selected',
    )
  })

  it('逐字节读取真实 EXIF 目录，不把日期转为机器时间，也不信文件名', async () => {
    // JPEG APP1, little-endian TIFF, EXIF IFD with one DateTimeOriginal tag.
    const header = Buffer.from(
      'ffd8ffe1004845786966000049492a0008000000010069870400010000001a00000000000000010003900200140000002c00000000000000',
      'hex',
    )
    const photo = new File(
      [header, '2026:12:08 22:44:51\0', new Uint8Array([255, 217])],
      '战斗\n测试 1.jpeg',
      { type: 'image/jpeg', lastModified: modified },
    )
    const result = await inspectBattle(photo, chosen, zone)
    expect(result.time.timestamp).toBe(Date.parse('2026-12-08T14:44:51Z'))
    expect(result.timeSource).toBe('embedded')
    expect(result.digest).toMatch(/^[a-f0-9]{64}$/)
    expect(result.header).toContain('战斗 测试 1.jpeg')
    expect(result.header).toContain('2026-12-08 22:44:51')
    expect(result.header).toContain(zone)
  })
})

it('一次只读一张战斗图，属性截图可合选，空图与非图片不交给识别引擎', () => {
  const png = new File(['x'], 'A.PNG')
  const jpeg = new File(['y'], 'B', { type: 'image/jpeg' })
  expect(() => checkSelection('attributes', [png, jpeg])).not.toThrow()
  expect(() => checkSelection('battle', [png, jpeg])).toThrow(/一张/)
  expect(() => checkSelection('battle', [])).toThrow(/选择/)
  expect(() => checkSelection('battle', [new File([], 'empty.png')])).toThrow(/空/)
  expect(() =>
    checkSelection('battle', [new File(['abc'], '错.png', { type: 'text/html' })]),
  ).toThrow(/PNG/)
})

it('显式时区加毫秒的创建时间按整秒保留，不让非法标签遮挡可用时间', () => {
  const result = photoTime(
    { DateTimeOriginal: '错', CreateDate: '2026-12-07T11:00:00.456-03:00' },
    modified,
    chosen,
    zone,
  )
  expect(result).toMatchObject({
    timeSource: 'embedded',
    time: { timestamp: Date.parse('2026-12-07T14:00:00Z') },
  })
})

it.each(['battle', 'attributes'] as const)('%s 每张截图可完整使用 32 MiB 上限', (kind) => {
  const file = new File(['x'], 'a.png')
  const check = (size: number) => {
    Object.defineProperty(file, 'size', { value: size, configurable: true })
    checkSelection(kind, [file])
  }
  expect(() => check(32 * 1024 * 1024)).not.toThrow()
  expect(() => check(32 * 1024 * 1024 + 1)).toThrow(/32 MB/)
})
