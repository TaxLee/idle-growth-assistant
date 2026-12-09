---
type: object
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
---

# 理论神力与实际结算

等级对应的理论值由 `powerFromLevel` 计算；实际结算来自转生事件的可选字段 `actualSettledPowerRaw`。[立方函数](../../../src/domain/power.ts#L2) · [转生事件](../../../src/domain/history.ts#L39)

## 形状与依据

正整数等级在计算边界转成 `bigint`，显示或录入单位通过原始值换算。实际结算只有玩家填写后才有值，缺失和填零有不同含义。[单位与输入解析](../../../src/domain/power.ts#L47) · [结算筛选与合计](../../../src/analysis/overview.ts#L67)

## 读写与关联

[概览](overview.md)读取等级和转生事件，[收益表](workbook.md)复用立方与整数立方根。强化支出单独记录在升级事件中；历次实结合计只表达已填写的转生收益。[记录表单](../../../src/components/records/recordForm.ts#L160)

## 变更影响

改立方或单位要核对早期、百万级和大整数的阈值与往返，还要检查概览及收益表的使用点。改单位显示不涉及历史观测身份。[单位回归](../../../src/domain/powerUnits.test.ts#L11) · [历史算例](../../../src/domain/power.test.ts) · [独立期望值](../../../fixtures/power_regression.json)
