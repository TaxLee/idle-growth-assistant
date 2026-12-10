---
type: object
universe: live
status: verified
verified_on: 2026-12-10
revision: '启动器 2026-12-10.4 工作树'
---

# 本机历史快照与 JSON 备份

`HistoryDatabase` 管理单一档位的本机表，`BackupV8` 定义可传到另一设备的历史文件，读取兼容 v1–v7。[数据库版本](../../../src/storage/db.ts#L16) · [备份结构](../../../src/storage/validation.ts)

## 形状与依据

原文、观测、事件、余额及其版本、设置、删除标记、各页输入和冻结规划可导出。删除标记使恢复后重导同一文件仍能尊重玩家的删除。快照的 `revision` 属于本机，恢复时按实际变更推进。[快照](../../../src/storage/history.ts#L22) · [导出字段](../../../src/storage/backup.ts#L11) · [恢复事务](../../../src/storage/backup.ts)

## 读写与关联

[导入](../processes/import-history.md)与[修订](../processes/edit-history.md)更新本机表；设置页驱动[备份恢复](../processes/restore.md)。恢复校验会重读来源原文、定位原始观测，再同当前库核对重叠记录。

## 变更影响

增改持久化字段要核对 Dexie 表版本、旧备份迁移、来源校验与合并冲突。备份包含概览曲线范围、收益表输入及手动覆盖值，读取后重新计算曲线与情景结果。[版本迁移](../../../src/storage/validation.ts#L210) · [回滚与重新预检](../../../src/storage/history.test.ts#L279) · [删除标记合并](../../../src/storage/mutations.test.ts#L136)

设置页「本地备份」中的「载入存档」选择 JSON，预览后恢复到指定档位。含部分计算器实测的备份使用 v10。[验证与迁移](../../../src/storage/validation.ts)
