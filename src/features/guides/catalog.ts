export interface Article {
  id: string
  title: string
  category: string
  body: string
  action: string
  to: string
  aliases: string
  sourceLabel: string
  gameVersion: string
  updatedAt: string
  verifiedStatus: 'verified' | 'community' | 'unverified'
}

const assistant = {
  sourceLabel: '工具说明',
  gameVersion: '成长助手',
  updatedAt: '2026-12-16',
  verifiedStatus: 'verified',
} as const
const prediction = { ...assistant, updatedAt: '2026-12-14' }
const growth = {
  ...assistant,
  sourceLabel: '成长助手记录说明',
  gameVersion: '适用于等级记录',
  updatedAt: '2026-12-08',
}

// Keep provenance in the catalogue, independent of the player's saved query and forecasts.
export const articles: readonly Article[] = [
  {
    ...assistant,
    id: 'first-level',
    updatedAt: '2027-01-01',
    category: '成长记录',
    title: '挂机回来，怎么知道升了多少级？',
    body: '在计算器保存等级和观测时间。挂机回来点「记当前等级」再存一笔。同轮有两笔不同时刻的实测后，去「概览 → 本轮详情」看挂机战报。转生时记下 1 级，还能在「概览 → 成长回顾」比较各轮到达里程碑的用时。',
    aliases: '离线收益 记录等级 首次 入门 涨了多少 成长足迹 升级 进度 增量',
    action: '记录当前等级',
    to: '/calculator#observation',
  },
  {
    ...assistant,
    id: 'screenshot',
    category: '成长记录',
    title: '怎样从战斗截图录入等级？',
    body: '在记录页点「截图录入」，选择清晰的竖屏原图。联网打开助手时会在后台准备识别资源，准备好后即可离线识别。截图只在本机处理。时间自动填入，需要时可修改。核对玩家 ID 和等级后点「确认填入」，再保存。',
    aliases: 'OCR 截图识别 图片 读图 识图 扫图 识别失败 拍照',
    action: '去截图录入',
    to: '/records?capture=1',
  },
  {
    ...assistant,
    id: 'backup',
    category: '数据管理',
    title: '如何备份，换设备后怎样恢复？',
    body: '在设置中导出当前档的 JSON 备份，确认文件已下载后妥善保管。换机时选择空档，载入存档并核对预览，确认恢复后再对照记录。TXT 和 CSV 仅适合交换等级，不能还原整档。不要在确认恢复前清理旧设备。',
    aliases: '换手机 存档迁移 数据恢复 换档 读档 导入 找回 丢失',
    action: '打开本地备份',
    to: '/settings#backup',
  },
  {
    ...assistant,
    id: 'correction',
    updatedAt: '2027-01-01',
    category: '数据管理',
    title: '填错等级，怎么找到原记录？',
    body: '最近一笔可在计算器点「修正上次」。更早的记录可在「记录 → 全部历史」按等级、备注、玩家或秘境搜索，按日期和轮次筛选。点「编辑」，核对时间和等级再保存。若是漏记转生，请在转生时刻补记 1 级。',
    aliases: '更正 改错 修改记录 删除 降级 等级下降 纠错',
    action: '查找历史记录',
    to: '/records#history',
  },
  {
    ...growth,
    id: 'power',
    category: '基础机制',
    sourceLabel: '神力换算规则',
    gameVersion: '适用于已核实的神力单位表',
    title: '等级与理论神力',
    body: '理论神力等于正整数等级的立方。例如 1,000,000 级对应 1 AA 理论神力，也就是 1,000 T。K、M、B、T 分别从 10⁶、10⁹、10¹²、10¹⁵ 原始神力起算。',
    aliases: '单位 换算 百万级 L³ 公式',
    action: '试算目标等级',
    to: '/calculator#goal',
  },
  {
    ...growth,
    id: 'rebirth',
    updatedAt: '2027-01-01',
    category: '转生与记录',
    title: '记录同一分钟内的转生',
    body: '记下 1 级会开启新一轮。同一分钟内先记转生前等级，再记 1 级。要补记实际到账时，去「记录 → 转生与购买」选择对应的 1 级实测，让两笔记录共用一个起点。',
    aliases: '重生 重置 轮次 分轮 同刻 顺序',
    action: '补记转生',
    to: '/records?add=rebirth',
  },
  {
    ...growth,
    id: 'context',
    updatedAt: '2027-01-01',
    category: '成长记录',
    title: '换秘境或异能后，怎样比较升级速度',
    body: '换秘境或异能时，在记录页记下变更。去「概览 → 实测曲线」选「增速」，比较变更前后的数据。每段取同轮、条件不变的两笔实测，用理论神力增量除以相隔天数，得到日均增速。跨过变更的区间不参与测速。',
    aliases: '日均 增速 速率 环境 挂机效率 对比',
    action: '查看成长曲线',
    to: '/overview#curves',
  },
  {
    ...growth,
    id: 'attribute-goals',
    updatedAt: '2027-01-01',
    category: '属性配点',
    sourceLabel: '玩家配点经验',
    gameVersion: '收益计算器情景',
    verifiedStatus: 'community',
    title: '五维配点与经验加成',
    body: '在计算器点「识别属性截图」，选图后先核对属性原值。战斗三维是攻击力、暴击伤害和物理／法术加成。五维还包括经验加成和生命值。一种配点思路是把三项加到同值，经验目标取该值的 1.25–1.5 倍。经验目标默认取暴击伤害目标的 1.3 倍。三项不同时，可在收益计算器直接填写自己的经验目标。',
    aliases: '加点 物法加成 三项属性 自定 属性截图 OCR',
    action: '填写属性目标',
    to: '/calculator#attributes',
  },
  {
    ...prediction,
    id: 'two-times',
    updatedAt: '2027-01-01',
    category: '目标与时间',
    title: '为什么同一目标有两个达标时间？',
    body: '「按已存记录」从本档最近实测或转生起点估算。「按表单收益」使用正在试算的等级、观测时间和每分钟经验收益。先核对起点和目标。预测页手填过等级时，点「跟随计算器」可恢复联动。',
    aliases: 'ETA 预计到达时间 预测时间 还要多久',
    action: '核对预测目标',
    to: '/forecast',
  },
  {
    ...prediction,
    id: 'check',
    updatedAt: '2027-01-01',
    category: '预测对账',
    title: '为什么这次预测没法对账？',
    body: '保存对账时，概览取当前分钟后 24 小时，预测页取最后实测或转生起点后 24 小时。先找目标同刻的等级。没有时，只能用同轮、同环境、连续且相隔不超过 24 小时的前后实测估算。时间太远时，按原截图补记，记不清就留空。',
    aliases: '补录 插值 复核 过期 预测误差',
    action: '按原时间补录',
    to: '/records?add=history#entry',
  },
  {
    ...prediction,
    id: 'before-reset',
    updatedAt: '2027-01-01',
    category: '转生预算',
    title: '转生前要查什么？',
    body: '在「预测 → 五维达标」核对各项目标、余额和预计费用。五维含经验加成和生命值。没记余额时只估算新增神力。可用「日程规划」安排转生时间，在「多轮推演」比较方案。等级立方是理论值，实际到账和加点费用请在游戏里确认。',
    aliases: '转生前核对 门槛 消耗 到账',
    action: '回到转生前核对',
    to: '/forecast?view=attributes',
  },
]

const normalize = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(\d),(?=\d)/g, '$1')
const index = articles.map(({ title, category, body, aliases, action }) =>
  normalize([title, category, body, aliases, action].join(' ')),
)
export const categories = [...new Set(articles.map((article) => article.category))]

export function matching(query: string, category = '') {
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  return articles.filter(
    (item, position) =>
      (!category || item.category === category) &&
      terms.every((term) => index[position].includes(term)),
  )
}
