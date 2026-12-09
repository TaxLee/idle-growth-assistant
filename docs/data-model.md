# 数据模型与接口

## 页面接入

入口均为具名导出。默认数据库为本机的 `idle-growth-assistant`。

| 模块                     | 调用与结果                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/import/records.ts`  | `await previewImport(rawText, { format: 'txt' 或 'csv', timeZone?, fileName?, includeKnownRealmChange? })` 返回 `ImportPreview`，含 `source, observations, events, issues, cycles`。每条 issue 含 `severity`（`error` 或 `warning`）、`code, lineNumber, rawText, reason`。周期起点见 `cycles.cycles`，非 1 级下降提示见 `cycles.suggestions`。默认时区为 Asia/Shanghai。 |
| `src/storage/history.ts` | `await commitImport(preview, { validRowsOnly?, expectedRevision?, matches? })` 返回 `{ addedObservations, addedEvents, addedSources }`。有错误时必须明确选择仅导入有效行。取消预览保留输入草稿。                                                                                                                                                                          |
| `src/storage/history.ts` | `await readHistory()` 返回 `{ observations, events, sources, settings, revision, deletions }`，`settings.timeZone` 给出当前历史输入时区。                                                                                                                                                                                                                                 |
| `src/storage/backup.ts`  | `await exportBackup()` 返回 JSON 字符串。`await previewRestore(json, mode)` 返回 `{ observations, events, sources, deletions, workspace, conflicts }`，workspace 为拟载入页面字段数，前四项为拟新增历史数量，conflicts 为中文提示字符串数组。mode 为 `'empty'` 或 `'merge'`。`await restoreBackup(json, mode)` 在事务内重新预检并提交。                                   |
| `src/domain/cycles.ts`   | `segmentCycles(observations, events)` 返回 `{ cycles, suggestions, segments }`。周期含 `observations, status`；环境段提供可用于比较的连续观测范围。                                                                                                                                                                                                                       |

CSV 支持表头 `observedAt,level,note`（也接受 `timestamp`）或 `date,time,level,note`。备注可省略。时间接受当地日期与时分、可选秒，也接受带 Z 或 UTC 偏移的 ISO 时间。带千分位的 CSV 等级应加双引号。

历史回归用例可用 `includeKnownRealmChange` 附带经该玩家确认的日期级秘境事件。应用导入只处理所选文件和粘贴的文本，玩家可在记录页单独添加秘境变化。旧备份保留已存的事件。

## 来源与顺序

Dexie v1 包含 observations、events、sources、metadata 四张表。v2 新增 deletions，v3 新增 workspace；已有历史保留。级数是正整数的十进制字符串。转生可单独记录玩家确认的最终等级和实际结算原始神力。强化可记录已知的消耗。观测、待核对边界和理论神力都不会自动写入实结或余额字段。

每份来源保存完整原文、格式、时区和可选文件名。来源编号是格式、时区与原文的 SHA-256。TXT/CSV 导入保留记录的来源编号与从 1 起算的物理源行号，多行 CSV 取首行。原文包含空行、被跳过的重复行及无效行。文件名不参与身份计算。

同一时刻按原文顺序读取。只有该时刻相邻且等级、时间精度和备注均相同的输入才合并。同分钟的 1 → 858 → 1 会产生三条观测。每个时刻独立从 2 开始按偶数分配 sequence，奇数可插入显式事件。例如高等级与 1 级的顺序为 2、4，确认的转生可取 3。通用排序依次比较 epoch 毫秒、sequence、id。同刻源行排名与物理行号分别保存。

每个时刻的有序观测组生成一份摘要，包含精度、时区、等级与备注。导入观测编号由原始时刻、组摘要和组内位置共同决定。源文件顶部追加日期或空行时，既有组的编号与顺序均稳定。数据库使用首次导入来源定位原始行，同时保存后续文件的完整原文。如果另一版文件同刻的组内容或先后次序有差异，需要核对并统一后再导入。相同内容重试会保留手动修订。

## 时间、周期与环境

当地时分通过指定 IANA 时区换算并回查。夏令时回拨产生的重复时刻可在 TXT 或 CSV 中附上明确的 UTC 偏移。TXT 导出会为这些时刻补上对应偏移。夏令时跳过的当地时分需要先核对原始时刻。同刻跨境事件按实际时刻比较。日期级环境事件仅含当地日期与时区。整日范围只用于判断可能的先后关系；切换当天的观测标作环境不确定。同字段多个日期事件在不同地区的整日范围重叠时，后续归属保留不确定，直至出现顺序明确的新事件。

1 级记录和明确记录的转生都开启一轮。转生事件没有配对的 1 级时，按事件原时刻和顺序显示 1 级。同一时刻的转生与相邻 1 级一对一配对。前一轮为 completed，最后一轮为 active。首条等级大于 1 时，首轮开始时间未知。其他下降产生待核实建议并切断比较段。原始来源分开存储，读取时统一分轮，备份只含实际保存的来源记录。秘境、异能、版本和强化均能划分环境段。异能经验显示值保留文字。canCompare 检查同一段、时间严格递增、无下降以及环境归属可用，供 M3 选择样本。

`realm_change` 的 `realmName` 可省略。省略时仍保留这次切换，环境段的秘境名从该处起为空，直到后续确认名称。

## 导入、备份与迁移

导入确认时重新解析来源，在同一读写事务中检查全部编号与同刻顺序，写入新增数据并递增 revision。重复操作维持原版本。事件或设置的写入使用 saveEvent(event, expectedRevision) 与 saveSettings(settings, expectedRevision)。调用者使用 readHistory 取一致快照，编辑时发现版本过期应刷新。派生周期按快照重建，后续预测缓存需包含该 revision。

v4 备份沿用 v3 的表结构，观测新增可选的 observedRealm 与 calculator 原始输入快照。旧记录无需补值。完整备份包含 schemaVersion、原文来源、观测、显式事件、设置、删除标记和页面输入 workspace。v1/v2 自动迁移为空页面字段列表。恢复 v1 备份时按空删除列表迁移。恢复校验覆盖字段、十进制整数、时区与精度、编号唯一性、来源引用、原文摘要和导入行身份。空库恢复先检查已有数据和设置。合并时不同修订或已有记录与删除标记相冲突，会中止整批写入。提交时重新读取数据库，写入失败会回滚整笔事务。

手动录入、修订和删除带入用户看到的 revision，原始来源及行号随导入记录保留。删除标记保留记录编号，重复导入会跳过已删除的观测。revision 属于本机的派生数据版本，在恢复设备上独立递增。周期、曲线和观测段均值在当前快照上重算。

### JSON v5 的来源与修订

新导出使用 v5，读取 v1–v4 时保留原始 ID、来源、精度和同刻顺序。来源可附带 matches，记录导入观测编号、原文行号及玩家选定的本机记录编号。选择独立记录时保留独立导入行。aliases 描述已核对的跨设备记录编号，真实内容冲突及活动记录与删除标记冲突均需人工核对。编辑草稿可携带导出端的 historyRevision，恢复时在事务中检查目标。revisions 按生效时刻保留每次修改前的平坦快照，供切点回放与查看旧实测。[验证与迁移](../src/storage/validation.ts) · [预检与恢复](../src/storage/backup.ts)
