export interface Lesson {
  title: string
  target: string
  text: string
  route?: string
}

interface Chapter {
  name: string
  route: string
  lessons: Lesson[]
}

export const chapters: Chapter[] = [
  {
    name: '计算器',
    route: '/calculator',
    lessons: [
      {
        title: '用战斗截图记下这次收益',
        target: '[aria-labelledby="observation-title"]',
        text: '上传战斗截图，自动填入等级、每分钟经验和观测时间。点「保存本次记录」即可同步到记录页。',
      },
      {
        title: '看看这次加点要花多少神力',
        target: '[aria-labelledby="attribute-title"]',
        text: '上传转生面板截图，自动选取较高的物理或法术加成。填好三项目标，就能看到每项的神力花费和涨幅。',
      },
    ],
  },
  {
    name: '等级记录',
    route: '/records',
    lessons: [
      {
        title: '转生时记一条 1 级',
        target: '#entry',
        text: '补记也用这张等级表单。保存 1 级就开始新一轮。记不清转生前等级时，点「跳过」，有上轮记录时会自动估计。',
      },
    ],
  },
  {
    name: '成长预测',
    route: '/forecast',
    lessons: [
      {
        title: '离目标等级还有多久？',
        target: '[aria-label="历史预测结果"]',
        text: '预测跟随计算器的目标，从最近一次实测算出达标时间和 24 小时后的等级。想试别的等级，可以直接改目标。',
      },
      {
        title: '三维什么时候能加到位？',
        route: '/forecast?view=attributes',
        target: '.attribute-answer',
        text: '「三维达标」沿用计算器里的属性目标，显示还差多少神力、几级转生能一次购齐。',
      },
      {
        title: '继续挂机，还是分几轮转生？',
        route: '/forecast?view=rounds',
        target: '[aria-labelledby="round-title"] .attribute-answer',
        text: '在「多轮推演」比较继续挂机和分轮转生的累计理论神力，看看按当前日程，哪次转生能攒够配点预算。',
      },
    ],
  },
  {
    name: '本地存档',
    route: '/settings',
    lessons: [
      {
        title: '离线记，换设备也能接着用',
        target: '[aria-labelledby="backup-title"]',
        text: '离线就绪后也能记录和预测。换设备时，在旧设备「导出 JSON 备份」，再到新设备的对应档位点「载入存档」。',
      },
    ],
  },
]
