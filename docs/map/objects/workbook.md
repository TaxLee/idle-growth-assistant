---
type: object
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
---

# 收益表情景

`WorkbookScenario` 保存收益计算器手填的一组等级、时间、经验收益和属性输入。对应结果仅用于该组条件。[输入与存档样例](../../../src/domain/workbookScenario.ts#L22)

## 形状与依据

表格的经验单位有独立倍率。观测时间和转生时间按固定 UTC+08:00 解释，属性费用采用整数运算，剩余时间按表格模型估算。[经验单位](../../../src/domain/workbookScenario.ts#L4) · [时间转换](../../../src/domain/workbookScenario.ts#L52) · [逐格说明](../../WORKBOOK_CALCULATOR.md)

## 读写与关联

计算器读取本档输入，新档留空；点「试算示例」单独打开工作簿算例。修改输入触发[收益表复算](../processes/workbook.md)。计算复用[理论神力](power.md)，输入保存到 IndexedDB，返回值即时计算。[页面入口](../../../src/pages/CalculatorPage.tsx#L116)

## 变更影响

改经验倍率、表格公式或样例时，对照工作簿存档、精确达标等级与条件 ETA。JSON 备份包含情景字段，实际结算取自历史记录。[原始工作簿](../../../fixtures/真·无限收益计算器.xlsx) · [领域算例](../../../src/domain/workbookScenario.test.ts#L11) · [页面回归](../../../e2e/calculator.spec.ts#L3)

点「保存本次记录」复用对应的轮次与观测。旧版的下一轮估算仅保留数值回归。[事务保存](../../../src/storage/calculator.ts) · [下一轮估算](../../../src/forecast/nextCycle.ts)
