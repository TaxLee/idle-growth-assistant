---
type: process
universe: live
status: verified
verified_on: 2026-12-10
revision: '启动器 2026-12-10.1 工作树'
consumes: [../objects/records.md, ../objects/cycles.md]
produces: [../objects/forecast.md]
---

# 按实测预测与复核

在预测页输入等级、理论神力或时间，获取由末次实测推算的条件结果。在「自定义情景」打开手动模型与保存的取样参数。

## 执行路径

1. [页面读取历史](../../../src/components/forecast/HistoryForecast.tsx#L21)，[表单](../../../src/components/forecast/fields.ts#L45)解析目标，保留本档目标。普通预测与概览共用生产 AUTO。
2. [速率估计](../../../src/forecast/estimate.ts#L26)按截点过滤同刻及未来事实，检查相同周期与环境。[投影](../../../src/forecast/predict.ts#L83)产生结果与风险，未满足条件则给出原因。
3. [回测](../../../src/forecast/backtest.ts#L117)给每条实测构建前缀，未来观测仅作评分参照。[复核命令](../../../scripts/backtest.mjs)导出分组和明细。
4. 切换[多轮推演](../../../src/components/forecast/MultiRoundForecast.tsx)，分别设置日程及未来增长来源。[日程计算](../../../src/forecast/multiRound.ts)逐轮扣除已过时长与额外停顿，保留终点残轮。

## 变更影响

复验[真实切点](../../../src/forecast/history.test.ts)、[评分边界](../../../src/forecast/backtest.test.ts)及[浏览器操作](../../../e2e/m3.spec.ts)。独立的[工作簿复算](workbook.md)继续使用情景输入。

研究时可[独立重放选窗](../../../src/forecast/windowScorer.ts)，分别核对定时跨度和目标距离的覆盖、配对误差及回退原因。[RP-01 评估](../../backtest/candidate-windows.md)

三维达标使用本档实录及单独保存的目标和配点意向。费用、余额或结算依据不足时保留可核算的门槛。[实录取值](../../../src/forecast/planningFacts.ts) · [直接购买与提前转生](../../../src/forecast/attributePlan.ts) · [离线回归](../../../e2e/attribute-plan.spec.ts)

「日程规划」从本档确认的等级、面板和余额开始。[本地执行与截点](../../../src/forecast/scheduleRun.ts)连接[日程回放](../../../src/forecast/schedule.ts)与[按目标搜索](../../../src/forecast/scheduleSearch.ts)。[离线、转生与切档复算](../../../e2e/schedule-plan.spec.ts)
