---
type: process
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
consumes: [../objects/workbook.md, ../objects/power.md]
produces: [../objects/workbook.md]
---

# 在收益计算器复算收益表

玩家修改收益计算器的样例参数，页面展示当前输入下的属性消耗、达标等级与剩余时间。[页面入口](../../../src/pages/CalculatorPage.tsx#L116)

## 执行路径

1. 页面读取本机表单，用 `workbookExample` 补齐默认值。修改字段会保存当前[情景](../objects/workbook.md)。[初始值](../../../src/domain/workbookScenario.ts#L35) · [页面状态](../../../src/pages/CalculatorPage.tsx#L117)
2. `calculateWorkbookScenario` 校验倍率、时间和目标，用整数计算预算与达标等级，再用表内经验假设估算剩余时间。[计算入口](../../../src/domain/workbookScenario.ts#L101)
3. `ScenarioResults` 显示结果或输入错误，恢复样例按钮可重新载入存档值。[结果与错误](../../../src/pages/CalculatorPage.tsx#L33)

## 变更影响

改算式时核对存档算例、目标已达和零时长，再从页面修改一个输入检查反馈。完整备份包括输入，派生值随读取复算。历史回归模型的交付状态见[实施计划](../../IMPLEMENTATION_PLAN.md)。[工作簿回归](../../../src/domain/workbookScenario.test.ts#L11) · [页面复算](../../../e2e/calculator.spec.ts#L3)

玩家确认实测后，系统复用对应的轮次与观测。跨轮对照按相同属性及已知环境筛选覆盖时段。[事务保存](../../../src/storage/calculator.ts) · [下一轮估算](../../../src/forecast/nextCycle.ts)
