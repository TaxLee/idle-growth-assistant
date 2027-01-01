import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/level_history_2026.txt?raw'
import {
  parseSourceReadings,
  parseText,
  replayLegacyTxtSource,
  toCsv,
  toTxt,
  toUtcCsv,
} from './text'

const zone = 'Asia/Shanghai'
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

describe('与 2026-12-29.2 的导入记录互认', () => {
  it('逐字段对照真实文件，回放到 12 月 8 日和完整末笔', async () => {
    const { rows, issues, source, duplicates } = await parseText(
      fixture,
      'txt',
      zone,
      '实录.txt',
    )
    expect(source).toEqual({
      id: '6d144a2fe4d3797d272115297534227a22542bc808ca2f45d9a8fcb38f7f0e0f',
      format: 'txt',
      timeZone: zone,
      fileName: '实录.txt',
      rawText: fixture,
    })
    expect(issues).toEqual([])
    expect(duplicates).toBe(0)
    expect(rows).toHaveLength(341)
    const byLine = parseSourceReadings(source)
    expect(byLine.size).toBe(rows.length)
    for (const row of rows) {
      expect(byLine.get(row.sourceLine!)).toEqual({ time: row.time, level: row.level })
    }
    expect(rows[0]).toMatchObject({ level: '1', sourceLine: 813 })
    expect(rows.at(-1)).toMatchObject({ level: '14281142', sourceLine: 6 })
    const through = rows.filter((row) => row.time.timestamp <= Date.UTC(2026, 11, 8, 2, 2))
    expect(through).toHaveLength(335)
    expect(through.at(-1)?.level).toBe('12904900')
    expect(through.filter((row) => row.level === '1')).toHaveLength(17)
    expect(rows.filter((row) => row.sequence === 4).map((row) => row.sourceLine)).toEqual([
      531, 402,
    ])

    // Frozen from the reference importer, independent of object property order.
    const original = rows.map((r) => [
      r.id,
      r.sourceFileId,
      r.sourceLine,
      r.level,
      r.sequence,
      r.time.precision,
      r.time.timestamp,
      r.time.timeZone,
      r.source,
      r.note,
    ])
    expect(sha(JSON.stringify(original))).toBe(
      'a6d619d9a7a9cf62ec7661000a052300cf7011cf03d693867516aa0a162485bb',
    )

    const files = [
      ['txt', toTxt(rows), '4ecc33c880bddfc28a17e4b0d2a5d96936809b22cf4e9e813e414026db0aa1e2'],
      ['csv', toCsv(rows), '046253ebbad71095bffce55320935f0e4ed6a9b93f472a557d5ab0d4e1eccc18'],
    ] as const
    for (const [format, text, digest] of files) {
      expect(sha(text)).toBe(digest)
      const replay = await parseText(text, format, zone)
      expect(replay.issues).toEqual([])
      expect(replay.rows.map((row) => row.id)).toEqual(rows.map((row) => row.id))
    }
  })

  it('只合并同刻相邻相同读数，在原文顶部追加记录不改旧编号', async () => {
    const raw =
      '\uFEFF我的等级记录\r\n2026.07.19\r\n10:04 1\r\n10:04 7,320级\r\n10:04 01\r\n11:04 2\r\n10:04 1'
    const original = await parseText(raw, 'txt', zone)
    expect(original.source.id).toBe(
      '5c034b66d003d99530c4259651a0877793012f19965057ae14643f01b81c12e2',
    )
    expect(original.duplicates).toBe(1)
    expect(original.rows.map((r) => [r.level, r.sourceLine, r.sequence])).toEqual([
      ['1', 3, 2],
      ['7320', 4, 4],
      ['1', 5, 6],
      ['2', 6, 2],
    ])
    expect(original.rows[2].id).toBe(
      'import:1784426640000:37ec68c809b94de73a6bace5352c8a98434ca8a7ef1829f92ab147980bc22dfd:2',
    )
    expect((await parseText(raw, 'txt', zone, '重命名.txt')).source.id).toBe(original.source.id)
    const more = await parseText(
      raw.replace('2026.07.19', '2026.08.01\n10:00 5\n\n2026.07.19'),
      'txt',
      zone,
    )
    expect(more.source.id).not.toBe(original.source.id)
    expect(more.rows.slice(0, 4).map((r) => r.id)).toEqual(original.rows.map((r) => r.id))
    expect(more.rows[0].sourceLine).toBe(6)
    expect(original.rows[0]).not.toHaveProperty('firstKnownAt')
  })

  it('坏日期停用旧日期，旧档验证可单独回放当时的误归日', async () => {
    const text = '2026.12.01\n10:00 1\n2026 年 12 月 02 日\n10:12 5\n2026.12.03\n10:00 9'
    const current = await parseText(text, 'txt', zone)
    expect(current.rows.map((r) => r.level)).toEqual(['1', '9'])
    expect(current.issues.map((i) => [i.line, i.raw])).toEqual([
      [3, '2026 年 12 月 02 日'],
      [4, '10:12 5'],
    ])
    expect(current.issues[0].reason).toContain('日期')
    const replay = await replayLegacyTxtSource(current.source)
    expect(parseSourceReadings(current.source).has(4)).toBe(false)
    expect(parseSourceReadings(current.source, true).get(4)).toEqual({
      time: replay.rows[1].time,
      level: '5',
    })
    expect(replay.rows[1]).toMatchObject({
      sourceLine: 4,
      level: '5',
      id: 'import:1796091120000:85664202763879db305ba69e7e909464a31138a96912bec0883bcbe9a201a751:0',
    })
    expect(replay.source).toEqual(current.source)
    await expect(replayLegacyTxtSource({ ...current.source, format: 'csv' })).rejects.toThrow(
      /TXT/,
    )
  })
})

describe('文件中的错误和原文', () => {
  it('同步核验只按原文定位有效首行，跳过重复行、多行备注续行和错误行', () => {
    const source = {
      format: 'csv' as const,
      id: '尚未核对摘要',
      timeZone: zone,
      rawText:
        'date,time,level,note\r\n2026-08-04,08:00,5,"甲\r\n乙"\r\n坏行\r\n2026-08-04,08:00,5,"甲\r\n乙"\r\n2026-08-04,08:00,1,',
    }
    const readings = parseSourceReadings(source)
    expect([...readings.keys()]).toEqual([2, 7])
    const time = { timestamp: Date.UTC(2026, 7, 4), timeZone: zone, precision: 'minute' }
    expect(readings.get(2)).toEqual({ time, level: '5', note: '甲\r\n乙' })
    expect(readings.get(7)).toEqual({ time, level: '1' })
    expect(() => parseSourceReadings(source, true)).toThrow(/TXT/)
  })

  it('仅首个非空行可用中文记录标题，中间的说明仍需核对', async () => {
    const p = await parseText(
      '\n\n等级记录表\n2026.11.01\n12:00 1\n记录备注\n13:00 5',
      'txt',
      zone,
    )
    expect(p.rows.map((r) => r.sourceLine)).toEqual([5, 7])
    expect(p.issues).toMatchObject([{ line: 6, raw: '记录备注' }])
  })

  it('旧文件不接受手填专用的格式，避免重放时改变同刻记录的编号', async () => {
    const p = await parseText(
      '2026.11.01\n12:00 1\n12:00 ２\n12:00 １，０００\n12:00:00.000 8\n12:00+0800 9',
      'txt',
      zone,
    )
    expect(p.rows.map((r) => r.level)).toEqual(['1'])
    expect(p.issues.map((i) => i.line)).toEqual([3, 4, 5, 6])
  })

  it('保留 CR 行号与错误原文，日期无效后等到下一日期，不推测备注中的日期', async () => {
    const raw = [
      '12:00 5',
      '2026-02-28',
      '12:00 1',
      ' # 2026年3月1日 ',
      '12:30 01,002 级',
      '2026.02.29',
      '14:00 3',
      '2026．03．01',
      '14:00 4',
      '2026.03.02',
      '24:00 6',
      '11:07 0',
      '11:08 1,23',
      '12:00 -3',
      '13:00 5',
    ].join('\r')
    const p = await parseText(raw, 'txt', zone)
    expect(p.source.rawText).toBe(raw)
    expect(p.issues.map((i) => i.line)).toEqual([1, 4, 6, 7, 8, 9, 11, 12, 13, 14])
    expect(p.issues[1].raw).toBe(' # 2026年3月1日 ')
    expect(p.rows.map((r) => r.level)).toEqual(['1', '1002', '5'])
  })

  it('多行字段保留原换行、空格和引号，按首个物理行号定位', async () => {
    const raw =
      '\ufeffnote,level,timestamp\r\n"空格, \r\n""保留""","9,007,199,254,740,993级",2026-09-18T03:10:09Z\r\n坏,1,bad\r\n ,2,2026.09.18 20:17'
    const p = await parseText(raw, 'csv', zone)
    expect(p.source.id).toBe('f6f73a254b483dbce1c4ce3a8d1680ecf6ac396283c53fca3ac731916a788039')
    expect(p.rows).toMatchObject([
      {
        sourceLine: 2,
        level: '9007199254740993',
        time: { precision: 'second' },
        source: 'csv_import',
        note: '空格, \r\n"保留"',
        id: 'import:1789701009000:9d6309d82fca884b1514a52928624afad00dc889c43d035219ed96b30387f0e5:0',
      },
      { sourceLine: 5, level: '2', note: ' ' },
    ])
    expect(p.issues).toMatchObject([{ line: 4, raw: '坏,1,bad' }])
    const replay = await parseText(toCsv(p.rows), 'csv', zone)
    expect(replay.rows.map((r) => r.id)).toEqual(p.rows.map((r) => r.id))
  })

  it.each([
    'timestamp,level,level',
    'date,time,level,备注',
    'level,note',
    'observedAt,date,time,level',
    'timestamp,observedAt,level',
  ])('拒绝无效表头 %s', async (header) => {
    const p = await parseText('\n' + header + '\n2026-10-10,12:10,8', 'csv', zone)
    expect(p.rows).toEqual([])
    expect(p.issues).toMatchObject([
      { line: 2, raw: header, reason: expect.stringContaining('表头') },
    ])
  })

  it('列数不符、引号错位或未闭合时提示起始行，保留下一条可读的记录', async () => {
    const csv =
      'observedAt,level\r2026-11-01T12:00,"1"x\r2026-11-01 12:02,3,4\r2026-11-01 12:02,3\r2026-11-01 12:03,"4\n5'
    const p = await parseText(csv, 'csv', zone)
    expect(p.rows.map((r) => r.level)).toEqual(['3'])
    expect(p.issues.map((i) => i.line)).toEqual([2, 3, 5])
    expect(p.issues[2].raw).toBe('2026-11-01 12:03,"4\n5')
  })

  it('同一毫秒但备注或精度不同仍分别保留', async () => {
    const p = await parseText(
      'date,time,level,note\n2026-09-01,10:00,1,\n2026-09-01,10:00:00,1,\n2026-09-01,10:00:00,1,甲\n2026-09-01,10:00:00,1,甲',
      'csv',
      zone,
    )
    expect(p.rows.map((r) => [r.time.precision, r.note, r.sequence])).toEqual([
      ['minute', undefined, 2],
      ['second', undefined, 4],
      ['second', '甲', 6],
    ])
    expect(p.duplicates).toBe(1)
  })
})

describe('等级模板', () => {
  it('回拨时的两次读数使用各自的偏移，跳时和未指定偏移的回拨不能默选', async () => {
    const ny = 'America/New_York'
    const p = await parseText(
      '2026.03.08\n02:00 1\n2026.11.01\n01:15 2\n01:15-04:00 3\n01:15-05:00 4\n04:21:13Z 5',
      'txt',
      ny,
    )
    expect(p.issues.map((i) => i.line)).toEqual([2, 4])
    expect(toTxt(p.rows, ny)).toBe('2026.11.01\n00:21:13 5\n01:15-04:00 3\n01:15-05:00 4\n')
    const replay = await parseText(toCsv(p.rows, ny), 'csv', ny)
    expect(replay.rows.map((r) => r.id)).toEqual(p.rows.map((r) => r.id))
    expect(toUtcCsv(p.rows)).toBe(
      'observedAt,level,note\r\n2026-11-01T04:21:13Z,5,""\r\n2026-11-01T05:15Z,3,""\r\n2026-11-01T06:15Z,4,""',
    )
  })

  it('给公式样的备注加单引号，第一行日期按导出时区换日', async () => {
    const p = await parseText('2026.10.01\n01:00 50\n01:15 52', 'txt', zone)
    p.rows[0].note = '=1+1'
    p.rows[1].note = '@SUM(1,2)'
    expect(toCsv(p.rows, 'UTC')).toBe(
      'date,time,level,note\r\n2026-09-30,17:00,50,\'=1+1\r\n2026-09-30,17:15,52,"\'@SUM(1,2)"\r\n',
    )
    expect(toUtcCsv(p.rows)).toContain(',"\'=1+1"')
    expect(p.rows[0].note).toBe('=1+1')
  })

  it('未知时区拒绝解析或导出，即使文件中没有数据', async () => {
    await expect(parseText('', 'txt', 'bad-zone')).rejects.toThrow(/时区/)
    expect(() => toCsv([], 'bad-zone')).toThrow(/时区/)
    expect(() => toTxt([], 'bad-zone')).toThrow(/时区/)
  })
})

it.each([
  '12月2日',
  '12.02',
  '20261202',
  '2026 12 02',
  '１２／０２',
  '2026年12月',
  '12-2',
  '12 02',
  '2026122',
  '十二月二日',
  '2026·12·02',
])('疑似日期标题 %s 后必须重新提供有效日期', async (heading) => {
  const raw = '2026.12.01\n10:00 10\n' + heading + '\n11:00 20\n2026.12.03\n10:00 30'
  const parsed = await parseText(raw, 'txt', zone)
  expect(parsed.rows.map((r) => r.level)).toEqual(['10', '30'])
  expect(parsed.issues.map((i) => i.line)).toEqual([3, 4])
  expect(parsed.issues[0].reason).toContain('日期')
  expect(parseSourceReadings(parsed.source).has(4)).toBe(false)
  expect(parsed.source.rawText).toBe(raw)
})
