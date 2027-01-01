import { formatPower, grouped } from '../../domain/power'
import { briefLevel, period } from './format'

// Keep the drawing boundary numeric. Do not accept arbitrary strings or send a journal.
export type Picture =
  | {
      kind: '挂机战报'
      round: number
      level: bigint
      gain: bigint
      elapsed: number
      powerGain: bigint
      hourly?: bigint
      remaining?: bigint
    }
  | {
      kind: '转生成绩单'
      round: number
      peak?: bigint
      elapsed?: number
      milestone?: bigint
      milestoneElapsed?: number
      records: number
      needsReview: boolean
    }
  | {
      kind: '长期成长档案'
      days: number
      entries: number
      recordedDays: number
      starts: number
      rounds: number
      peak?: bigint
      peakRound?: number
      million?: number
      millionRound?: number
      tenMillion?: number
      tenMillionRound?: number
    }

function lines(report: Picture): {
  headline: string
  caption: string
  rows: [string, string][]
} {
  if (report.kind === '挂机战报')
    return {
      headline: report.gain ? '+' + briefLevel(report.gain) : '等级不变',
      caption:
        '第 ' +
        report.round +
        ' 轮 · ' +
        briefLevel(report.level - report.gain) +
        ' → ' +
        briefLevel(report.level),
      rows: [
        ['实测间隔', period(report.elapsed)],
        ['新增理论神力', '+' + formatPower(report.powerGain)],
        [
          '平均每小时',
          report.hourly === undefined
            ? '暂不测速'
            : report.hourly === 0n
              ? '不足 1 级'
              : '约 ' + briefLevel(report.hourly),
        ],
        [
          '计算器目标',
          report.remaining === undefined
            ? '暂无有效目标'
            : report.remaining === 0n
              ? '已达标'
              : '还差 ' + briefLevel(report.remaining),
        ],
      ],
    }
  const peak = report.peak === undefined ? '暂无实测' : briefLevel(report.peak)
  if (report.kind === '转生成绩单')
    return {
      headline: peak,
      caption: '第 ' + report.round + ' 轮 · 最高实测等级',
      rows: [
        ['整轮用时', report.elapsed === undefined ? '起点未知' : period(report.elapsed)],
        [
          '最高里程碑',
          report.milestone === undefined ? '暂无记录' : briefLevel(report.milestone),
        ],
        [
          '首次记到用时',
          report.milestoneElapsed === undefined ? '暂无记录' : period(report.milestoneElapsed),
        ],
        ['刷新里程碑最佳', report.needsReview ? '待核对' : report.records + ' 项'],
      ],
    }
  const forRound = (value: string, round?: number) =>
    round === undefined ? value : '第 ' + round + ' 轮 · ' + value
  const best = (ms?: number, round?: number) =>
    ms === undefined ? '暂无可比记录' : forRound(period(ms), round)
  return {
    headline: '第 ' + grouped(report.days) + ' 天',
    caption:
      grouped(report.recordedDays) +
      ' 天有实测 · ' +
      grouped(report.entries) +
      ' 条记录 · 共 ' +
      grouped(report.rounds) +
      ' 轮',
    rows: [
      ['最高实测等级', forRound(peak, report.peakRound)],
      ['已记转生起点', grouped(report.starts) + ' 个'],
      ['最快记到百万级', best(report.million, report.millionRound)],
      ['最快记到千万级', best(report.tenMillion, report.tenMillionRound)],
    ],
  }
}

export function pictureDescription(report: Picture) {
  const { headline, caption, rows } = lines(report)
  return [
    report.kind + '纪念图预览',
    headline,
    caption,
    ...rows.map((row) => row.join(' ')),
  ].join('。')
}

function landscape(ctx: CanvasRenderingContext2D) {
  const sky = ctx.createLinearGradient(0, 0, 0, 820)
  sky.addColorStop(0, '#D7EAFF')
  sky.addColorStop(0.65, '#F3F9FE')
  sky.addColorStop(1, '#E7EEF5')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 1080, 1350)
  ctx.fillStyle = '#FFF3D9'
  ctx.beginPath()
  ctx.arc(858, 414, 108, 0, 2 * Math.PI)
  ctx.fill()
  // Layered ridges echo the offline app landscape without relying on any image downloads.
  const ridges: [string, number[]][] = [
    ['#C1DDF4', [490, 515, 572, 548, 484, 519, 440, 488, 553, 466, 494]],
    ['#95BDEA', [550, 602, 581, 636, 556, 584, 537, 488, 532, 495, 440]],
    ['#548AD5', [537, 590, 637, 613, 654, 584, 620, 574, 602, 544, 515]],
    ['#2759AA', [622, 637, 685, 652, 693, 657, 620, 651, 602, 605, 540]],
  ]
  for (const [color, heights] of ridges) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, 815)
    heights.forEach((y, i) => ctx.lineTo(i * 108, y))
    ctx.lineTo(1080, 815)
    ctx.closePath()
    ctx.fill()
  }
}

const unavailable = '无法生成纪念图，请重试或换用支持绘图的浏览器。'

export function picture(report: Picture) {
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1350
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(unavailable)
  const { headline, caption, rows } = lines(report)
  landscape(ctx)
  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.roundRect(42, 688, 996, 620, 38)
  ctx.fill()
  function print(
    text: string,
    x: number,
    y: number,
    size: number,
    weight: number,
    width: number,
    color: string,
    align: CanvasTextAlign = 'left',
  ) {
    if (!ctx) throw new Error(unavailable)
    for (let font = size; font >= 30; font -= 2) {
      ctx.font = weight + ' ' + font + 'px system-ui,"PingFang SC","Microsoft YaHei",sans-serif'
      if (ctx.measureText(text).width > width) continue
      ctx.textAlign = align
      ctx.fillStyle = color
      ctx.fillText(text, x, y)
      return
    }
    throw new Error('数值过长，无法生成完整纪念图。可在页面查看精确值。')
  }
  const ink = '#142F57',
    muted = '#496485'
  print('无限升级 · 成长助手', 80, 113, 34, 600, 900, muted)
  print(report.kind, 80, 208, 60, 700, 920, ink)
  print(headline, 80, 353, 112, 800, 920, '#1B54BC')
  print(caption, 80, 427, 38, 500, 920, muted)
  rows.forEach(([label, value], index) => {
    const y = 784 + index * 108
    print(label, 100, y, 38, 500, 280, muted)
    print(value, 980, y, 52, 700, 586, ink, 'right')
    ctx.fillStyle = '#E7EDF6'
    ctx.fillRect(100, y + 42, 880, 2)
  })
  print(
    report.kind === '挂机战报'
      ? '理论神力按等级立方计算，实际到账以游戏为准。'
      : '按保留的实测记录统计，实际达标可能更早。',
    100,
    1230,
    32,
    500,
    880,
    muted,
  )
  const image = canvas.toDataURL('image/png')
  if (!image.startsWith('data:image/png;base64,') || image.endsWith(','))
    throw new Error(unavailable)
  return image
}
