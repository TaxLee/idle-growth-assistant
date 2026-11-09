# 《无限升级·成长助手》— Codex 绿色重建启动包

本启动包**不是已经运行的 App**，而是为 Codex 准备的工程初始化指令、仓库规则、PRD、算法参考和历史回归数据。

## 使用方法

1. 在电脑上创建一个**新项目目录**（不要放进旧 App 根目录），建议命名 `idle-growth-assistant`。
2. 将此启动包解压后，把 `AGENTS.md`、`PROMPT_INIT.md`、`docs/`、`fixtures/`、`design/` 复制到新目录根部。
3. 用 Codex Desktop、Codex CLI 或 IDE 中的 Codex 打开**新目录**，然后发送：

   `请完整阅读 AGENTS.md、PROMPT_INIT.md 和 docs/PRD.md，严格执行 PROMPT_INIT.md 中的 M0 初始化任务。不要提前实现 M1–M4。`

4. 首次验收应包括 `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`，以及可执行的 `npm run test:e2e`。
5. 等 M0 检查通过，再单独指示 Codex 实现 M1。

## 文件说明

- `AGENTS.md`：Codex 每轮开发都要遵守的持久规则、领域不变量和验收习惯。简短，适合长期维护。
- `PROMPT_INIT.md`：只执行一次的工程初始化任务（M0）。
- `docs/PRD.md`：四页面 MVP 产品需求、用户流程、数据结构、公式、测试矩阵与 M1–M4。
- `docs/PREDICTION_SPEC.md`：旧版预测引擎的深入参考，不能覆盖 PRD 的语义。
- `fixtures/level_history_2026.txt`：真实历史记录（原样保留）；不要当作程序生成的样本。
- `fixtures/power_regression.json`：独立计算的 BigInt 立方结果供测试。
- `design/UI_CONCEPT.png`：示意概念图，只看布局与视觉风格；图中数字与日期不作为事实。

## 注意

历史文本中日期按新到旧排列，但每个日期内部常按时间正序。转生标记为等级重置到 `1`，并存在同一分钟多条记录。导入后应按时间升序排列，同时保留原始同一分钟顺序。

原始数据与现有个人 App 都应保留副本。MVP 只支持本地数据时，必须给玩家提供 JSON 备份与恢复能力，且不能把浏览器存储描述成云端备份。
