---
type: object
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + M3 工作树'
---

# 历史预测

RateEstimate 保存一次拟合的截点、观测起点、候选模型、记录 ID、环境及风险依据，ForecastResult 附加一次目标查询的 ETA 或预计等级与理论神力。[契约](../../../src/forecast/types.ts)

## 形状与依据

原始等级和神力使用整数。速率以 AA/天计算，投影从最后观测出发，等级用整数立方根换算。[选取速率](../../../src/forecast/estimate.ts#L26) · [投影](../../../src/forecast/predict.ts#L83)

## 读写与关联

[周期与环境段](cycles.md)决定哪些观测可比较。[预测页](../../../src/components/forecast/HistoryForecast.tsx#L21)和[概览目标](../../../src/components/forecast/OverviewForecast.tsx#L15)从历史快照及玩家选项复算。每个回测切点复用同一预测 API。

## 变更影响

模型、截点或单位改动需要复核[真实历史](../../../src/forecast/history.test.ts)和[逐切点评分](../../../src/forecast/backtest.test.ts)。[收益表情景](workbook.md)用独立经验输入和公式。
