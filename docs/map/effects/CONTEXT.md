# 按变更查影响

| 要改什么                                   | 先打开                                        | 顺着哪条路径复核                                                                                                                                                                                                                |
| ------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同一分钟内观测和转生的先后次序             | [来源、身份与顺序](../objects/records.md)     | [导入编号](../processes/import-history.md) → [手动插入位置](../processes/edit-history.md) → [周期归属](../objects/cycles.md)；另查[备份合并](../processes/restore.md)。最后复验[同刻转生后概览](../../../e2e/m2.spec.ts#L241)。 |
| 只有日期的秘境变更，或等级下降后的曲线断点 | [周期与环境段](../objects/cycles.md)          | 查[概览分段与实测均值](../processes/overview.md)，对照[日期级历史回归](../../../src/import/records.test.ts#L60)。                                                                                                               |
| 神力单位、实际结算合计或概览精确值         | [理论神力与实结](../objects/power.md)         | 查[实测摘要](../objects/overview.md)；涉及立方或开方时也查[收益表复算](../processes/workbook.md)。                                                                                                                              |
| 编辑后重导、删除标记、旧 JSON 或数据库升级 | [快照与备份](../objects/backup.md)            | 对照[修订事务](../processes/edit-history.md)、[导入去重](../processes/import-history.md)和[恢复校验](../processes/restore.md)。                                                                                                 |
| 表格经验单位、属性目标或条件 ETA           | [收益表情景](../objects/workbook.md)          | 走[工作簿复算](../processes/workbook.md)，用[原表样例](../../WORKBOOK_CALCULATOR.md)核对数值。                                                                                                                                  |
| 拟合速率、目标 ETA 或回测覆盖率            | [历史预测](../objects/forecast.md)            | 走[按实测预测与复核](../processes/predict.md)，核对同刻切点、未来泄漏和跨越括区。                                                                                                                                               |
| 安装、断网重开或版本更新                   | [离线打开与更新应用](../processes/offline.md) | 核对产物与摘要、旧窗口、按需图表和真实历史的离线恢复。                                                                                                                                                                          |

## Inputs

- Working：`../objects/_index.md`、`../processes/_index.md` 中本次涉及的卡。
- Reference：`../_meta/schema.md`。

## Process

按用户会提出的问题选取入口，沿卡片中的实现和测试核对第一层影响。边界判断在卡片中维护。

## Outputs

本页是按变更问题组织的人工路由表。按卡片生成的完整目录见[对象索引](../objects/_index.md)和[流程索引](../processes/_index.md)。

## Check

任选一行，从入口走到源码、直接使用者和测试，确认它们确实涉及该行为。将结果记入[核验记录](../check.md)。
