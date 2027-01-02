import { describe, expect, it } from 'vitest'
import { plan, parse, reviewedAttributes, type Region, type Result } from './index'
import { mask, raster } from './raster'

function block(id: Region['id'], text: string, image = 0): Result {
  const region = plan(id === 'panel' ? 'attributes' : 'battle', 1206, 2622).find(
    (r) => r.id === id,
  )
  if (!region) throw Error('未找到测试分区')
  return { region, text, confidence: 95, image, name: '面板' + (image + 1) + '.png' }
}
const line = (text: string, x: number, y: number, height = 26) => ({
  text,
  bbox: { x0: x, x1: x + 96, y0: y, y1: y + height },
})

describe('战斗区域各自提供证据', () => {
  it('角色卡和横幅不采用中央升级动画或关卡数字作等级', () => {
    const card = '星 河 [００１２３４５６]\n等 级 １３,２８２,８９４\n神之奥术掌握者10阶31%'
    const result = parse('battle', [
      block('card', card),
      block('rate', '62.54 C C / 分钟'),
      block('stage', '[遗忘 次元]第 208999 层 - 异能 Ⅴ'),
      block('correction', '健康加成 102.00%\n经验修正 1,549,444%\n攻击之力 91.36%'),
    ])
    expect(result.text).toContain(card)
    expect(result.level).toBe('13282894')
    expect(result.reading).toEqual({ experiencePerMinute: '62.54', experienceUnit: 'CC' })
    expect(result.battle).toEqual({
      playerId: '00123456',
      playerName: '星河',
      observedRealm: '遗忘次元 · 异能 V',
      stageFloor: '208999',
      experienceCorrectionPercent: '1549444',
    })
  })
  it.each([
    ['92.62M/分钟', '92.62', 'M'],
    ['经验 0/分钟', '0', '原始经验'],
    ['１,２３４．５６ Ｂ／分钟', '1234.56', 'B'],
  ])('从 %s 读取经验与单位', (text, value, unit) => {
    expect(parse('battle', [block('rate', text)]).reading).toEqual({
      experiencePerMinute: value,
      experienceUnit: unit,
    })
  })
  it.each(['2.5ZZ/分钟', '1,22M/分钟', '20M/小时', '5.00%', '2M\n4M', ''])(
    '不猜测无法确认的经验 %s',
    (text) => {
      expect(parse('battle', [block('rate', text)]).reading).toBeUndefined()
    },
  )
  it('同区域数值冲突或证据为空时留给玩家核对', () => {
    const partial = parse('battle', [
      block('card', '甲[001]\n乙[002]\n等级108\nLv. 109'),
      block('stage', '[停滞次元]第70999层'),
    ])
    expect(partial.level).toBeUndefined()
    expect(partial.battle).toEqual({ observedRealm: '停滞次元', stageFloor: '70999' })
    expect(partial.warnings.length).toBeGreaterThan(0)
    for (const text of [
      '等级0',
      '等级-20',
      '等级12.5',
      '职业 2阶 [223]',
      '第20关',
      '等级1,22',
    ]) {
      expect(parse('battle', [block('card', text)]).level).toBeUndefined()
    }
  })
  it('经验修正仅匹配同一行的百分数，不借用相邻行或另一栏', () => {
    const label = line('经验修正', 0, 90)
    const read = (candidate: ReturnType<typeof line>) =>
      parse('battle', [
        { ...block('correction', '经验修正\n156.00%'), lines: [label, candidate] },
      ]).battle?.experienceCorrectionPercent
    expect(read(line('156.00%', 200, 134))).toBeUndefined()
    expect(read(line('0.00%', 200, 93))).toBe('0.00')
    expect(read(line('156.00%', -128, 90))).toBeUndefined()
    expect(
      parse('battle', [block('correction', '经验加成 255%')]).battle
        ?.experienceCorrectionPercent,
    ).toBeUndefined()
  })
})

describe('同一次选取的转生面板', () => {
  const panel = (...texts: string[]) =>
    parse(
      'attributes',
      texts.map((t, i) => block('panel', t, i)),
    )
  it('竖排的当前值可带独立箭头，加成标题可带截断的左括号，原文和来源顺序不变', () => {
    const first = {
      ...block('panel', '物理 加 成\n(+\n27,750.00\n>>', 0),
      lines: [
        line('生命 值', 224, 151, 35),
        line('>', 416, 209),
        line('15,382.00', 225, 210),
        line('物理 暴 击 伤害', 223, 566, 35),
        line('22,200.00', 223, 625),
        line('>', 416, 624),
        line('物理 加 成', 223, 1534, 35),
        line('(+', 447, 1541),
        line('27,750.00', 223, 1593),
        line('>>', 416, 1593),
      ],
    }
    const second = {
      ...block('panel', '法术加成\n(+\n0.00\n>', 1),
      lines: [
        line('法 术 加 成', 224, 438, 35),
        line('(+', 447, 445),
        line('0.00', 223, 497),
        line('>', 416, 497),
        line('物理 加 成', 223, 577, 35),
        line('(+', 447, 584),
        line('27,750.00', 223, 636),
        line('>', 416, 635),
        line('攻击 力', 223, 715, 35),
        line('>>', 416, 774),
        line('22,200.00', 223, 774),
        line('经 验 加 成', 223, 853, 35),
        line('27,536.00', 223, 912),
        line('>', 416, 912),
      ],
    }
    const result = parse('attributes', [first, second])
    expect(result.panel).toEqual({
      exp: '27536',
      attack: '22200',
      bonus: '22200',
      crit: '22200',
      other: '15382',
    })
    expect(result.warnings).toEqual([])
    expect(result.text).toContain(first.text)
    expect(result.text).toContain(second.text)
    expect(result.evidence?.bonus?.text).toContain(
      '面板1.png · 物理加成 27,750.00%\n面板2.png · 物理加成 27,750.00%',
    )
    expect(result.evidence?.crit?.text).toContain('面板1.png · 物理暴击伤害 22,200.00%')
  })
  it.each(['>> 200.00', '100.00 >> 200.00', '100.00 (+5.00%)', '1,00.00 >', '100.0 >>'])(
    '竖排数值含下一档、额外加成或不完整数字时不回填 %s',
    (value) => {
      const result = parse('attributes', [
        { ...block('panel', ''), lines: [line('生命值', 10, 10), line(value, 10, 51)] },
      ])
      expect(result.panel).toEqual({})
    },
  )
  it('右侧箭头或括号撑宽行框时，不能按整行中线把错列数字配给标题', () => {
    const result = parse('attributes', [
      {
        ...block('panel', ''),
        lines: [
          line('生命值', 180, 10),
          line('100.00', 70, 51),
          line('>', 290, 51),
          line('物理加成', 70, 100),
          line('(+', 290, 100),
          line('125.00', 180, 141),
          line('法术加成', 70, 190),
          line('0.00', 70, 231),
        ],
      },
    ])
    expect(result.panel).toEqual({})
  })
  it('合并滚动前后读数，取较大加成所对应的暴伤而非最大暴伤', () => {
    const picked = panel(
      '经验加成 4,184.00%\n攻击力 3,148.00%\n物理加成 100.00%\n物理暴击伤害 3,096.00%',
      '生命值 12,190.00%\n法术加成 3,936.25%\n法术暴击伤害 90.00%',
    )
    expect(picked.panel).toEqual({
      exp: '4184',
      attack: '3148',
      bonus: '3149',
      crit: '90',
      other: '12190',
    })
    expect(picked.evidence?.other).toEqual({
      text: expect.stringContaining('面板2.png · 生命值 12,190.00%'),
      value: '12190',
    })
    expect(picked.evidence?.bonus?.text).toContain('取法术加成 ÷ 1.25，原值 3149')
    expect(picked.evidence?.crit?.text).toContain('法术暴击伤害')
  })
  it('同值不指定流派，缺项不把单侧当成较大值', () => {
    const partial = '物理加成 100.00%\n物理暴击伤害 120.00%\n经验加成 0.00%'
    expect(panel(partial).panel).toEqual({ exp: '0' })
    expect(panel(partial, '法术加成 100.00%').panel).toEqual({ exp: '0', bonus: '80' })
    expect(panel('物理加成 102.51%\n法术加成 0.00%\n物理暴击伤害 5.00%').panel).toEqual({
      crit: '5',
    })
  })
  it('截断、下一档、冲突与非整数不填入，保留独立的零值', () => {
    const result = panel(
      '攻击力 14,10.00%\n生命值 12,190.00%\n物理加成 20.00% (+1.00%)\n法术加成 100.00%\n金币加成 888.00%\n经验加成 25.50%',
      '攻击力 5.00% >> 7.00%\n生命值 1,030.00%',
    )
    expect(result.panel).toEqual({})
    expect(result.evidence).toEqual({})
    expect(result.warnings.length).toBeGreaterThan(0)
    expect(panel('攻击力 0.00%', '攻击力 0.00%').panel).toEqual({ attack: '0' })
  })
  it('分开的标签与当前值要有位置对应，跨截图不拼接', () => {
    const result = parse('attributes', [
      {
        ...block('panel', ''),
        lines: [
          line('生命值', 5, 16),
          line('120.00%', 200, 18),
          line('物理暴击率', 10, 62),
          line('50.00%', 200, 61),
        ],
      },
    ])
    expect(result.panel).toEqual({ other: '120' })
    expect(panel('经验加成', '3,124.00%').panel).toEqual({})
  })
})

describe('分区与预处理', () => {
  it('裁切限制在原图范围内，避免把横屏或空白图片当作游戏截图', () => {
    for (const [w, h] of [
      [864, 1920],
      [1206, 2622],
      [9000, 18000],
    ]) {
      for (const kind of ['battle', 'attributes'] as const) {
        for (const reg of plan(kind, w, h)) {
          expect(reg.x).toBeGreaterThanOrEqual(0)
          expect(reg.y).toBeGreaterThanOrEqual(0)
          expect(reg.x + reg.width).toBeLessThanOrEqual(w)
          expect(reg.y + reg.height).toBeLessThanOrEqual(h)
        }
      }
    }
    expect(() => plan('battle', 1920, 1080)).toThrow(/竖屏/)
    expect(() => plan('attributes', 0, 0)).toThrow()
  })
  it('用色调区分角色白字和关卡橙字，透明背景不形成候选字形', () => {
    const colors = new Uint8ClampedArray([
      255, 255, 255, 255, 255, 127, 0, 255, 255, 255, 255, 0, 18, 23, 30, 255,
    ])
    expect([...raster('card', colors)]).toEqual([0, 255, 255, 255])
    expect([...raster('stage', colors)]).toEqual([255, 0, 255, 255])
  })
})

it('缓存战斗原文时，名称和取时由本次选图另行附加，转生图则逐张标明名称', () => {
  const card = block('card', '等级 123')
  const panel = block('panel', '经验加成 123.00%')
  expect(parse('battle', [card]).text).not.toContain(card.name)
  expect(parse('attributes', [panel]).text).toContain(panel.name)
})

it('转生表中名称和蓝色当前值上下对齐时配对，跨行、错列和下一档仍排除', () => {
  const labels = [
    line('生命值', 185, 14),
    line('1,030.00', 185, 54),
    line('经验加成', 185, 150),
    line('8,000.00', 185, 247),
    line('攻击力', 185, 303),
    line('7,500.00', 315, 346),
    line('物理暴击伤害', 185, 414),
    line('100.00 >> 200.00', 185, 452),
  ]
  const pick = parse('attributes', [{ ...block('panel', ''), lines: labels }])
  expect(pick.panel).toEqual({ other: '1030' })
  expect(pick.evidence?.other?.text).toContain('生命值 1,030.00%')
})

it('蓝色值仅分离小数点、两位小数后的宽符号，保留末位数字和非蓝图形', () => {
  const region = block('panel', '').region
  const width = 105,
    height = 24
  const pixels = new Uint8ClampedArray(width * height * 4)
  const paint = (x: number, y: number, w: number, h: number, color: number[]) => {
    for (let row = y; row < y + h; row++)
      for (let col = x; col < x + w; col++) {
        pixels.set(color, 4 * (row * width + col))
      }
  }
  const blue = [45, 196, 241, 255]
  const white = [244, 244, 244, 255]
  paint(10, 3, 12, 16, white)
  paint(33, 3, 10, 16, blue)
  paint(45, 15, 4, 4, blue)
  paint(52, 3, 10, 16, blue)
  paint(66, 3, 10, 16, blue)
  paint(80, 3, 16, 16, blue)
  const read = () => mask(region, pixels, width, height).data
  expect(read()[12 * width + 85]).toBe(255)
  expect(read()[12 * width + 70]).toBeLessThan(20)
  expect(read()[12 * width + 15]).toBeLessThan(20)
  paint(45, 3, 4, 12, blue)
  expect(read()[12 * width + 85]).toBeLessThan(20)
})

it('居中转生行按中线匹配，保留字形边缘的灰阶', () => {
  const rows = [
    line('经验加成', 220, 10),
    { text: '20,500.00', bbox: { x0: 168, x1: 368, y0: 55, y1: 81 } },
  ]
  const result = parse('attributes', [{ ...block('panel', ''), lines: rows }])
  expect(result.panel).toEqual({ exp: '20500' })
  expect([
    ...raster(
      'panel',
      new Uint8ClampedArray([60, 159, 189, 255, 110, 158, 226, 255, 255, 255, 255, 0]),
    ),
  ]).toEqual([66, 29, 255])
})

describe('已核对过的历史识别行', () => {
  it('直接复用旧草稿的标签、百分数和逐张文件来源，与本次选图的原值和证据一致', () => {
    const entries = [
      { label: '物理加成', value: '100.00', file: '面板1.png' },
      { label: '法术加成', value: '75.00', file: '面板2.png' },
      { label: '物理暴击伤害', value: '3,096.00', file: '面板2.png' },
    ] as const
    const reviewed = reviewedAttributes(entries)
    const scan = parse('attributes', [
      block('panel', '物理加成 100.00%'),
      block('panel', '法术加成 75.00%\n物理暴击伤害 3,096.00%', 1),
    ])
    expect(reviewed.panel).toEqual({ bonus: '80', crit: '3096' })
    expect(reviewed.evidence).toEqual(scan.evidence)
    expect(reviewed.evidence.bonus?.text).toContain('面板1.png · 物理加成 100.00%')
    expect(reviewed.evidence.bonus?.text).toContain('面板2.png · 法术加成 75.00%')
  })
  it('字段边界不会因标签或数值截断而重新拼接，冲突保留待核对', () => {
    const reviewed = reviewedAttributes([
      { label: '生命值', value: '0.00', file: '甲.png' },
      { label: '攻击力1', value: '25.00', file: '甲.png' },
      { label: '经验加成', value: '20.00', file: '甲.png' },
      { label: '经验加成', value: '30.00', file: '乙.png' },
      { label: '法术加成', value: '17,00.00', file: '乙.png' },
    ])
    expect(reviewed.panel).toEqual({ other: '0' })
    expect(reviewed.warnings.join('')).toContain('经验加成读数不一致')
  })
})

it.each([
  ['[遗忘次元]第208999关-异能IV', '遗忘次元 · 异能 IV'],
  ['[遗忘次元]第208999层-异能丨V', '遗忘次元 · 异能 IV'],
  ['[遗忘次元]第208999层-异能X', '遗忘次元'],
  ['[停滞次元]第208999层-虚无I', '停滞次元'],
  ['当前地图遗忘次元第208999层', '遗忘次元'],
])('只按已确认的秘境和阶段解析 %s', (text, observedRealm) => {
  expect(parse('battle', [block('stage', text)]).battle).toEqual({
    observedRealm,
    stageFloor: '208999',
  })
})
it.each(['-5.00', '+5.00'])('保留经验修正 %s 的正负号', (percent) => {
  const result = block('correction', '经验修正' + percent + '%')
  expect(parse('battle', [result]).battle?.experienceCorrectionPercent).toBe(percent)
  expect(result.region.whitelist).toContain(percent[0])
})
