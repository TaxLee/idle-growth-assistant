import { expect, it } from 'vitest'
import { articles, matching } from './catalog'

it('每篇攻略保留独立的版本信息、分类、身份和站内操作', () => {
  expect(new Set(articles.map((a) => a.id)).size).toBe(11)
  expect(articles).toHaveLength(11)
  for (const item of articles) {
    expect(item.gameVersion).toBeTruthy()
    expect(item.sourceLabel).toBeTruthy()
    expect(item.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(item.action).toBeTruthy()
    expect(item.to).toMatch(/^\/(calculator|records|forecast|overview|settings)(?:[#?]|$)/)
    expect(matching(item.title, item.category)).toContain(item)
  }
  expect(articles.filter((a) => a.verifiedStatus === 'community').map((a) => a.id)).toEqual([
    'attribute-goals',
  ])
  expect(articles.find((a) => a.id === 'before-reset')?.to).toBe('/forecast?view=attributes')
})

it('全角、大小写和多个关键词按交集匹配，分类继续缩小范围', () => {
  expect(matching(' \n　')).toEqual(articles)
  expect(matching(' ＯＣｒ　战斗截图  ').map((a) => a.id)).toEqual(['screenshot'])
  expect(matching('截图 ocr', '数据管理')).toEqual([])
  expect(matching('ＡＡ 1,000,000').map((a) => a.id)).toEqual(['power'])
  expect(matching('三维', '属性配点').map((a) => a.id)).toEqual(['attribute-goals'])
  expect(matching('备份 json').map((a) => a.id)).toEqual(['backup'])
  expect(matching('挂机').map((a) => a.id)).toContain('first-level')
  expect(matching('.*')).toEqual([])
})

it.each([
  ['ＯＣＲ 属性', 'attribute-goals'],
  ['属性截图', 'attribute-goals'],
  ['删除', 'correction'],
  ['查找 修改', 'correction'],
  ['识别失败', 'screenshot'],
  ['扫图 拍照', 'screenshot'],
  ['丢失', 'backup'],
  ['进度', 'first-level'],
  ['升级 增量', 'first-level'],
  ['找回', 'backup'],
  ['对比 曲线', 'context'],
])('玩家检索「%s」可找到对应操作', (query, id) => {
  expect(matching(query).map((article) => article.id)).toContain(id)
})
it('按原时间补录不预填当前时间，属性截图检索有操作说明', () => {
  expect(articles.find((a) => a.id === 'check')?.to).toBe('/records?add=history#entry')
  expect(matching('属性截图')[0].body).toContain('识别属性截图')
})

it('能通过真实面板名称查到战报、里程碑和转生后预测的入口', () => {
  expect(matching('本轮详情 挂机战报').map((a) => a.id)).toContain('first-level')
  expect(matching('成长回顾 里程碑').map((a) => a.id)).toContain('first-level')
  expect(articles.find((a) => a.id === 'two-times')?.body).toContain('转生起点')
  expect(articles.find((a) => a.id === 'context')?.body).toContain('增速')
})
