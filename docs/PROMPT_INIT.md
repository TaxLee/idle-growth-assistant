# Codex task — M0: 从零初始化《无限升级·成长助手》

你现在是本项目的首席工程实现 Agent。**本轮只完成 M0（工程初始化与最小可运行骨架），不要直接开发完整 MVP。**

## 0. 先检查工作区并保障旧项目安全

- 首先执行 `pwd`, `ls -la`, `git status`（如已是 Git 仓库），判断当前目录是否为空/已存在源码。
- 此项目是 **greenfield rebuild**：旧 App 仅供只读参考。不得删除、覆盖、批量清理或迁移旧项目中的文件。
- 如果当前目录是旧项目或包含不相关文件，请在其**同级新目录** `idle-growth-assistant` 初始化，或在路径无法判断时明确报告阻塞；不得在旧项目根目录重建。
- 检查 `node --version`、`npm --version`；选用与当前 Vite/Vitest 等依赖兼容的 Node 版本（建议 Node 22.12+ 或更高的受支持版本）。如果不满足，先说明环境问题，不要隐瞒构建失败。
- 如已有 `AGENTS.md`、`docs/` 或 Git 历史，优先保护现有内容；本启动包的规则适用于**新项目**，不要无提示覆盖已有配置。

## 1. 阅读资料并按优先级执行

1. 先读根目录 `AGENTS.md`。
2. 读 `docs/PRD.md`；以该文档定义 MVP 范围、四个页面和验收测试。
3. 读 `docs/PREDICTION_SPEC.md`；只吸收与 PRD 一致的算法细节。
4. 查看 `fixtures/level_history_2026.txt`、`fixtures/power_regression.json`；保留原始数据，不做隐式修正。
5. 查看 `design/UI_CONCEPT.png`；仅使用布局、颜色和信息层级作为视觉参考。图片包含**示意性质的虚构日期/数值/单位标签**，不可抄作真实数据或计算依据。

对文档含糊或冲突之处，记录在 `docs/DECISIONS.md`，选择安全、可测试、可解释的最小方案，不要自行发明游戏公式。

## 2. 建立技术栈

使用以下技术方案；优先使用当前兼容的维护版本，不必机械锁定下面未指定的具体版本：

- React + TypeScript (`strict: true`) + Vite（`react-ts` 模板）
- Tailwind CSS（当前与 Vite 兼容的官方集成方式）
- React Router（包含 `/overview`、`/records`、`/forecast`、`/guides`、`/settings`）
- Dexie / IndexedDB（M0 建立接口或空数据库结构，具体数据模型留给 M1）
- Apache ECharts（可延迟到第一次实际绘图时安装，避免没有用到的依赖）
- Vitest + React Testing Library（基本测试框架）
- Playwright（最小页面冒烟测试）
- ESLint + Prettier，锁文件与 `.gitignore`
- npm 脚本：`dev`, `build`, `preview`, `typecheck`, `lint`, `format`, `test`, `test:e2e`

如果为了维护性有必要调整某一库，先记录原因和替代方案，不要增加后台服务、账号系统或复杂全局状态管理。

## 3. M0 的具体工作范围

### A. 项目骨架

建立干净、可运行、可测试的代码结构，并在 README 中解释架构：

```text
src/
  app/                  # routing and shared layout
  pages/                # Overview, Records, Forecast, Guides, Settings
  components/           # shared UI components
  domain/               # exact power calculation + types (M0 smoke baseline)
  import/               # historical parsers (M1 later)
  analysis/             # AA/day estimators (M3 later)
  forecast/             # ETA and backtesting (M3 later)
  storage/              # IndexedDB & migrations (M1 later)
  format/               # number, time and confirmed game units
  guides/               # verified static content (M2 later)
  test/                 # fixtures and utilities
```

可以在目录中使用 `.gitkeep` 或以实际模块代替。只初始化必要的文件，不制造大量空类或无意义抽象。

### B. 四个主页面 + 设置页（仅外壳）

- 底部导航：`概览`、`记录`、`预测`、`攻略`，以及从顶栏进入的 `设置`。
- 使用移动优先、深色背景、蓝紫点缀，参考概念图的视觉层级但避免过重装饰。
- 各页面显示明确的标题与“功能将在后续阶段开发”的真实占位说明；不得展示伪造的当前等级、AA/day、预测 ETA。
- 顶栏和底部导航在 360px 与桌面宽度下可用，键盘可达，不能横向溢出。
- `/` 重定向到 `/overview`；未知路由提供返回首页入口。

### C. 精确数学最小样例

实现纯函数 `powerFromLevel(level: bigint): bigint`，验证：

- `1_000_000n ** 3n === 1_000_000_000_000_000_000n`（1 AA）
- `8_000_000n ** 3n === 512_000_000_000_000_000_000n`（512 AA）
- `5_654_365n ** 3n === 180_780_473_172_831_077_125n`
- 非法负等级必须拒绝；无已确认单位配置时不要显示 `B`, `BB` 等换算。

确保函数不依赖 React、Date、IndexedDB 或其他浏览器 API。这里只建立数学冒烟测试；完整解析、转生分段和预测引擎留到后续里程碑。

### D. 工程文档

生成或更新：

- `README.md`：目的、前置环境、安装/启动/测试命令、当前 M0 状态、项目树、数据保管提示。
- `docs/IMPLEMENTATION_PLAN.md`：M0 到 M4 的阶段任务、先决条件和每一阶段 DoD；将完成项打勾，未做项标为未开始。
- `docs/ARCHITECTURE.md`：依赖方向、领域计算与 UI/存储隔离、离线架构与后续迁移思路。
- `docs/DECISIONS.md`：本轮关键决策及不确定问题。
- `docs/KNOWN_LIMITATIONS.md`：尚未实现或尚未核实的机制。

需要保留 `AGENTS.md`：如果已存在，检查是否符合仓库约定，不要重写成冗长的 PRD。它应持续指引之后各次 Codex 会话。

## 4. 质量门槛和验收

完成 M0 后逐项检查：

- `npm install` 成功，存在 `package-lock.json`（若因环境限制失败，明确报告）。
- `npm run typecheck` 无 TS 类型错误。
- `npm run lint` 无阻断错误。
- `npm run test` 至少跑通上述精确神力计算测试。
- `npm run build` 构建成功。
- `npm run test:e2e` 至少验证四个页面可导航；如浏览器执行环境受限，记录实际阻塞，不作虚假通过声明。
- 在移动端 360px 和桌面 1280px 模拟视口下检查导航、可读性和溢出；实际截图或自动验证优先。
- 源码中不存在模拟的真实神力记录、虚假的预测结果或不必要的后端服务。
- 新目录与旧 App 分离，未修改/删除旧 App 文件。

不要求在 M0 达成全部 PRD 的 UNIT/DATA/MODEL/E2E 测试，它们分别属于 M1～M4；请在计划文档里明确归属。

## 5. 最终交付格式

完成后输出简洁的中文报告：

1. 实际初始化的绝对路径与是否为新的 Git 仓库。
2. 主要目录树、路由、工程依赖和已创建的 `AGENTS.md`。
3. 实际执行的命令与通过/失败结果（不要虚构测试状态）。
4. 当前尚未实现的需求、技术风险与待确认的游戏规则。
5. 推荐的下一条 Codex 指令：只启动 **M1：数据模型、精确神力、历史文本导入与转生分段**。

本轮不要跨越到 M1；不要实现复杂预测器或“最佳转生时间”。
