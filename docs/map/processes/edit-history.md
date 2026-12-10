---
type: process
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
consumes: [../objects/records.md, ../objects/backup.md]
produces: [../objects/records.md, ../objects/backup.md]
---

# 录入、修订与删除历史

等级录入和历史补记共用一个表单。1 级开始新轮，转生前等级支持一次填写或跳过。同刻已存在上一轮终点时可直接复用。旧档中的结算和购买继续随原记录保存。[等级表单](../../../src/components/records/RecordEditor.tsx) · [转生前等级](../../../src/domain/rebirthLevel.ts)

## 执行路径

1. 表单解析时刻、等级和可选备注，随用户看到的版本提交。编辑导入记录保留来源和行号。[构建记录](../../../src/components/records/recordForm.ts#L160) · [提交表单](../../../src/components/records/RecordEditor.tsx#L140)
2. 存储在事务内核对版本并安放同刻记录。空位耗尽时，重新分配该时刻记录的顺序并一起写入。版本过期要求刷新。[位置计算](../../../src/domain/recordOrder.ts#L20) · [保存事务](../../../src/storage/history.ts#L171)
3. 确认删除后，删除原行、写删除标记、推进版本在一次事务内完成。重新导入和备份恢复都读取该标记。[删除入口](../../../src/components/records/HistoryList.tsx#L174) · [删除事务](../../../src/storage/history.ts#L252)

## 变更影响

[周期](../objects/cycles.md)和[实测概览](overview.md)会按修订后的记录重算。原文仍可供核对。需覆盖两连接并发编辑、同刻插入、删除后重导及恢复。[存储回归](../../../src/storage/mutations.test.ts#L44) · [同刻转生页面回归](../../../e2e/m2.spec.ts#L241)
