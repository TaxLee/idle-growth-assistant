---
type: process
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + M3 工作树'
consumes: [../objects/records.md, ../objects/cycles.md]
produces: [../objects/forecast.md]
---

# 按实测预测与复核

在预测页输入等级、理论神力或时间，获取由末次实测推算的条件结果。选择手动速率可复算独立情景。

## 执行路径

1. [页面读取历史](../../../src/components/forecast/HistoryForecast.tsx#L21)，[表单](../../../src/components/forecast/fields.ts#L45)解析目标，保留玩家选项。
2. [速率估计](../../../src/forecast/estimate.ts#L26)按截点过滤同刻及未来事实，检查相同周期与环境。[投影](../../../src/forecast/predict.ts#L83)产生结果与风险，未满足条件则给出原因。
3. [回测](../../../src/forecast/backtest.ts#L117)给每条实测构建前缀，未来观测仅作评分参照。[复核命令](../../../scripts/backtest.mjs)导出分组和明细。

## 变更影响

复验[真实切点](../../../src/forecast/history.test.ts)、[评分边界](../../../src/forecast/backtest.test.ts)及[浏览器操作](../../../e2e/m3.spec.ts)。独立的[工作簿复算](workbook.md)继续使用情景输入。
