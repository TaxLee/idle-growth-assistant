---
type: object
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
---

# 历史来源与同刻记录

一份导入原文对应 `SourceFile`。一行等级是 `Observation`，玩家确认的转生、秘境、异能、版本或强化以 `HistoryEvent` 表达。[类型声明](../../../src/domain/history.ts#L3)

## 形状与依据

文件顶部追加新日期就会改变行号。系统以格式、时区、原文识别来源，以同刻有序组的摘要及组内位置识别观测。首次来源的 `sourceLine` 用于回查原文，`sequence` 用于同刻排序。[生成标识](../../../src/import/records.ts#L52) · [时间、顺序、编号的比较规则](../../../src/domain/history.ts#L71)

## 读写与关联

记录页[预览与提交](../processes/import-history.md)产生来源和观测。[手动修订](../processes/edit-history.md)可以在两条同刻观测间插入事件。[周期与环境段](cycles.md)读取排序后的记录，[备份](backup.md)保存原文和记录之间的关联。

## 变更影响

改同刻顺序时要查导入编号、跨文件行序冲突、事件插入位置、备份合并和周期归属；单个等级的立方公式独立。先用同刻 `1 → 858 → 1` 确认三条均保留，再验证高等级与 1 级之间插入转生。[解析回归](../../../src/import/records.test.ts#L157) · [插入与重排](../../../src/storage/mutations.test.ts#L165) · [跨来源冲突](../../../src/storage/overlap.ts#L4) · [合并回归](../../../src/storage/history.test.ts#L369)

转生可关联多笔实际购买。余额通过事件 ID 和结算前、结算后、购买后阶段定位。修订旧值与首次获知时刻用于切点回放。[转生实录](../../../src/domain/rebirthLedger.ts) · [数据模型](../../data-model.md#json-v6-与转生实录)
