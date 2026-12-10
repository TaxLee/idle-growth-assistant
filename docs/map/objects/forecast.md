---
type: object
universe: live
status: verified
verified_on: 2026-12-10
revision: '启动器 2026-12-10.1 工作树'
---

# 历史预测

RateEstimate 保存一次拟合的截点、观测起点、候选模型、记录 ID、环境及风险依据，ForecastResult 附加一次目标查询的 ETA 或预计等级与理论神力。[契约](../../../src/forecast/types.ts)

## 形状与依据

原始等级和神力使用整数。速率以 AA/天计算，投影从最后观测出发，等级用整数立方根换算。[选取速率](../../../src/forecast/estimate.ts#L26) · [投影](../../../src/forecast/predict.ts#L83)

## 读写与关联

[周期与环境段](cycles.md)决定哪些观测可比较。[预测页](../../../src/components/forecast/HistoryForecast.tsx#L21)和[概览目标](../../../src/components/forecast/OverviewForecast.tsx#L15)从历史快照、截点与目标复算。自定义情景单独读取保存的模型和取样参数。每个回测切点复用同一预测 API。

## 变更影响

模型、截点或单位改动需要复核[真实历史](../../../src/forecast/history.test.ts)和[逐切点评分](../../../src/forecast/backtest.test.ts)。[收益表情景](workbook.md)用独立经验输入和公式。

核对不同模型的误差时，可重跑[旧模型配对回测](../../../scripts/backtest-legacy.mjs)。[留出结果](../../backtest/legacy-comparison.md)同时给出覆盖率、ETA 与连续四轮的预测偏差。

[相邻中位数与单峰尾段](../../../src/forecast/legacy.ts)从可见的连续段取样。[多轮推演](../../../src/forecast/multiRound.ts)独立计算转生日程与未来同轮龄的等级，每轮均可复核实际取样记录。[数值回归](../../../src/forecast/multiRound.test.ts)

指定时刻的新版自动模型按最近实测区间或短间隔中位数推算，ETA 单独选模。生产比较含原自动策略、直接随访及跨轮冻结情景。[回放入口与结果](../../backtest/guarded-auto.md)

三维达标使用本档实录及单独保存的目标和配点意向。费用、余额或结算依据不足时保留可核算的门槛。[实录取值](../../../src/forecast/planningFacts.ts) · [直接购买与提前转生](../../../src/forecast/attributePlan.ts) · [离线回归](../../../e2e/attribute-plan.spec.ts)

24 小时的显示结果可在概览或预测页存成档内对账。保存时固定起点、目标时刻和预计等级，回看时检查同刻实测或连续段神力插值，并提示期间转生、换境及日期级不确定性。[对账算法](../../../src/forecast/forecastCheck.ts) · [离线浏览器回归](../../../e2e/forecast-check.spec.ts)

交互式本轮自动预测可使用内置作者拟合参数。历史回测显式指定训练前缀或使用本档基线；可追查覆盖范围、样本和留出结果。[在线入口](../../../src/forecast/liveForecast.ts) · [训练与检查](../../../scripts/train-author-prior.mjs) · [留出报告](../../backtest/author-prior.json)
