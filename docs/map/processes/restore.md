---
type: process
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
consumes: [../objects/backup.md]
produces: [../objects/backup.md, ../objects/records.md]
---

# 导出备份与恢复历史

设置页从本机快照下载 JSON，随后可对选定文件预检，再选择空库恢复或合并。[下载](../../../src/pages/SettingsPage.tsx#L21) · [恢复预览](../../../src/pages/SettingsPage.tsx#L45)

## 执行路径

1. 导出只选择[备份字段](../objects/backup.md)。解码时迁移旧版本，并重放源文件以核对导入观测及已删除观测的编号。[导出](../../../src/storage/backup.ts#L11) · [解码](../../../src/storage/backup.ts#L27)
2. 预检将传入数据同当前快照比较，返回新增数量和冲突；重叠来源的同刻顺序也参与比较。[合并比较](../../../src/storage/backup.ts#L121) · [预检入口](../../../src/storage/backup.ts#L170)
3. 确认恢复时在事务内重读目标库并重算计划。冲突中止写入；成功时按需更新本地版本。[提交](../../../src/storage/backup.ts#L194)

## 变更影响

改[观测身份](../objects/records.md)须检查旧文件还能否还原，以及冲突时能否整批回滚。恢复完成后概览从历史重算，预测页按恢复的情景输入重新计算。[事务回归](../../../src/storage/history.test.ts#L279) · [跨版本合并顺序](../../../src/storage/history.test.ts#L369) · [空库恢复流程](../../../e2e/history.spec.ts#L9)
