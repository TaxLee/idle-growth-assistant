---
type: object
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
---

# 转生周期与环境段

同一轮由 `Cycle` 表示，轮内可共同分析的一组观测由 `EnvironmentSegment` 表示。二者都从历史快照重算。[类型与分段](../../../src/domain/cycles.ts#L4)

## 形状与依据

显式转生和 1 级记录都开启新一轮，转生时的等级为 1。相邻且同一时刻的两种记录共用一个起点；其他下降切断比较段。秘境等变化按事件和精度划分环境，只有日期的变化保留当天归属的不确定性。[周期构建](../../../src/domain/cycles.ts#L30) · [环境判定](../../../src/domain/environments.ts#L33) · [日期级遗忘 IV 事件](../../../src/domain/history.ts#L82)

## 读写与关联

输入是[观测与事件](records.md)。导入预览使用分段建议，概览从段内首末点计算实测速率；`canCompare` 要求同段、时刻严格递增、等级未下降且环境可判定。[导入预览](../../../src/import/records.ts#L256) · [概览摘要](overview.md)

## 变更影响

调整边界会改变周期列表、可比较点对与图中断线，原始历史及备份内容仍由存储层管理。[同刻与日期边界回归](../../../src/import/records.test.ts#L60) · [空轮与实结回归](../../../src/analysis/overview.test.ts#L66)
