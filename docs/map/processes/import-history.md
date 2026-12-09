---
type: process
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
consumes: [../objects/records.md]
produces: [../objects/records.md, ../objects/backup.md]
---

# 导入历史并确认入库

记录页接收 TXT 或 CSV、时区及可选日期级秘境说明。玩家先核对预览，再决定写入哪些有效行。[记录页预览](../../../src/pages/RecordsPage.tsx#L156)

## 执行路径

1. `previewImport` 保留来源全文与物理行号，解析观测，按同刻有序组识别记录，再分段并列出问题。取消预览结束本次操作。[解析入口](../../../src/import/records.ts#L189) · [编号分配](../../../src/import/records.ts#L61)
2. 玩家确认后，`commitImport` 从预览中的原文重新解析。存在坏行时须明确选择只导入有效行。[页面提交](../../../src/pages/RecordsPage.tsx#L177) · [重新解析与校验](../../../src/storage/history.ts#L117)
3. 事务内核对已有记录、删除标记与来源重叠，写入新增数据。完全重复时版本保持原值；冲突会阻止整批提交。[导入计划](../../../src/storage/history.ts#L56) · [冲突判定](../../../src/storage/overlap.ts#L4)

## 变更影响

改[来源与记录](../objects/records.md)的组摘要，会影响旧来源重导和[备份恢复](restore.md)时的原行复核。收益表手填输入独立。[同刻重置回归](../../../src/import/records.test.ts#L157) · [真实历史样本](../../../fixtures/level_history_2026.txt) · [跨文件流程测试](../../../e2e/history.spec.ts#L107)
