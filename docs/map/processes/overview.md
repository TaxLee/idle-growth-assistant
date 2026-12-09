---
type: process
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
consumes: [../objects/records.md, ../objects/cycles.md, ../objects/power.md]
produces: [../objects/overview.md]
---

# 从历史快照生成概览

概览页订阅本机历史，以观测截点计算最后实测、当前轮和已填结算。[页面订阅](../../../src/pages/OverviewPage.tsx#L46)

## 执行路径

1. `summarizeHistory` 按截点选出可见观测和事件，再划分[周期与环境段](../objects/cycles.md)。日期级事件以其来源时区判断日期。[截取数据](../../../src/analysis/overview.ts#L32)
2. 对符合条件的近期段用首末理论神力之差与实际时长算日均；实结另取转生事件中已填写的字段。[实测均值](../../../src/analysis/overview.ts#L12) · [实结合计](../../../src/analysis/overview.ts#L66)
3. 玩家切换本轮或全历史，`makeChart` 按段生成点，在同刻处拆线；坐标无法保真时页面提供精确点表。[坐标构建](../../../src/analysis/overview.ts#L100) · [图表组件](../../../src/components/ObservationChart.tsx)

## 变更影响

改分段、截点或实际结算筛选时，核对空轮和最后实测来自不同轮的情况。输出是[页面摘要](../objects/overview.md)，不会修改本机历史。[摘要回归](../../../src/analysis/overview.test.ts#L66) · [浏览器流程](../../../e2e/m2.spec.ts#L23)
