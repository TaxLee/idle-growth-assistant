---
type: object
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
---

# 概览的实测摘要

`summarizeHistory` 返回给定截点下的最后观测、当前轮、环境段、实测均值及已填结算合计。[摘要入口](../../../src/analysis/overview.ts#L32)

## 形状与依据

先按 `asOf` 截取可见事实，再分段。1 级或转生时刻开启新轮，最后等级随之更新为 1。当前环境变化后，摘要会重新判定能否显示近期段均值。[摘要计算](../../../src/analysis/overview.ts#L39) · [段首末点的均值](../../../src/analysis/overview.ts#L12)

## 读写与关联

[概览流程](../processes/overview.md)将[周期](cycles.md)与[神力](power.md)组织成页面数据；图表保存每个点的精确整数和用于绘图的数值坐标。[图表点](../../../src/analysis/overview.ts#L94) · [图表与原始点表](../../../src/components/ObservationChart.tsx)

## 变更影响

改截点、分段或坐标缩放，要检查未来观测、空轮、缺失结算与精确表格。摘要在内存计算，备份格式独立。[未来时刻的页面回归](../../../e2e/m2.spec.ts#L104) · [坐标精度回归](../../../src/analysis/overview.test.ts#L109)

同轮龄卡使用同一条可见时间线里紧邻的两轮。本轮末条观测决定轮龄，上轮精确命中优先，同一连续段内才允许神力插值。改动轮次配对、同刻顺序或环境切段时，核对实测、插值和缺少覆盖三种展示。[同轮龄对照](../../../src/analysis/roundComparison.ts) · [回归用例](../../../src/analysis/roundComparison.test.ts)
