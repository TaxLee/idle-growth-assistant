export type Kind = 'battle' | 'attributes'
export type RegionId = 'card' | 'rate' | 'stage' | 'correction' | 'panel'
export interface Region {
  id: RegionId
  label: string
  x: number
  y: number
  width: number
  height: number
  /** Limit the temporary bitmap independently of the uploaded image size. */
  sampleScale: number
  zoom: number
  lines?: boolean
  psm?: '6' | '7' | '11'
  whitelist?: string
}

export interface Line {
  text: string
  bbox: { x0: number; x1: number; y0: number; y1: number }
}

export interface Result {
  region: Region
  text: string
  image: number
  name: string
  lines?: Line[]
  confidence: number
}

export function plan(kind: Kind, width: number, height: number): Region[] {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1
  ) {
    throw new Error('读不到截图尺寸，请重新选择图片。')
  }
  if (height <= width) throw new Error('请使用完整的竖屏游戏截图。')

  const sampleScale = Math.min(1, 1800 / width, 4000 / height)
  const area = (
    id: RegionId,
    label: string,
    l: number,
    t: number,
    r: number,
    b: number,
  ): Region => {
    const round = id === 'rate' || id === 'stage' ? Math.floor : Math.round
    const x = Math.min(width - 1, round(l * width))
    const y = Math.min(height - 1, round(t * height))
    return {
      id,
      label,
      x,
      y,
      width: Math.min(width - x, Math.max(1, round((r - l) * width))),
      height: Math.min(height - y, Math.max(1, round((b - t) * height))),
      sampleScale,
      zoom: 1,
    }
  }
  if (kind === 'attributes') {
    // The left column contains the current percentages. The next level and
    // costs shown on the right must never enter a character's current panel.
    return [
      {
        ...area('panel', '转生属性', 0.04, 0.12, 0.43, 0.96),
        psm: '11',
        whitelist: '经验加成攻击力生命值物理法术暴伤害1234567890%.,+()>',
        lines: true,
      },
    ]
  }
  // Attribute order is player-configurable, so scan both columns independently.
  const column = (l: number, r: number): Region => ({
    ...area('correction', '经验修正', l, 0.727, r, 0.99),
    lines: true,
    whitelist: '经验修正0123456789,.%+-',
  })
  return [
    {
      ...area('card', '角色等级与玩家', 0.685, 0.026, 0.942, 0.127),
      zoom: Math.min(3, Math.max(1, Math.round(2250 / (width * sampleScale)))),
    },
    {
      ...area('rate', '每分钟经验', 0.081, 0.549, 0.267, 0.587),
      zoom: 2,
      psm: '7',
      whitelist: '0123456789,.ABCDEFGHIJKLMNOPQRSTUVWXYZ/分钟',
    },
    { ...area('stage', '秘境与关卡', 0.28, 0.532, 0.72, 0.58), psm: '7' },
    column(0.112, 0.485),
    column(0.584, 0.958),
  ]
}
